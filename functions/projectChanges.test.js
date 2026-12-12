'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { removedFiles, processChange } = require('./projectChanges');

const scope = { projectId: 'p', collectionName: 'areaExpenses', itemId: 'e' };
const invoice = { path: 'projects/p/areas/Arte/facturas/f.pdf', storageGeneration: '127' };
const receipt = { path: 'projects/p/areaExpenses/e/comprobantes/r.png', storageGeneration: '128' };
const before = { invoice, invoices: [invoice] };
const metadata = { expenseLifecycle: 'exclusive-v1', ...scope, expenseId: 'e' };
const eventTime = '2026-12-12T12:00:00Z';

test('only new ordinary attachments removed from their own row qualify', () => {
  assert.deepEqual(removedFiles(scope, { ...before, otherReceipts: [receipt] }, {}), [invoice.path, receipt.path]);
  assert.deepEqual(removedFiles(scope, before, { invoices: [invoice] }), []);
  for (const row of [{ paid: true }, { paymentHistory: [{}] }, { paymentLocked: true }, { sharedInvoices: [{}] },
    { sharedReceipts: [{}] }, { thirdPartyPayoutRequired: true }, { signatureId: 's' }, { sharedPaymentIds: ['1'] }]) {
    assert.deepEqual(removedFiles(scope, { ...before, ...row }), []);
    assert.deepEqual(removedFiles(scope, before, row), []);
  }
  for (const file of [{ path: invoice.path }, { ...invoice, portalUploadId: 'x' },
    { ...invoice, path: invoice.path.replace('/p/', '/other/') },
    { ...receipt, path: receipt.path.replace('/e/', '/another/') },
    { ...invoice, path: invoice.path.replace('Arte', '..') }]) {
    assert.deepEqual(removedFiles(scope, { invoice: file }), []);
  }
});

function setup(options = {}) {
  const deleted = [], signals = [];
  const project = {
    get: async () => ({ exists: !options.missing }),
    collection: name => ({
      get: async () => ({ docs: [{ data: () => options[name] || {} }] }),
      doc: () => ({ get: async () => ({ data: () => options.latest }) }),
    }),
  };
  const db = {
    doc: name => name === 'projects/p' ? project : {
      set: async value => signals.push(value), delete: async () => signals.push(null),
    },
    collection: name => ({
      where: (key, op, path) => {
        assert.equal(path, invoice.path);
        assert.equal(op, '==');
        assert.equal(key, name === 'providerFinancialRecords' ? 'file.path' : 'path');
        return { limit: () => ({ get: async () => ({ empty: !options[name] }) }) };
      },
    }),
  };
  const bucket = {
    getMetadata: async () => {
      if (options.bucketError) throw Object.assign(Error('bucket metadata'), { code: options.bucketError });
      return [{ softDeletePolicy: { retentionDurationSeconds: options.retention ?? '604800' } }];
    },
    file: path => ({
      getMetadata: async () => {
        if (options.error) throw Object.assign(Error('storage'), { code: options.error });
        return [{ generation: '127', metageneration: '4', metadata, timeCreated: eventTime, ...options.info }];
      },
      delete: async params => {
        if (options.race) throw Object.assign(Error('replaced'), { code: 412 });
        deleted.push({ path, params });
      },
    }),
  };
  return { deleted, signals, run: () => processChange({ db, bucket, timestamp: () => 42, scope, before, eventTime, cleanupEnabled: !options.disabled }) };
}

test('only an unreferenced exact generation is removed with recovery and a content-free signal', async () => {
  const { run, deleted, signals } = setup();
  await run();
  assert.deepEqual(signals, [{ changedAt: 42 }]);
  assert.deepEqual(deleted, [{ path: invoice.path, params: { ifGenerationMatch: '127', ifMetagenerationMatch: '4' } }]);
});

test('concurrent changes, fiscal links, history, missing protection and ownership conflicts preserve files', async () => {
  for (const options of [
    { areaExpenses: before }, { budgetItems: before }, { activityLog: { previousDocument: before } },
    { cashMovements: before }, { projectDocuments: { url: encodeURIComponent(invoice.path) } },
    { providerFinancialRecords: true }, { expenseInvoicePdfApplications: true }, { latest: before },
    { latest: { paid: true } }, { retention: 0 }, { retention: 604799 }, { bucketError: 403 }, { missing: true }, { race: true }, { error: 404 },
    { info: { metadata: { ...metadata, expenseId: 'other' } } }, { info: { metadata: { ...metadata, paymentId: 'p' } } },
    { info: { metadata: {} } }, { info: { generation: '135' } }, { info: { temporaryHold: true } },
    { info: { timeCreated: '2026-12-13T12:00:00Z' } },
  ]) {
    const { run, deleted } = setup(options);
    await run();
    assert.deepEqual(deleted, []);
  }
  await assert.rejects(setup({ error: 403 }).run(), /storage/);
});

test('disabled cleanup never requests bucket access and still signals collaborators', async () => {
  const { run, deleted, signals } = setup({ disabled: true, bucketError: 500 });
  await run();
  assert.deepEqual(signals, [{ changedAt: 42 }]);
  assert.deepEqual(deleted, []);
});
