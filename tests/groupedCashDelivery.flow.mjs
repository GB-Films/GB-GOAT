import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../functions/package.json', import.meta.url));
const { createProviderPortalAdminHandler } = require('../functions/providerPortalAdmin');
const { createCashReceiptService } = require('../functions/providerCashReceipts');
const { cashReceiptPdf } = require('../functions/providerCashReceiptPdf');

export async function testGroupedCashDeliveries({ db, admin, adminRequest }) {
  const timestamp = () => admin.firestore.FieldValue.serverTimestamp();
  const clock = () => new Date('2026-12-01T15:00:00Z');
  const receiver = { uid: 'grouped-cash-receiver', email: 'cash-receiver@example.test' };
  const other = { uid: 'grouped-cash-other', email: 'cash-other@example.test' };
  const inactive = 'cash-receiver-not-enrolled';
  const provider = 'grouped-receiver';
  const personalOwner = adminRequest({}).auth.token.email;
  let failOnce = true, prepared = 0;
  const sign = {
    async prepare(receipt) {
      if (failOnce) { failOnce = false; throw Error('Interrupción ficticia de GB Sign'); }
      prepared++;
      const { bytes, field } = await cashReceiptPdf(receipt);
      assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
      assert.equal(field.signerEmail, receiver.email);
      return { docId: receipt.id, contentHash: receipt.contentHash };
    },
    async verify(_link, actor) { assert.equal(actor.uid, receiver.uid); return { complete: true, signerDni: '12345678', signedAt: clock().toISOString() }; },
    async cancelCashReceipt() {},
  };
  const handler = createProviderPortalAdminHandler({ db, sign, timestamp, clock,
    findAccount: async address => address === receiver.email ? { ...receiver, emailVerified: true } : null });
  const call = data => handler(adminRequest(data));
  const receipts = db.collection('providerCashReceipts');
  const projects = ['group-cash-origin', 'group-cash-a', 'group-cash-b', 'group-cash-c'];
  for (const projectId of projects) await db.doc(`projects/${projectId}`).set({ name: projectId, activeAreas: ['Campo'] });
  await Promise.all([
    db.doc(`providers/${provider}`).set({ name: 'Destinatario', lastName: 'Ficticio', type: 'persona', dni: '12345678', portalAccessEmail: receiver.email }),
    db.doc(`providers/${inactive}`).set({ name: 'Cuenta pendiente' }),
    db.doc(`providerPortalUsers/${receiver.uid}/memberships/${provider}`).set({ status: 'active', email: receiver.email }),
    db.doc(`providerPortalUsers/${other.uid}/memberships/${provider}`).set({ status: 'active', email: other.email }),
  ]);
  const apps = [35416.64, 16900, 9700, 12800, 11700].map((amount, index) => ({
    projectId: projects[1 + (index % 3)], collectionName: 'areaExpenses', itemId: `travel-${index}`, paymentId: `advance-${index}`,
    kind: 'reimbursement', amount, expectedBalance: amount,
  }));
  const row = app => db.doc(`projects/${app.projectId}/${app.collectionName}/${app.itemId}`);
  for (const [index, app] of apps.entries()) {
    await row(app).set({ area: 'Campo', description: `Traslado de prueba ${index + 1}`, total: app.amount,
      ...(index === 0 ? {} : { providerId: index < 3 ? provider : 'fictitious-commerce' }), paid: true,
      paymentHistory: [{ id: app.paymentId, method: 'tercero', amount: app.amount, date: '2026-11-01',
        thirdPartyPayerId: provider, thirdPartyPayerName: 'Destinatario Ficticio', receipt: { path: `test-proof-${index}` } }] });
  }
  const base = { action: 'registerGroupedCashDelivery', deliveryId: randomUUID(), providerId: provider,
    sourceProjectId: projects[0], cashAccount: 'general', amount: 86516.64, date: '2026-12-01',
    parts: { ars: 86516.64, usd: 0, rate: 0 }, applications: apps };
  const ledger = db.collection(`projects/${projects[0]}/cashMovements`);
  const alternate = { uid: 'collaborator-cash', email_verified: true, email: 'collaborator-cash@example.test' };
  await db.doc(`users/${alternate.uid}`).set({ role: 'jefe_produccion', email: alternate.email });
  await assert.rejects(handler({ auth: { uid: alternate.uid, token: alternate }, data: base }), { code: 'permission-denied' });
  await assert.rejects(call({ ...base, parts: { ars: 86516.63, usd: 0, rate: 0 } }), /deben coincidir/);
  await assert.rejects(call({ ...base, applications: [apps[0], apps[0], ...apps.slice(2)] }), /repetida/);
  await assert.rejects(call({ ...base, applications: apps.map((entry, index) => index === 0
    ? { ...entry, expectedBalance: entry.expectedBalance + 1 } : entry) }), /Cambió el saldo/);
  assert.equal((await ledger.get()).size, 0);

  const persisted = await call(base);
  assert.equal(persisted.receiptStatus, 'preparing');
  assert.match(persisted.receiptError, /quedó registrada/);
  assert.equal((await ledger.get()).size, 1);
  const ready = await call(base);
  assert.equal(ready.receiptStatus, 'requested');
  const another = await call(base);
  assert.equal(another.receiptId, ready.receiptId);
  assert.equal(prepared, 1);
  assert.equal((await ledger.doc(base.deliveryId).get()).data().amount, 86516.64);
  assert.equal((await receipts.doc(ready.receiptId).get()).data().content.applications.length, 5);
  assert.equal((await receipts.doc(ready.receiptId).get()).data().actor.email, receiver.email);
  assert.equal((await ledger.get()).size, 1);
  for (const [i, app] of apps.entries()) {
    const stored = (await row(app).get()).data();
    assert.equal(stored.paymentHistory.length, 1);
    const advance = stored.paymentHistory[0];
    assert.equal(advance.receipt.path, `test-proof-${i}`);
    assert.equal(advance.amount, app.amount);
    assert.equal(advance.reimbursedAmount, app.amount);
    assert.equal(advance.reimbursements.length, 1);
    assert.equal(advance.reimbursements[0].cashDeliveryId, base.deliveryId);
    assert.equal(ready.applications[i].remainingCents, 0);
    assert.equal((await db.collection(`projects/${app.projectId}/cashMovements`).get()).size, 0);
  }
  const portal = createCashReceiptService({ db, sign, timestamp, clock });
  const review = { providerId: provider, receiptId: ready.receiptId, message: 'Revisar el detalle ficticio.' };
  await assert.rejects(portal.reportDifference(other, review), { code: 'permission-denied' });
  await assert.rejects(portal.complete(other, review), { code: 'permission-denied' });
  assert.equal((await portal.reportDifference(receiver, review)).status, 'requested');
  assert.equal((await portal.reportDifference(receiver, review)).status, 'requested');
  assert.equal((await call({ action: 'groupedCashDelivery', deliveryId: base.deliveryId })).reportedDifference, review.message);
  await assert.rejects(call({ action: 'cancelGroupedCashDelivery', deliveryId: base.deliveryId, reason: 'Prueba' }), /recibo vigente/);
  assert.equal((await portal.complete(receiver, review)).status, 'signed');
  assert.equal((await receipts.doc(ready.receiptId).get()).data().proof.complete, true);
  await assert.rejects(call({ action: 'cancelCashReceipt', receiptId: ready.receiptId, reason: 'Prueba' }), /ya está firmado/);

  const singleApp = { ...apps[0], itemId: 'single-refund', amount: 32, expectedBalance: 46 };
  await row(singleApp).set({ area: 'Campo', total: 46, paymentHistory: [{ id: singleApp.paymentId, method: 'tercero',
    amount: 46, thirdPartyPayerId: provider }] });
  const singleInput = { ...base, action: 'registerCashReimbursement', deliveryId: randomUUID(), sourceProjectId: singleApp.projectId,
    amount: 32, parts: { ars: 32, usd: 0, rate: 0 }, applications: [singleApp] };
  const single = await call(singleInput);
  assert.equal(single.receiptStatus, 'requested');
  assert.equal(single.expense.paymentHistory[0].reimbursements[0].cashDeliveryId, singleInput.deliveryId);
  assert.equal(single.movement.amount, 32);
  await call({ action: 'cancelCashReceipt', receiptId: single.receiptId, reason: 'Reemitir' });
  assert.equal((await call(singleInput)).receiptStatus, 'cancelled');
  const reissued = await call({ action: 'requestGroupedCashReceipt', deliveryId: single.id });
  assert.equal(reissued.receiptStatus, 'requested');
  assert.notEqual(reissued.receiptId, single.receiptId);
  assert.equal((await receipts.doc(single.receiptId).get()).data().status, 'cancelled');
  assert.equal((await row(singleApp).get()).data().paymentHistory[0].reimbursements.length, 1);

  // Mixed applications debit an assigned box once. A pending identity does
  // not prevent recording or reversing a valid cash operation.
  const refund = { ...apps[0], itemId: 'mixed-refund', paymentId: 'mixed-advance', amount: 35, expectedBalance: 70 };
  const direct = { ...apps[1], itemId: 'mixed-direct', kind: 'payment', amount: 60, expectedBalance: 90 };
  await row(refund).set({ area: 'Campo', providerId: 'another-commerce', total: 70, paid: true,
    paymentHistory: [{ id: refund.paymentId, method: 'tercero', amount: 70,
      thirdPartyPayerId: inactive, thirdPartyPayerName: 'Pendiente de identificación' }] });
  await row(direct).set({ area: 'Campo', providerId: inactive, total: 90, paymentHistory: [] });
  await ledger.doc('funding').set({ type: 'entrega', status: 'confirmed', toUserEmail: personalOwner, amount: 100 });
  const mixed = { ...base, deliveryId: randomUUID(), providerId: inactive, cashAccount: 'personal', amount: 95,
    parts: { ars: 5, usd: 1, rate: 90 }, applications: [refund, direct] };
  const recordedMixed = await call(mixed);
  assert.equal(recordedMixed.kind, 'mixed');
  assert.equal(recordedMixed.receiptStatus, 'waiting_identity');
  assert.equal(recordedMixed.applications[0].remainingCents, 3500);
  assert.equal(recordedMixed.applications[1].remainingCents, 3000);
  assert.equal((await ledger.doc(mixed.deliveryId).get()).data().amount, 95);
  assert.equal((await call({ action: 'groupedCashBalance', sourceProjectId: projects[0], cashAccount: 'personal' })).availableCents, 500);
  const cancelInput = { action: 'cancelGroupedCashDelivery', deliveryId: mixed.deliveryId, reason: 'Reversión ficticia' };
  assert.equal((await call(cancelInput)).status, 'cancelled');
  assert.equal((await call(cancelInput)).status, 'cancelled');
  assert.equal((await ledger.doc(mixed.deliveryId).get()).exists, false);
  assert.equal((await row(refund).get()).data().paymentHistory[0].reimbursedAmount, 0);
  assert.deepEqual((await row(direct).get()).data().paymentHistory, []);
  console.log('PASS grouped cash: five applications, one debit and receipt, exact currency, verified recipient, failed signing retry, partial mixed applications and audited reversal.');
}
