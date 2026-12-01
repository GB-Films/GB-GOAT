import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function testOwnPaymentCancellation({ db, call, adminRequest, snapshot, hash, availablePersonalCents }) {
  const projectId = 'own-cancellation', collectionName = 'areaExpenses';
  const root = db.doc(`projects/${projectId}`), rows = root.collection(collectionName), ledger = root.collection('cashMovements');
  const actor = uid => ({ uid, token: { email: `${uid}@example.test`, email_verified: true } });
  const editorEmail = actor('editor').token.email;
  const grant = { role: 'jefe_area', allowedTabs: ['areas'], canEditBudgetAreas: true,
    allowedSubcategories: ['Campo||Administración', 'Campo||Proveedores'] };
  const proof = { fileName: 'comprobante.pdf', path: `projects/${projectId}/areaExpenses/duplicate/comprobantes/comprobante.pdf` };
  const payment = (id, details = {}) => ({ id, createdBy: 'editor', createdByEmail: editorEmail,
    amount: 37_000, date: '2026-11-24', detail: 'Pago de prueba', method: 'otro', ...details });
  const personal = (id, details = {}) => payment(id, { method: 'caja_efectivo', cashAccount: 'personal',
    cashMovementId: `cash-${id}`, paidByEmail: editorEmail, ...details });
  const movement = (itemId, p, details = {}) => ({ type: 'pago', cashAccount: 'personal', fromUserEmail: editorEmail,
    amount: p.amount, collectionName, itemId, paymentId: p.id, ...details });
  const expense = (subcategory, paymentHistory) => ({ providerId: 'supplier', area: 'Campo', subcategory, description: 'Fila ficticia',
    paymentHistory, total: paymentHistory.reduce((sum, p) => sum + p.amount, 0), paid: true, paymentLocked: true });
  const duplicate = personal('duplicated', { receipt: proof });
  const keep = personal('keep', { receipt: { ...proof, path: proof.path.replace('/duplicate/', '/keep/') } });
  const pending = personal('pending'), signed = personal('signed'), foreignCash = personal('foreign-cash');
  const other = payment('foreign', { createdBy: 'admin', createdByEmail: 'admin@example.test' });
  const unfunded = payment('unfunded'), excluded = payment('excluded'), ambiguous = payment('ambiguous');
  const shared = payment('shared', { sharedRecordId: 'shared-native' });
  const thirdParty = payment('external', { method: 'tercero', thirdPartyPayerId: 'someone', thirdPartyPayerName: 'Pagador de prueba',
    receipt: { ...proof, path: proof.path.replace('/duplicate/', '/external/') } });
  const otherAdvance = { ...thirdParty, id: 'other-advance', createdBy: 'admin', createdByEmail: 'admin@example.test' };
  const reimbursed = { ...thirdParty, id: 'reimbursed', reimbursements: [{ id: 'repayment', amount: 100 }] };
  const movedReimbursement = { ...thirdParty, id: 'moved-reimbursement' };
  const general = personal('general', { cashAccount: 'general' });
  const scope = (itemId, p) => ({ projectId, collectionName, itemId, paymentId: p.id });
  const input = (itemId, p) => ({ action: 'cancelOwnPayment', ...scope(itemId, p), attemptId: randomUUID(), expectedVersion: hash(snapshot(p)) });
  const invoke = (data, auth = actor('editor')) => call({ auth, data });

  await root.set({ activeAreas: ['Campo'], collaboratorEmails: [editorEmail], cashSubdeliveryRevision: 4 });
  await Promise.all([
    root.collection('collaborators').doc(editorEmail).set(grant),
    ledger.doc('received').set({ type: 'entrega', cashAccount: 'general', toUserEmail: editorEmail, status: 'confirmed', amount: 100_000 }),
    ...[['duplicate', duplicate], ['keep', keep], ['pending', pending], ['signed', signed], ['foreign-cash', foreignCash]]
      .map(([id, p]) => ledger.doc(p.cashMovementId).set(movement(id, p, id === 'foreign-cash' ? { fromUserEmail: 'different@example.test' } : {}))),
    ledger.doc('ambiguous-cash').set(movement('ambiguous', ambiguous)),
    ledger.doc('linked-refund').set({ ...movement('moved', movedReimbursement), type: 'reintegro', cashAccount: 'general',
      amount: 100, reimbursementId: 'legacy-refund' }),
    rows.doc('duplicate').set({ ...expense('Administración', [duplicate]), invoices: [{ fileName: 'factura.pdf', path: 'invoice-evidence' }] }),
    rows.doc('keep').set(expense('Proveedores', [keep])),
    rows.doc('mixed').set({ ...expense('Proveedores', [unfunded, other]), createdBy: 'admin' }),
    rows.doc('excluded').set(expense('Sin permiso', [excluded])),
    rows.doc('external').set({ ...expense('Administración', [thirdParty]), createdBy: 'admin' }),
    rows.doc('someone-elses-advance').set({ ...expense('Administración', [otherAdvance]), createdBy: 'editor' }),
    ...[['pending', pending], ['signed', signed], ['foreign-cash', foreignCash], ['ambiguous', ambiguous], ['shared', shared], ['moved', movedReimbursement],
      ['reimbursed', reimbursed], ['general', general]].map(([id, p]) => rows.doc(id).set(expense('Administración', [p]))),
    db.doc('providerCashReceipts/own-cancel-pending').set({ paymentKey: hash(scope('pending', pending)), status: 'pending_signature' }),
    db.doc('providerCashReceipts/own-cancel-signed').set({ paymentKey: hash(scope('signed', signed)), status: 'cancelled', proof: { complete: true } }),
  ]);

  const operation = input('duplicate', duplicate);
  await assert.rejects(invoke(operation, { ...actor('editor'), token: { ...actor('editor').token, email_verified: false } }), { code: 'permission-denied' });
  await assert.rejects(call(adminRequest(operation)), { code: 'permission-denied' });
  await assert.rejects(invoke(input('mixed', other)), { code: 'permission-denied' });
  await assert.rejects(invoke(input('excluded', excluded)), { code: 'permission-denied' });
  await assert.rejects(invoke(input('general', general)), { code: 'permission-denied' });
  await assert.rejects(invoke({ ...operation, cashMovementId: keep.cashMovementId }), { code: 'invalid-argument' });
  await assert.rejects(invoke({ ...operation, expectedVersion: '0'.repeat(64) }), /El pago cambió/);
  await assert.rejects(invoke(input('pending', pending)), /recibo vigente o firmado/);
  await assert.rejects(invoke(input('signed', signed)), /recibo vigente o firmado/);
  await assert.rejects(invoke(input('shared', shared)), /pagos compartidos/);
  await assert.rejects(invoke(input('someone-elses-advance', otherAdvance)), /cargaste vos/);
  await assert.rejects(invoke(input('reimbursed', reimbursed)), /reintegros/);
  await assert.rejects(invoke(input('moved', movedReimbursement)), /movimiento de caja/);
  await assert.rejects(invoke(input('foreign-cash', foreignCash)), /movimiento de caja/);
  await assert.rejects(invoke(input('ambiguous', ambiguous)), /movimiento de caja/);
  assert.equal((await rows.doc('duplicate').get()).data().paid, true);

  const balance = async () => availablePersonalCents((await ledger.get()).docs.map(doc => doc.data()), editorEmail);
  const openingBalance = await balance();
  const advanceRef = rows.doc('external');
  const correction = { ...scope('external', thirdParty), action: 'correctOwnPayment', attemptId: randomUUID(),
    expectedVersion: hash(snapshot(thirdParty)), amount: 36_000, date: '2026-11-25', detail: 'Detalle del adelanto' };
  await assert.rejects(invoke({ ...correction, ...scope('someone-elses-advance', otherAdvance), expectedVersion: hash(snapshot(otherAdvance)) }),
    /cargaste vos/);
  await assert.rejects(invoke({ ...correction, ...scope('reimbursed', reimbursed), expectedVersion: hash(snapshot(reimbursed)), amount: 99 }),
    /por debajo de sus reintegros/);
  const corrected = await invoke(correction);
  assert.equal(corrected.paymentHistory[0].correctionVersion.length, 64);
  const afterCorrection = (await advanceRef.get()).data();
  assert.equal(afterCorrection.createdBy, 'admin', 'the expense author remains independent of the payment author');
  const updatedAdvance = afterCorrection.paymentHistory[0];
  assert.deepEqual(updatedAdvance, { ...thirdParty, amount: 36_000, date: correction.date, detail: correction.detail, type: 'partial' });
  const advanceCancel = { ...input('external', updatedAdvance), expectedVersion: corrected.paymentHistory[0].correctionVersion };
  const advanceResult = await invoke(advanceCancel);
  assert.deepEqual(advanceResult, { paymentHistory: [], paid: false, cashMovementId: '' });
  assert.deepEqual(await invoke(advanceCancel), advanceResult);
  const archivedAdvance = (await root.collection('activityLog').doc((await advanceRef.get()).data().lastFinancialAuditId).get()).data();
  assert.deepEqual(archivedAdvance.previousPayment, updatedAdvance, 'the receipt and original payer survive in the audit');
  assert.equal(archivedAdvance.previousCashMovement, null);
  assert.equal(await balance(), openingBalance);
  assert.equal((await root.get()).data().cashSubdeliveryRevision, 4);
  assert.equal((await ledger.doc('linked-refund').get()).exists, true);

  const raced = await Promise.allSettled([invoke(operation), invoke({ ...operation, attemptId: randomUUID() })]);
  assert.equal(raced.filter(result => result.status === 'fulfilled').length, 1);
  assert.match(raced.find(result => result.status === 'rejected').reason.message, /ya fue anulado/);
  const succeeded = raced[0].status === 'fulfilled' ? raced[0].value : raced[1].value;
  assert.deepEqual(succeeded, { paymentHistory: [], paid: false, cashMovementId: duplicate.cashMovementId });
  assert.equal(await balance(), openingBalance + duplicate.amount * 100);
  assert.equal((await root.get()).data().cashSubdeliveryRevision, 5);
  const cleared = (await rows.doc('duplicate').get()).data();
  assert.equal(cleared.paymentLocked, true);
  assert.equal(cleared.invoices[0].path, 'invoice-evidence');
  const auditRef = root.collection('activityLog').doc(cleared.lastFinancialAuditId);
  const audit = (await auditRef.get()).data();
  assert.deepEqual(audit.previousPayment, duplicate);
  assert.deepEqual(audit.previousCashMovement, movement('duplicate', duplicate));
  assert.equal(audit.deletedBy, 'editor');
  assert.deepEqual(await invoke({ ...operation, attemptId: auditRef.id.replace('own-payment-cancelled-', '') }), succeeded);
  assert.equal(await balance(), openingBalance + duplicate.amount * 100);
  assert.equal((await ledger.doc(duplicate.cashMovementId).get()).exists, false);
  assert.deepEqual((await ledger.doc(keep.cashMovementId).get()).data(), movement('keep', keep));
  assert.deepEqual((await rows.doc('keep').get()).data(), expense('Proveedores', [keep]));

  const partial = await invoke(input('mixed', unfunded));
  assert.equal(partial.paid, false);
  assert.deepEqual(partial.paymentHistory.map(p => p.id), [other.id]);
  assert.deepEqual((await rows.doc('mixed').get()).data().paymentHistory, [other]);

  const deleteScope = { projectId, itemId: 'duplicate' };
  await assert.rejects(invoke({ action: 'previewDeleteUnpaidAreaExpense', ...deleteScope }), { code: 'permission-denied' });
  const preview = await call(adminRequest({ action: 'previewDeleteUnpaidAreaExpense', ...deleteScope }));
  assert.equal(preview.invoiceCount, 1);
  await call(adminRequest({ action: 'deleteUnpaidAreaExpense', ...deleteScope, operationId: randomUUID(), expectedFingerprint: preview.fingerprint }));
  assert.equal((await rows.doc('duplicate').get()).exists, false);
  assert.equal((await auditRef.get()).data().previousPayment.receipt.path, proof.path);
  assert.equal((await rows.doc('keep').get()).data().paid, true);
  console.log('PASS: own payment cancellation with audit, balance recovery and later administrative row removal preserves the other payment.');
}
