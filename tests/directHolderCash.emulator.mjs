import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../functions/package.json', import.meta.url));
const admin = require('firebase-admin');
const { createProviderPortalAdminHandler } = require('./providerPortalAdmin');
const { createProviderFinanceHandler } = require('./providerFinance');
const { hash } = require('./providerPortalModel');
const { thirdPartyDeclaration } = require('./providerThirdPartyDeclaration');
const { GENERAL_CASH_EMAILS } = require('./generalCashAccess');
const { cashReceiptPdf } = require('./providerCashReceiptPdf');
assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^(localhost|127\.0\.0\.1):\d+$/);
admin.initializeApp({ projectId: 'demo-holder-payment' });
const db = admin.firestore();
const actor = { uid: 'person', email: 'person@example.test' };
const provider = { type: 'persona', name: 'Persona Demo', dni: '12345678', bankAccount_alias: 'demo.propia', portalAccessEmail: actor.email };
const providerId = 'test-provider';
const projectId = 'demo', collectionName = 'areaExpenses';
const timestamp = () => admin.firestore.FieldValue.serverTimestamp();
const request = data => ({ auth: { uid: 'admin', token: { email: GENERAL_CASH_EMAILS[0], email_verified: true } }, data });
const handler = createProviderPortalAdminHandler({ db, timestamp, findAccount: async () => ({ ...actor, emailVerified: true }),
  clock: () => new Date('2026-12-21T12:00:00Z'),
  sign: { async prepare(receipt) {
    const { field } = await cashReceiptPdf(receipt);
    assert.equal(field.signerEmail, actor.email);
    return { docId: receipt.id };
  } } });
const call = data => handler(request(data));
const finance = createProviderFinanceHandler({ db, timestamp, verifyFile: async (_, id, file) =>
  ({ ...file, sha256: hash(id), contentType: 'application/pdf', fileName: 'test.pdf' }) });
