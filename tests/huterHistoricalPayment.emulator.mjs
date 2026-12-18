import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { getItemDebt } from '../src/lib/projectFinance.ts';
import { expensePayableEntries, expensePayees } from '../src/lib/expensePayees.ts';
const require = createRequire(new URL('../functions/package.json', import.meta.url));
const admin = require('firebase-admin');
const { reconcileHuterHistoricalPayment } = require('../functions/huterHistoricalPayment');
const { createProviderFinanceHandler } = require('../functions/providerFinance');
if (!process.env.FIRESTORE_EMULATOR_HOST) throw Error('Local Firestore emulator required');
const app = admin.initializeApp({ projectId: 'demo-goat-huter' });
const db = app.firestore();
const projectId = 'ct-G-RA-0001', itemId = 'admin-bancor-huter-rendicion-movilidad-20261029';
const root = db.doc('projects/' + projectId), expense = root.collection('areaExpenses').doc(itemId);
const input = { action: 'reconcileHuterHistoricalPayment', projectId, itemId, confirmed: true };
const actor = { uid: 'admin-fixture', email: 'admin@example.test' }, producer = { uid: 'producer-fixture', email: 'producer@example.test' };
const prefix = expense.path + '/comprobantes/';
const files = new Map();
const receipts = ['deposit', 'transfer'].map((id, index) => {
  const bytes = Buffer.from('%PDF-1.4 fixture ' + id);
  files.set(prefix + id + '.pdf', bytes);
  return { id, reference: 'ref-' + index, amountCents: index ? 623754 : 20000000, generation: '123',
    sha256: createHash('sha256').update(bytes).digest('hex'), origin: 'Origen de prueba ' + id };
});
const storage = {
  inspectFile: async path => ({ contentType: 'application/pdf', generation: '123', size: files.get(path).length,
    metadata: { projectId, itemId, collectionName: 'areaExpenses' } }),
  downloadFile: async path => files.get(path),
};
const row = { area: 'Arte', total: 206237.54, paid: false, providerId: 'QUtaeSZ7bDjf4uFu8c6a',
  thirdPartyPayoutRequired: true, paymentHistory: [], otherReceipts: receipts.map(r => ({ id: r.id, path: prefix + r.id + '.pdf' })) };
const timestamp = admin.firestore.FieldValue.serverTimestamp;
const run = overrides => reconcileHuterHistoricalPayment({ db, timestamp, invoiceStorage: storage, input, actor, receipts, ...overrides });
const call = createProviderFinanceHandler({ db, timestamp, invoiceStorage: storage });
const request = (who, verified, data) => ({ auth: { uid: who.uid, token: { email: who.email, email_verified: verified } }, data });
try {
  await root.set({ activeAreas: ['Arte'], collaboratorEmails: [producer.email] });
  await expense.set(row);
  await db.doc('users/' + actor.uid).set({ role: 'admin', email: actor.email });
  await db.doc('users/' + producer.uid).set({ role: 'colaborador', email: producer.email });
  await root.collection('collaborators').doc(producer.email).set({ role: 'admin' });
  await assert.rejects(call(request(producer, true, input)), { code: 'permission-denied' });
  await assert.rejects(call(request(actor, false, input)), { code: 'permission-denied' });
  await assert.rejects(run({ input: { ...input, itemId: 'other-expense' } }), /Confirmá la conciliación/);
  await assert.rejects(run({ invoiceStorage: { ...storage, downloadFile: async () => Buffer.from('other') } }), /Cambió un comprobante/);
  const reserved = db.doc('providerPaymentKeys/receipt-' + receipts[0].sha256);
  await reserved.set({ recordId: 'existing' });
  await assert.rejects(run(), /ya se usó/);
  await reserved.delete();
  assert.deepEqual((await expense.get()).data(), row);
  assert.equal((await run()).status, 'reconciled');
  assert.equal((await run()).status, 'already_reconciled');
  const saved = (await expense.get()).data();
  assert.equal(saved.paid, true);
  assert.equal(saved.total, row.total);
  assert.equal(getItemDebt(saved), 0);
  assert.equal(expensePayees(saved).debt, 0);
  assert.equal(expensePayees(saved).paid, row.total);
  const report = expensePayableEntries({ ...saved, id: itemId });
  assert.equal(report.length, 1);
  assert.equal(report[0].debt, 0);
  assert.equal(report[0].onlyReimbursement, false);
  assert.equal(saved.thirdPartyPayoutRequired, true);
  assert.deepEqual(saved.otherReceipts, row.otherReceipts);
  assert.equal(saved.paymentHistory.reduce((sum, entry) => sum + Math.round(entry.amount * 100), 0), 20623754);
  assert(saved.paymentHistory.every(entry => entry.method === 'otro' && !entry.cashMovementId && !entry.sharedRecordId));
  assert.equal((await root.collection('activityLog').get()).size, 1);
  assert.equal((await root.collection('cashMovements').get()).size, 0);
  assert.equal((await db.collection('providerFinancialRecords').get()).size, 0);
  assert.equal((await db.collection('providerPaymentKeys').get()).size, 2);
  console.log('PASS historical reconciliation: actor gate, exact row and bytes, audit, idempotency, effective zero debt and no new cash or shared payments.');
} finally { await app.delete(); }
