
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../functions/package.json', import.meta.url));
const { createProviderPortalAdminHandler } = require('../functions/providerPortalAdmin');
const { createCashReceiptService } = require('../functions/providerCashReceipts');
const { cashReceiptPdf } = require('../functions/providerCashReceiptPdf');

export async function testSettledCashReceipts({ db, admin, adminRequest }) {
  const timestamp = () => admin.firestore.FieldValue.serverTimestamp();
  const clock = () => new Date('2026-12-01T18:00:00Z');
  const date = admin.firestore.Timestamp.fromDate(new Date('2026-12-01T15:00:00Z'));
  const actor = adminRequest({}).auth;
  const providerId = 'settled-cash-synthetic-receiver';
  const receiver = { uid: 'settled-cash-receiver', email: 'settled-receiver@example.test' };
  const stranger = { uid: 'settled-cash-stranger', email: 'settled-stranger@example.test' };
  const externalAdmin = { uid: 'settled-cash-external-admin', token: { email: 'settled-external@example.test', email_verified: true } };
  let identity = false;
  const sign = {
    async prepare(receipt) {
      const pdf = await cashReceiptPdf(receipt);
      assert.equal(pdf.bytes.subarray(0, 5).toString(), '%PDF-');
      assert.equal(pdf.field.signerEmail, receiver.email);
      return { docId: receipt.id, contentHash: receipt.contentHash };
    },
    async verify(_link, signer) { assert.deepEqual(signer, receiver); return { complete: true, signerDni: '12345678' }; },
    async cancelCashReceipt() {},
  };
  const office = createProviderPortalAdminHandler({ db, sign, timestamp, clock,
    findAccount: async address => identity && address === receiver.email ? { ...receiver, emailVerified: true } : null });
  const portal = createCashReceiptService({ db, sign, timestamp, clock });
  const call = input => office(adminRequest(input));
  const builder = (action, applications, overrides = {}) => ({ action, providerId, applications, ...overrides });
  const candidates = entries => call(builder('settledCashReceiptCandidates', entries));
  const request = (entries, overrides) => call(builder('requestSettledCashReceipt', entries, { confirmed: true, currency: 'ARS', ...overrides }));
  await Promise.all([
    db.doc(`users/${externalAdmin.uid}`).set({ role: 'admin', email: externalAdmin.token.email }),
    db.doc(`providers/${providerId}`).set({ type: 'persona', name: 'Persona ficticia', lastName: 'Reintegros', dni: '12345678', portalAccessEmail: receiver.email }),
    db.doc(`providerPortalUsers/${receiver.uid}/memberships/${providerId}`).set({ status: 'active', email: receiver.email }),
  ]);
  const amounts = [35416.64, 16900, 9700, 12800, 11700, 200, 400];
  const rows = amounts.map((amount, index) => {
    const projectId = `settled-receipts-${[0, 1, 1, 2, 3, 0, 2][index]}`;
    const reference = { projectId, collectionName: index === 3 ? 'budgetItems' : 'areaExpenses',
      itemId: `expense-${index}`, paymentId: `advance-${index}`, reimbursementId: `refund-${index}` };
    const movementRef = db.doc(`projects/${projectId}/cashMovements/movement-${index}`);
    const rowRef = db.doc(`projects/${projectId}/${reference.collectionName}/${reference.itemId}`);
    return {
      reference, amount, rowRef, movementRef,
      effectiveDate: index === 5 ? '2026-12-02' : date,
    };
  });
  for (const projectId of new Set(rows.map(row => row.reference.projectId))) {
    await db.doc(`projects/${projectId}`).set({ name: projectId, activeAreas: ['Campo'] });
  }
  for (const [index, row] of rows.entries()) {
    const { reference, amount, rowRef, movementRef, effectiveDate } = row;
    const payer = index === 6 ? 'another-provider' : providerId;
    const refund = { id: reference.reimbursementId, amount, date: effectiveDate, cashAccount: 'general',
      cashMovementId: movementRef.id, createdBy: actor.uid, createdByEmail: actor.token.email };
    await rowRef.set({ area: index === 3 ? 'No gestionada' : 'Campo', paid: true, total: amount,
      description: `Viaje ficticio ${index}`, ...(index === 0 ? {} : { providerId: 'expense-supplier' }),
      paymentHistory: [{ id: reference.paymentId, method: 'tercero', amount, thirdPartyPayerId: payer,
        reimbursedAmount: amount, reimbursements: [refund], receipt: { path: `original-${index}` } }] });
    await movementRef.set({ ...reference, type: 'reintegro', amount, date: effectiveDate, cashAccount: 'general',
      thirdPartyPayerId: payer, fromUserName: 'Responsable ficticio', createdBy: actor.uid, createdByEmail: actor.token.email });
  }
  const refs = rows.map(row => row.reference);
  const before = async () => Promise.all(rows.flatMap(({ rowRef, movementRef }) => [rowRef, movementRef]).map(async ref => (await ref.get()).data()));
  const initial = await before();
  const eligible = (await candidates(refs)).candidates;
  assert.equal(eligible.length, 6);
  assert.equal(eligible.some(row => row.reimbursementId === refs[6].reimbursementId), false);
  await rows[0].movementRef.update({ type: 'transferencia' });
  assert.equal((await candidates([refs[0]])).candidates.length, 0);
  await rows[0].movementRef.update({ type: 'reintegro' });
  const none = await office({ auth: externalAdmin, data: builder('settledCashReceiptCandidates', refs) });
  assert.deepEqual(none.candidates, []);
  await assert.rejects(request(eligible), /misma fecha/);
  const selected = eligible.filter(row => row.date === '2026-12-01');
  await assert.rejects(request(selected, { confirmed: false }), /Confirmá/);
  await assert.rejects(request([{ ...selected[0], snapshot: 'stale' }]), /cambió/);
  assert.equal((await db.collection('providerCashReceiptReimbursementKeys').get()).size, 0);
  const [first, retry] = await Promise.all([request(selected), request([...selected].reverse())]);
  assert.equal(first.receiptStatus, 'waiting_identity');
  assert.equal(first.receiptsOnly, true);
  assert.equal(first.amountCents, 8651664);

  assert.equal(retry.id, first.id, 'the same set has one durable reservation');
  await assert.rejects(office({ auth: externalAdmin, data: builder('requestSettledCashReceipt', selected, { confirmed: true, currency: 'ARS' }) }),
    { code: 'permission-denied' });
  await assert.rejects(request(selected.slice(0, 3)), /ya está cubierto/);
  await assert.rejects(call({ action: 'cancelGroupedCashDelivery', deliveryId: first.id, reason: 'Prueba' }), /anular la solicitud/);

  identity = true;
  await rows[0].movementRef.update({ amount: rows[0].amount + 1 });
  const stale = await call({ action: 'requestGroupedCashReceipt', deliveryId: first.id });
  assert.match(stale.receiptError, /reintegro cambió/);
  assert.equal(stale.receiptId, '');
  await rows[0].movementRef.update({ amount: rows[0].amount });
  const prepared = await call({ action: 'requestGroupedCashReceipt', deliveryId: first.id });
  assert.equal(prepared.receiptStatus, 'requested');
  const financialGroup = (await db.doc(`providerCashDeliveries/${first.id}`).get()).data();
  const signature = (await db.doc(`providerCashReceipts/${prepared.receiptId}`).get()).data();
  assert.equal(signature.actor.email, receiver.email);
  assert.equal(signature.content.applications.length, 5);
  assert.equal(signature.content.projectIds.length, 4);
  assert.equal(signature.content.payment.amountCents, 8651664);
  assert.equal((await db.doc(`projects/${financialGroup.sourceProjectId}/cashMovements/${first.id}`).get()).exists, false);
  assert.equal((await candidates(refs)).candidates.length, 1);
  await assert.rejects(portal.complete(stranger, { providerId, receiptId: prepared.receiptId }), { code: 'permission-denied' });

  // A later change in the historical source expires the unsigned request.
  await rows[0].movementRef.update({ amount: rows[0].amount + 1 });
  assert.equal(await portal.current(signature), false);
  await rows[0].movementRef.update({ amount: rows[0].amount });
  await call({ action: 'cancelCashReceipt', receiptId: prepared.receiptId, reason: 'Prueba documental' });
  const second = await call({ action: 'requestGroupedCashReceipt', deliveryId: first.id });
  assert.notEqual(second.receiptId, prepared.receiptId);
  assert.equal((await portal.complete(receiver, { providerId, receiptId: second.receiptId })).status, 'signed');
  await assert.rejects(call({ action: 'cancelCashReceipt', receiptId: second.receiptId, reason: 'Prueba' }), /ya está firmado/);
  assert.deepEqual(await before(), initial, 'request, cancellation, reissue and signature preserve the five historical reimbursements and their cash movements');
  console.log('PASS settled cash receipts: five historical applications, one document, unchanged expenses and cash, access, idempotency, identity recovery and signing.');
}