const work = itemId => ({ projectId, collectionName, itemId });
const expense = id => db.doc('projects/demo/areaExpenses/' + id);
const setup = async (itemId, exclusive = false) => {
  const keys = ['demo/areaExpenses/' + itemId];
  const content = thirdPartyDeclaration(provider, actor, { name: 'Empresa Demo', cuit: '20333333334', alias: 'cuenta.demo',
    roles: ['invoice','payment'], responsibilityConfirmed: true, workKeys: keys }, keys, { resumeExisting: true });
  if (exclusive) content.terms += ' El pago es exclusivamente al tercero.';
  const data = { kind: 'third_party', providerId, actor, content };
  const contentHash = hash(data);
  await db.doc('providerPortalDeclarations/auth-' + itemId).set({ ...data, contentHash, status: 'active', effectiveRoles: content.roles,
    proof: { complete: true, contentHash, signedAt: '2026-12-07T18:00:00Z', signerDni: provider.dni, signedPdfSha256: 'a'.repeat(64) } });
  await expense(itemId).set({ area: 'Campo', providerId, total: 30000, paymentHistory: [], thirdPartyPayoutRequired: true });
};
const cash = (id, amount = 30000, expectedBalance = 30000) => ({
  action: 'registerGroupedCashDelivery', holderCash: true, confirmedInHand: true, providerId, sourceProjectId: projectId,
  cashAccount: 'general', date: '2026-12-11', amount, parts: { ars: amount, usd: 0, rate: 0 }, deliveryId: randomUUID(),
  applications: [{ ...work(id), kind: 'payment', amount, expectedBalance }],
});
const transfer = async (itemId, amount) => {
  const id = randomUUID(), invoiceId = 'inv-' + itemId;
  return finance(request({ action: 'create', kind: 'payment', id, providerId, date: '2026-12-12', method: 'transfer',
    reference: id, total: amount, net: amount, payeeName: 'Empresa Demo', payeeCuit: '20333333334', account: 'cuenta.demo',
    thirdPartyAuthorizationId: 'auth-' + itemId, allocations: [{ ...work(itemId), invoiceId, amount }], file: { path: 'demo-' + id } }));
};
try {
  await db.doc('users/admin').set({ role: 'admin' });
  await db.doc('projects/demo').set({ name: 'Demo', activeAreas: ['Campo'] });
  await db.doc('providers/' + providerId).set(provider);
  await db.doc('providerPortalUsers/person/memberships/' + providerId).set({ status: 'active', email: actor.email });
  await setup('original');
  const input = { ...cash('original'), ctMovementId: 'MC-EF-20261211-TEST-30000' };
  await assert.rejects(call({ ...input, confirmedInHand: false }), /Confirmá/);
  await assert.rejects(call({ ...input, cashAccount: 'personal' }), /Confirmá/);
  await assert.rejects(call({ ...input, holderCash: undefined }), /destinatario/);
  const denied = request(input);
  denied.auth.token.email = 'other@example.test';
  await assert.rejects(handler(denied), { code: 'permission-denied' });
  const result = await call(input);
  assert.equal(result.receiptStatus, 'requested');
  assert.equal(result.expense.paid, true);
  assert.equal(result.expense.paymentHistory[0].recipientProviderId, providerId);
  assert.equal(result.movement.ctMovementId, input.ctMovementId);
  assert.equal(result.movement.alreadyInCT, true);
  assert.equal((await call(input)).id, result.id);
  assert.equal((await db.collection('projects/demo/cashMovements').get()).size, 1);
  assert.equal((await db.collection('providerCashReceipts').get()).size, 1);
  await assert.rejects(call({ action: 'cancelGroupedCashDelivery', deliveryId: result.id, reason: 'test' }), /conciliación/);
  assert.equal((await db.collection('projects/demo/cashMovements').get()).size, 1);
  await setup('different');
  await db.doc('providers/other').set({ ...provider, name: 'Otro' });
  await assert.rejects(call({ ...cash('different'), providerId: 'other' }), /titular/);
  await assert.rejects(call({ ...cash('different'), ctMovementId: 'MC-EF-20261210-OTHER' }), /referencia/);
  await assert.rejects(call({ ...cash('different'), parts: { usd: 30, rate: 1000, ars: 0 } }), /en pesos/);
  await db.doc('providerPortalDeclarations/auth-different').update({ status: 'revoked' });
  await assert.rejects(call(cash('different')), /compatible/);
  await db.doc('providerPortalDeclarations/auth-different').update({ status: 'active' });
  await db.doc('users/admin').update({ role: 'colaborador' });
  await assert.rejects(call(cash('different')), { code: 'permission-denied' });
  await db.doc('users/admin').update({ role: 'admin' });
  await assert.rejects(call({ ...cash('different'), ctMovementId: input.ctMovementId }), /ya se registró/);
  await setup('exclusive', true);
  await assert.rejects(call(cash('exclusive')), /compatible/);
  console.log('PASS historical, authorization, receipt, dedupe and permissions');
  for (const id of ['cash-first', 'wire-first']) {
    await setup(id);
    const invoice = { kind: 'invoice', providerId, status: 'active', issuerCuit: '20333333334',
      allocations: [{ ...work(id), amountCents: 3000000 }] };
    const ref = db.doc('providerFinancialRecords/inv-' + id);
    await ref.set(invoice);
    const original = { path: 'demo.pdf' };
    await expense(id).update({ invoice: original, sharedInvoices: [{ id: 'inv-' + id, amountCents: 3000000 }] });
    if (id === 'cash-first') {
      await call(cash(id, 12000));
      await assert.rejects(transfer(id, 18001), /saldo/);
      await transfer(id, 18000);
    } else {
      await transfer(id, 18000);
      await assert.rejects(call(cash(id, 12001)), /saldo/);
      await call(cash(id, 12000, 12000));
    }
    const row = (await expense(id).get()).data();
    assert.equal(row.paid, true);
    assert.equal(row.paymentHistory.reduce((s,p) => s+p.amount,0),30000);
    assert.deepEqual(row.invoice, original);
    assert.equal(row.thirdPartyPayoutRequired,true);
    assert.equal((await db.doc('providerPortalDeclarations/auth-' + id).get()).data().status,'active');
    console.log('PASS',id);
  }
  const race = await Promise.allSettled([call(cash('different', 20000)), call(cash('different', 20000))]);
  assert.equal(race.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal((await expense('different').get()).data().paymentHistory.length, 1);
  console.log('PASS concurrency');
  const { testGroupedCashDeliveries } = await import('./groupedCashDelivery.flow.mjs');
  await testGroupedCashDeliveries({ db, admin, adminRequest: request });
  console.log('PASS existing grouped cash deliveries');
} finally { await admin.app().delete(); }
