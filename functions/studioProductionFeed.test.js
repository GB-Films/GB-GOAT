const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PROJECT_FIELDS, COMMERCIAL_FIELDS, pageOptions, projectItem, readProductionPage, createProductionFeedHandler } = require('./studioProductionFeed');

const stamp = { seconds: 100, nanoseconds: 25 };
const snapshot = (id, data, exists = true, updateTime = stamp) => ({ id, exists, updateTime, data: () => data });
const project = (id = 'stable-id', patch = {}) => snapshot(id, {
  name: 'Production test', projectCode: 'G AC 0001', clientName: 'Legacy client', status: 'Post', ...patch
});
const commercial = (id = 'stable-id', patch = {}) => snapshot(id, {
  clientName: 'Client test', controlTotalOwnerUnit: 'GB',
  controlTotalProjectId: 'G AC 0001 Original name', ...patch
});

function fakeDb(rows, metadata) {
  const reads = [];
  const state = {};
  const db = {
    reads,
    collection(name) {
      if (name === 'projectCommercial') return { doc: id => ({ collection: name, id }) };
      assert.equal(name, 'projects');
      const query = {
        orderBy: field => { assert.ok(field); return query; },
        select: (...fields) => { assert.deepEqual(fields, PROJECT_FIELDS); return query; },
        limit: size => { state.limit = size; return query; },
        startAfter: id => { state.after = id; return query; },
        get: async () => {
          reads.push('projects');
          return { docs: rows.filter(row => !state.after || row.id > state.after).slice(0, state.limit) };
        }
      };
      return query;
    },
    async getAll(...args) {
      assert.deepEqual(args.pop(), { fieldMask: COMMERCIAL_FIELDS });
      reads.push('projectCommercial');
      return args.map(ref => {
        assert.equal(ref.collection, 'projectCommercial');
        return metadata[ref.id] || snapshot(ref.id, {}, false, null);
      });
    }
  };
  return db;
}

test('projection exports only the agreed fields, using snapshot identity and both source versions', () => {
  const p = project('stable-id', { id: 'spoofed', budgetTotal: 999, members: ['private'], description: 'private' });
  const c = commercial('stable-id', { controlTotalContractUsd: 999, invoices: ['private'], email: 'private' });
  const item = projectItem(p, c);
  assert.deepEqual(item, {
    sourceProjectId: 'stable-id', sourceCode: 'G AC 0001', sourceOwnerUnit: 'GB',
    name: 'Production test', clientName: 'Client test', sourceStatus: 'Post',
    sourceVersion: { project: stamp, commercial: stamp }
  });
  assert.equal(projectItem(p, { ...c, updateTime: { seconds: 101, nanoseconds: 1 } }).sourceVersion.commercial.seconds, 101);
});

test('full G codes qualify, B and conflicting source units or original codes do not', () => {
  for (const code of ['B AC 0001', 'AC-0001', 'G AC 0000', 'G AC 1', 'G AC 0001 trailing', 'G GB 0001 / B']) {
    assert.equal(projectItem(project('stable-id', { projectCode: code }), commercial()), null, code);
  }
  for (const unit of ['BANI', 'GB Films', 'gb', 'other']) {
    assert.equal(projectItem(project(), commercial('stable-id', { controlTotalOwnerUnit: unit })), null, unit);
  }
  assert.equal(projectItem(project('stable-id', { controlTotalOwnerUnit: 'BANI' }), commercial()), null);
  assert.equal(projectItem(project(), commercial('stable-id', { controlTotalOwnerUnit: { value: 'GB' } })), null);
  assert.equal(projectItem(project('stable-id', { controlTotalProjectId: 'B AC 0001 Name' }), commercial()), null);
  for (const id of ['B AC 0001 name', 'G AC 0002 name', 'G AC 00010 name']) {
    assert.equal(projectItem(project(), commercial('stable-id', { controlTotalProjectId: id })), null, id);
  }
  const legacy = projectItem(project(), commercial('stable-id', { controlTotalOwnerUnit: '', controlTotalProjectId: '' }));
  assert.equal(legacy.sourceOwnerUnit, null);
});

test('no title guessing, client fallback is limited to legacy documents, missing migrated data fails closed', () => {
  assert.equal(projectItem(project('id', { name: '' }), commercial()), null);
  assert.equal(projectItem(project('id', { projectCode: '', name: 'G AC 0001' }), commercial()), null);
  assert.equal(projectItem(project(), snapshot('stable-id', {}, false, null)).clientName, 'Legacy client');
  assert.equal(projectItem(project(), commercial('stable-id', { clientName: '' })).clientName, '');
  assert.throws(() => projectItem(project('id', { commercialDataVersion: 1 }), snapshot('id', {}, false, null)), /unavailable/);
});

