const assert = require('node:assert/strict');
const { test } = require('node:test');
const { execFileSync } = require('node:child_process');
const { createAdministrationRead } = require('./administrationRead');

const subject = '112233445566778899000';
const kinds = ['project', 'provider', 'authorizations', 'contracts'];

test('deployment declares a private invoker and an explicit runtime identity', () => {
  const result = execFileSync(process.execPath, ['-e', `
    const entrypoint = require('./entrypoint');
    const endpoint = entrypoint.administrationRead.__endpoint;
    console.log(JSON.stringify({ exports: Object.keys(entrypoint), invoker: endpoint.httpsTrigger.invoker,
      runtime: String(endpoint.serviceAccountEmail) }));
  `], { cwd: __dirname, env: { ...process.env, FUNCTION_TARGET: 'administrationRead' }, encoding: 'utf8' });
  const deployment = JSON.parse(result);
  assert.deepEqual(deployment.exports, ['administrationRead']);
  assert.deepEqual(deployment.invoker, ['private']);
  assert.match(deployment.runtime, /GOAT_ADMIN_READ_RUNTIME/);
});
const rows = {
  'projects/p': { name: 'Proyecto', projectCode: 'PROD', status: 'active', budget: 20 },
  'projects/p/areaExpenses/row': { area: 'Arte', providerId: 'supplier' },
  'projects/p/areaExpenses/hidden': { area: 'Post', providerId: 'supplier' },
  'providers/supplier': { name: 'Proveedor', type: 'persona', registration: { status: 'complete' }, bankAccount_cbu: 'privado' },
};
const collections = {
  'projects/p/projectDocuments': [
    ['native', { family: 'contratos', area: 'Arte', url: 'https://example.test/secret' }],
    ['other', { family: 'contratos', area: 'Post' }],
    ['insurance', { family: 'seguros', area: 'Arte' }],
  ],
  providerPortalDeclarations: [
    ['mine', { providerId: 'supplier', kind: 'third_party', status: 'pending_signature',
      content: { workKeys: ['p/areaExpenses/row'], party: { cbu: 'privado' } } }],
    ['another', { providerId: 'supplier', kind: 'third_party', status: 'active', content: { workKeys: ['p/areaExpenses/hidden'] } }],
  ],
};

function setup() {
  const audit = [], reads = [];
  const snap = (id, data) => ({ id, exists: Boolean(data), data: () => data });
  const db = {
    doc: path => ({ get: async () => { reads.push(path); return snap(path.split('/').at(-1), rows[path]); },
      collection: name => db.collection(`${path}/${name}`) }),
    collection: path => ({
      doc: name => db.doc(`${path}/${name}`),
      where: (field, op, value) => ({ limit: max => ({ get: async () => {
        assert.equal(op, '==');
        reads.push(path);
        const docs = collections[path].filter(([, data]) => data[field] === value).slice(0, max).map(row => snap(...row));
        return { docs, size: docs.length };
      } }) }),
    }),
  };
  const handler = createAdministrationRead({
    db, audit: record => audit.push(record),
    verifyToken: async token => { if (token !== 'valid') throw Error('invalid'); return subject; },
    configuration: () => JSON.stringify({ [subject]: { p: { areas: ['Arte'], kinds } } }),
    sign: { projectDocuments: async () => ({ url: 'https://example.test/secret', documents: [
      { id: 'sign-visible', source: 'sign_project', sourceDocumentId: 'native', status: 'completed', signatureFields: ['privado'] },
      { id: 'sign-other', source: 'sign_project', sourceDocumentId: 'other', status: 'pending' },
      { id: 'unbound', source: 'sign_project', sourceDocumentId: null, status: 'completed' },
    ] }) },
  });
  return { reads, audit, async request(query, { token = 'valid', method = 'GET' } = {}) {
    const out = {};
    const response = { set(key, value) { out[key] = value; }, status(code) { out.status = code; return this; }, json(body) { out.body = body; } };
    await handler({ query, method, get: key => key === 'Authorization' ? `Bearer ${token}` : undefined }, response);
    return out;
  } };
}

test('only authenticated, explicitly scoped requests reach the database', async () => {
  const api = setup();
  assert.equal((await api.request({ projectId: 'p', kind: 'project' }, { token: 'wrong' })).status, 401);
  assert.equal((await api.request({ projectId: 'q', kind: 'project' })).status, 403);
  assert.equal((await api.request({ projectId: 'p', kind: 'project' }, { method: 'POST' })).status, 405);
  assert.equal((await api.request({ projectId: 'p', kind: 'provider', collection: 'providers', itemId: 'supplier' })).status, 400);
  assert.deepEqual(api.reads, []);
  assert.equal((await api.request({ projectId: 'p', kind: 'provider', collection: 'areaExpenses', itemId: 'hidden' })).status, 404);
  assert.ok(!api.reads.some(path => path.startsWith('providers/')));
  assert.equal(api.audit[1].subject, subject);
});

test('returns only the four approved projections and binds contracts/authorizations to the requested scope', async () => {
  const api = setup();
  const get = async (kind, extra) => (await api.request({ projectId: 'p', kind, ...extra })).body.result;
  const row = { collection: 'areaExpenses', itemId: 'row' };
  assert.deepEqual(await get('project'), { id: 'p', name: 'Proyecto', code: 'PROD', status: 'active' });
  assert.deepEqual(await get('provider', row), { id: 'supplier', name: 'Proveedor', type: 'persona', registrationStatus: 'complete' });
  assert.deepEqual(await get('authorizations', row), [{ id: 'mine', status: 'pending_signature', valid: false }]);
  assert.deepEqual(await get('contracts'), [{ id: 'native', signingDocumentId: 'sign-visible', source: 'gb_sign', status: 'completed' }]);
  assert.deepEqual(api.audit.map(row => row.status), [200, 200, 200, 200]);
  assert.ok(!JSON.stringify(api.audit).includes('privado'));
});