export async function testSettledCashNative({ db, deps, request, portal, sign, signActual }) {
  const uid = 'historical-receipt-admin', email = 'agustin@granberta.com';
  const providerId = 'historical-receipt-provider';
  const identity = { uid: 'historical-receipt-signer', email: 'historical-receipt-signer@example.test', emailVerified: true };
  const date = '2026-12-01';
  await db.doc(`users/${uid}`).set({ role: 'admin', email });
  await db.doc(`providers/${providerId}`).set({ type: 'persona', name: 'Proveedor ficticio', dni: '12345678', portalAccessEmail: identity.email });
  await db.doc(`providerPortalUsers/${identity.uid}/memberships/${providerId}`).set({ providerId, status: 'active', email: identity.email });
  const refs = ['first', 'second'].map((name, index) => ({
    projectId: `receipt-native-${name}`, collectionName: 'areaExpenses', itemId: 'expense', paymentId: 'advance',
    reimbursementId: `historical-${index}`,
  }));
  for (const [index, ref] of refs.entries()) {
    const amount = index ? 170.15 : 24.85, movementId = 'old-cash';
    await db.doc(`projects/${ref.projectId}`).set({ name: `Proyecto ficticio ${index + 1}`, activeAreas: ['Arte'] });
    await db.doc(`projects/${ref.projectId}/${ref.collectionName}/${ref.itemId}`).set({ area: 'Arte', total: amount,
      providerId: 'original-vendor', description: `Adelanto ${index + 1}`, paymentHistory: [
        { id: ref.paymentId, amount, method: 'tercero', thirdPartyPayerId: providerId,
          reimbursements: [{ id: ref.reimbursementId, amount, date, cashAccount: 'general', cashMovementId: movementId,
            createdBy: uid, createdByEmail: email }], reimbursedAmount: amount },
      ] });
    await db.doc(`projects/${ref.projectId}/cashMovements/${movementId}`).set({ ...ref, date, type: 'reintegro', amount,
      cashAccount: 'general', thirdPartyPayerId: providerId, createdBy: uid, createdByEmail: email, fromUserName: 'Responsable de prueba' });
  }
  const office = createProviderPortalAdminHandler({ ...deps, findAccount: async address => address === identity.email ? identity : null });
  const call = data => office(request(uid, email, data));
  const recipient = data => portal(request(identity.uid, identity.email, { ...data, providerId }));
  const { candidates } = await call({ action: 'settledCashReceiptCandidates', providerId, applications: refs });
  const prepared = await call({ action: 'requestSettledCashReceipt', providerId, applications: candidates, currency: 'ARS', confirmed: true });
  assert.equal(prepared.receiptStatus, 'requested');
  const document = (await recipient({ action: 'myDocuments' })).documents.find(entry => entry.cashReceiptId === prepared.receiptId);
  assert.equal(document.declarationKind, 'cash_receipt');
  assert.equal(document.receiptAmountCents, 19500);
  assert(!(await sign.list({ email: 'unrelated@example.test' })).some(doc => doc.cashReceiptId === prepared.receiptId));
  await signActual({ id: document.cashReceiptId }, identity.email, identity.uid);
  assert.equal((await recipient({ action: 'completeCashReceipt', receiptId: prepared.receiptId })).status, 'signed');
  for (const artifact of ['signed', 'certificate']) {
    const file = await recipient({ action: 'signingFile', documentId: document.documentId, projectId: document.projectId, requestId: document.id, artifact });
    assert.equal(Buffer.from(file.base64, 'base64').subarray(0, 5).toString(), '%PDF-');
  }
  for (const ref of refs) assert.equal((await db.collection(`projects/${ref.projectId}/cashMovements`).get()).size, 1);
  console.log('PASS settled cash receipts: native GOAT and GB Sign, recipient portal, electronic signature, signed PDF and certificate.');
}
