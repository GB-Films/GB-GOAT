'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createDashboardTotals } = require('./dashboardTotals');
const { processChange } = require('./projectChanges');

test('dashboard reuses totals only while access and revision are current', {
  skip: !process.env.FIRESTORE_EMULATOR_HOST,
}, async t => {
  assert.match(process.env.GCLOUD_PROJECT || '', /^demo-/);
  const { initializeApp, deleteApp } = require('firebase-admin/app');
  const { getFirestore, FieldValue } = require('firebase-admin/firestore');
  const app = initializeApp({ projectId: 'demo-goat-totals' }, 'dashboard-test');
  const db = getFirestore(app);
  const actor = { uid: 'tester', email: 'tester@example.test' };
  const projectId = 'synthetic', project = db.doc('projects/' + projectId);
  const account = db.doc('users/' + actor.uid);
  let reads = 0, rows = 0, now = 0;
  // Count documents returned by the SDK, including missing point lookups.
  // These are not billing metrics.
  const dashboard = createDashboardTotals({
    doc: path => ({ get: () => { reads++; return db.doc(path).get(); } }),
    collection: path => ({ select: (...fields) => ({ get: async () => {
      const result = await db.collection(path).select(...fields).get();
      reads += result.size;
      rows += result.size;
      return result;
    } }) }),
  }, () => now);
  const load = async (phase, { refresh = false, expectedRows = 0 } = {}) => {
    reads = rows = 0;
    const start = performance.now();
    const { results } = await dashboard(actor, { projectIds: [projectId, projectId], refresh });
    const elapsed = Math.round(performance.now() - start);
    assert.equal(results.length, 1);
    assert.equal(rows, expectedRows);
    assert.equal(reads, expectedRows + (results[0].unavailable ? 4 : 5));
    t.diagnostic(JSON.stringify({ phase, elapsedMs: elapsed, reads, rows, responseBytes: Buffer.byteLength(JSON.stringify({ results })) }));
    return results[0];
  };

  try {
    const batch = db.batch();
    batch.set(project, { activeAreas: ['Arte'] });
    batch.set(account, { role: 'admin', email: actor.email });
    for (let i = 0; i < 200; i++) {
      batch.set(project.collection('budgetItems').doc(String(i)), { area: 'Arte', total: 100 });
      batch.set(project.collection('areaExpenses').doc(String(i)), {
        area: 'Arte', total: 90, paymentHistory: [{ amount: 40, method: 'transferencia' }], notes: 'x'.repeat(500),
      });
    }
    await batch.commit();
    const expected = { projectId, committedBudget: 20000, spent: 18000, debt: 10000 };
    assert.deepEqual(await load('cold', { expectedRows: 400 }), expected);
    assert.deepEqual(await load('warm'), expected);
    await account.update({ role: 'colaborador' });
    assert.deepEqual(await load('revoked'), { projectId, unavailable: true });
    await account.update({ role: 'admin' });
    await project.collection('areaExpenses').doc('0').update({ total: 100 });
    await processChange({ db, timestamp: () => FieldValue.serverTimestamp(), scope: {
      projectId, collectionName: 'areaExpenses', itemId: '0',
    } });
    const edited = { ...expected, spent: 18010, debt: 10010 };
    assert.deepEqual(await load('changed', { expectedRows: 400 }), edited);
    assert.deepEqual(await load('refresh', { refresh: true, expectedRows: 400 }), edited);
    now += 60001;
    assert.deepEqual(await load('expired', { expectedRows: 400 }), edited);
    await assert.rejects(dashboard(actor, { projectIds: ['../wrong'] }), { code: 'invalid-argument' });
  } finally {
    await deleteApp(app);
  }
});