test('source identity survives renames and recodes; histories remain explicit source statuses', () => {
  const first = projectItem(project(), commercial());
  const next = projectItem(project('stable-id', { name: 'Renamed', projectCode: 'G ZZ 0012', status: 'Histórico' }),
    commercial('stable-id', { controlTotalProjectId: 'G ZZ 0012 Renamed', clientName: 'Changed client' }));
  assert.equal(next.sourceProjectId, first.sourceProjectId);
  assert.equal(next.sourceStatus, 'Histórico');
  assert.equal(next.sourceCode, 'G ZZ 0012');
  assert.equal(next.clientName, 'Changed client');
});

test('pagination scans IDs, preserves filtered empty pages, and finishes without duplicates', async () => {
  const rows = [project('a', { projectCode: 'B AC 0001' }), project('b'), project('c'), project('d', { projectCode: 'B AC 0002' }), project('e')];
  const metadata = Object.fromEntries(['b', 'c', 'e'].map(id => [id, commercial(id)]));
  const db = fakeDb(rows, metadata), seen = [];
  let pageToken;
  const pages = [];
  do {
    const result = await readProductionPage(db, { pageSize: '1', ...(pageToken && { pageToken }) });
    assert.equal(result.spaceId, 'gb-films');
    assert.equal(result.schemaVersion, 1);
    pages.push(result.items.length);
    seen.push(...result.items.map(p => p.sourceProjectId));
    pageToken = result.nextPageToken;
  } while (pageToken);
  assert.deepEqual(pages, [0, 1, 1, 0, 1]);
  assert.deepEqual(seen, ['b', 'c', 'e']);
  assert.equal(db.reads.filter(x => x === 'projectCommercial').length, 3);
});

test('empty sources finish and invalid cursors or options fail before database reads', async () => {
  assert.deepEqual(await readProductionPage(fakeDb([], {}), {}), { schemaVersion: 1, spaceId: 'gb-films', items: [], nextPageToken: null });
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const invalid = [
    { pageSize: '101' }, { pageSize: '-1' }, { pageSize: '0' }, { pageSize: '1e2' }, { pageSize: ['1'] },
    { pageToken: '' }, { pageToken: '???' }, { pageToken: encode({ v: 2, after: 'a' }) },
    { pageToken: encode({ v: 1, after: '../projects' }) }, { pageToken: encode({ v: 1, after: 'a', spaceId: 'other' }) },
    { pageToken: encode(null) }, { pageToken: encode({ v: 1, after: 'a'.repeat(1001) }) },
    { spaceId: 'other' }, { fields: 'budgetTotal' }, { token: 'credential' }
  ];
  for (const options of invalid) {
    const db = fakeDb([], {});
    await assert.rejects(readProductionPage(db, options), { status: 400 });
    assert.deepEqual(db.reads, []);
  }
  assert.deepEqual(pageOptions({}), { pageSize: 100, after: null });
});

const response = () => ({
  headers: {}, statusCode: null, body: null,
  set(name, value) { this.headers[name] = value; return this; },
  status(value) { this.statusCode = value; return this; },
  json(value) { this.body = value; return this; }
});
const request = (method = 'GET', query = {}, origin = '') => ({ method, query, get: header => header === 'Origin' ? origin : '' });

test('HTTP entry is GET-only, rejects browser origins and arbitrary filters, and disables caching', async () => {
  const db = fakeDb([], {}), handler = createProductionFeedHandler({ db });
  for (const method of ['POST', 'PATCH', 'DELETE', 'OPTIONS']) {
    const res = response(); await handler(request(method), res);
    assert.equal(res.statusCode, 405); assert.equal(res.headers.Allow, 'GET');
  }
  let res = response(); await handler(request('GET', {}, 'https://gbstudio.com.ar'), res);
  assert.equal(res.statusCode, 403);
  res = response(); await handler(request('GET', { spaceId: 'someone-else' }), res);
  assert.equal(res.statusCode, 400);
  assert.deepEqual(db.reads, []);
  res = response(); await handler(request(), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.equal(res.headers['Access-Control-Allow-Origin'], undefined);
});

test('read failures return no partial projects or private diagnostics', async () => {
  const logs = [], db = fakeDb([project('a')], {});
  db.getAll = async () => { throw Error('sensitive database detail'); };
  const res = response();
  await createProductionFeedHandler({ db, logError: message => logs.push(message) })(request(), res);
  assert.equal(res.statusCode, 503);
  assert.deepEqual(res.body, { error: 'source_unavailable' });
  assert.ok(!JSON.stringify([logs, res.body]).includes('sensitive'));
});
