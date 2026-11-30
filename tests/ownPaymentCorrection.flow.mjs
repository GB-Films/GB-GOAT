import assert from 'node:assert/strict';
export async function testOwnPaymentCorrections({ db, call, snapshot, hash }) {
  const projectId = 'own-corrections', root = db.doc(`projects/${projectId}`);
  const auth = (uid = 'editor') => ({ uid, token: { email: `${uid}@example.test`, email_verified: true } });
  await root.set({ name: 'Proyecto ficticio', activeAreas: ['Post'], collaboratorEmails: ['editor@example.test', 'viewer@example.test'] });
  for (const uid of ['editor', 'viewer']) {
    await db.doc(`users/${uid}`).set({ role: 'colaborador', email: `${uid}@example.test` });
    await root.collection('collaborators').doc(`${uid}@example.test`).set({ role: 'jefe_produccion', canEditBudgetAreas: true, allowedTabs: ['areas'], allowedCategories: ['Post'] });
  }
  const other = { id: 'other', amount: 40, date: '2026-10-20', detail: 'Otro autor', method: 'otro', createdBy: 'admin', createdByEmail: 'admin@example.test' };
  const own = { id: 'own', amount: 20, date: '2026-10-20', detail: 'Original', method: 'otro', createdBy: 'editor', createdByEmail: 'editor@example.test' };
  const expenseRef = root.collection('areaExpenses').doc('expense');
  await expenseRef.set({ providerId: 'supplier', area: 'Post', subcategory: '', total: 100, paymentHistory: [other, own], paymentLocked: true, paymentAuthorIds: ['admin', 'editor'] });
  const request = { action: 'correctOwnPayment', projectId, collectionName: 'areaExpenses', itemId: 'expense', paymentId: 'own', attemptId: 'first', expected: snapshot(own), amount: 30, date: '2026-10-29', detail: 'Corregido' };
  const invoke = (input = request, uid = 'editor') => call({ auth: auth(uid), data: input });
  const corrected = await invoke();
  assert.equal(corrected.paymentHistory[1].amount, 30);
  const { correctionVersion: _version, ...unmodified } = corrected.paymentHistory[0];
  assert.deepEqual(unmodified, other);
  assert.equal((await invoke()).repeated, true);
  const audit = (await root.collection('activityLog').doc('own-payment-first').get()).data();
  assert.equal(audit.before.createdBy, 'editor'); assert.equal(audit.after.createdBy, 'editor'); assert.equal(audit.oldAmount, 20); assert.equal(audit.amount, 30);
  await assert.rejects(invoke({ ...request, amount: 31 }), /intento/);
  await assert.rejects(invoke({ ...request, attemptId: 'stale' }), /cambió/);
  await assert.rejects(invoke({ ...request, attemptId: 'foreign', paymentId: 'other', expected: snapshot(other) }), /cargaste vos/);
  await assert.rejects(invoke({ ...request, attemptId: 'other-actor' }, 'viewer'), /cargaste vos/);
  const fresh = { ...request, attemptId: 'new', expected: snapshot(corrected.paymentHistory[1]) };
  for (const amount of [-1, 0, 1.001, 61, Infinity]) await assert.rejects(invoke({ ...fresh, amount }));
  await assert.rejects(call({ auth: { ...auth(), token: { ...auth().token, email_verified: false } }, data: fresh }), /Verificá/);
  await root.collection('collaborators').doc('editor@example.test').update({ excludedSubcategories: ['Post||'] });
  await assert.rejects(invoke(fresh), /área/);
  await root.collection('collaborators').doc('editor@example.test').update({ excludedSubcategories: [] });
  await root.collection('collaborators').doc('editor@example.test').update({ allowedCategories: [] });
  await assert.rejects(invoke(fresh), /área/);
  await root.collection('collaborators').doc('editor@example.test').update({ allowedCategories: ['Post'] });
  await expenseRef.update({ paymentHistory: [other, { ...own, cashMovementId: 'cash', cashAccount: 'personal', paidByEmail: 'editor@example.test', method: 'caja_efectivo' }] });
  await root.collection('cashMovements').doc('delivery').set({ type: 'entrega', amount: 50, toUserEmail: 'editor@example.test', status: 'confirmed' });
  await root.collection('cashMovements').doc('cash').set({ type: 'pago', amount: 20, fromUserEmail: 'editor@example.test', cashAccount: 'personal', collectionName: 'areaExpenses', itemId: 'expense', paymentId: 'own' });
  const cashPayment = (await expenseRef.get()).data().paymentHistory[1];
  const cashRequest = { ...request, attemptId: 'cash-limit', expected: snapshot(cashPayment), amount: 51 };
  await assert.rejects(invoke(cashRequest), /saldo disponible de tu caja/);
  const pendingReceipt = root.collection('cashMovements').doc('pending-receipt');
  await pendingReceipt.set({ type: 'transferencia', subdelivery: true, receiptVersion: 1, status: 'pending', amount: 100, fromUserEmail: 'viewer@example.test', toUserEmail: 'editor@example.test', cashAccount: 'personal' });
  await assert.rejects(invoke({ ...cashRequest, attemptId: 'pending-receipt-blocked' }), /saldo disponible de tu caja/, 'unconfirmed incoming cash cannot fund a correction');
  await invoke({ ...cashRequest, attemptId: 'cash-ok', amount: 35 });
  assert.equal((await root.collection('cashMovements').doc('cash').get()).data().amount, 35);
  assert.equal((await expenseRef.get()).data().paymentHistory[0].amount, 40);
  await pendingReceipt.update({ status: 'confirmed' });
  const beforeReceiptSpend = (await expenseRef.get()).data().paymentHistory[1];
  await invoke({ ...cashRequest, expected: snapshot(beforeReceiptSpend), attemptId: 'confirmed-receipt-available', amount: 55 });
  assert.equal((await root.collection('cashMovements').doc('cash').get()).data().amount, 55);
  await root.collection('cashMovements').doc('cash').update({ fromUserEmail: 'viewer@example.test' });
  const latest = (await expenseRef.get()).data().paymentHistory[1];
  await assert.rejects(invoke({ ...request, attemptId: 'foreign-box', expected: snapshot(latest) }), /caja|vínculo/);
  await root.update({ collaboratorEmails: ['viewer@example.test'] }); await root.collection('collaborators').doc('editor@example.test').delete();
  await assert.rejects(invoke({ ...request, attemptId: 'removed', expected: snapshot(latest) }), /acceso/);
  const parallelRoot = db.doc('projects/own-parallel');
  await parallelRoot.set({ collaboratorEmails: ['editor@example.test'], activeAreas: ['Post'] });
  await parallelRoot.collection('collaborators').doc('editor@example.test').set({ role: 'jefe_produccion', canEditBudgetAreas: true, allowedTabs: ['areas'], allowedCategories: ['Post'] });
  await parallelRoot.collection('cashMovements').doc('delivery').set({ type: 'entrega', amount: 50, toUserEmail: 'editor@example.test', status: 'confirmed' });
  const attempts = [];
  for (const [index, amount] of [20, 10].entries()) {
    const payment = { ...own, id: `p${index}`, amount, cashMovementId: `m${index}`, cashAccount: 'personal', paidByEmail: 'editor@example.test', method: 'caja_efectivo' };
    await parallelRoot.collection('areaExpenses').doc(`e${index}`).set({ providerId: 'supplier', area: 'Post', subcategory: '', total: 100, paymentHistory: [payment] });
    await parallelRoot.collection('cashMovements').doc(`m${index}`).set({ type: 'pago', amount, fromUserEmail: 'editor@example.test', cashAccount: 'personal', collectionName: 'areaExpenses', itemId: `e${index}`, paymentId: payment.id });
    attempts.push({ ...request, projectId: 'own-parallel', itemId: `e${index}`, paymentId: payment.id, attemptId: `parallel-${index}`, expected: snapshot(payment), amount: amount + 15 });
  }
  const simultaneous = await Promise.allSettled(attempts.map(attempt => invoke(attempt)));
  assert.equal(simultaneous.filter(result => result.status === 'fulfilled').length, 1, 'two corrections cannot spend the same available cash');
  console.log('PASS: own payment corrections preserve foreign history, validate live author/scope/cash, audit atomically and reject stale, repeated-with-changes, excessive and revoked requests.');
  await testOwnPaymentCashAssignment({ db, own, other, invoke, snapshot, hash });
}

async function testOwnPaymentCashAssignment({ db, own, other, invoke, snapshot, hash }) {
  const projectId = 'own-cash-assignment', root = db.doc(`projects/${projectId}`);
  const ledger = root.collection('cashMovements'), area = root.collection('areaExpenses');
  const receipt = { path: `projects/${projectId}/areaExpenses/unfunded/comprobantes/original.pdf`, fileName: 'original.pdf', id: 'original' };
  const unfunded = { ...own, id: 'unfunded-payment', amount: 30, receipt };
  const external = { ...own, id: 'external-payment', method: 'tercero', thirdPartyPayerId: 'third-party' };
  const shared = { ...own, id: 'shared-payment', sharedRecordId: 'shared-record' };
  const orphan = { ...own, id: 'orphan-payment' };
  const denied = { ...own, id: 'denied-payment' };
  const parallel = [1, 2].map(index => ({ ...own, id: `later-${index}`, amount: 25 }));
  const { method: _method, ...legacy } = { ...own, id: 'legacy-payment', amount: 5 };
  const expense = (subcategory, payments) => ({ area: 'Post', subcategory, total: 70, providerId: 'supplier',
    description: 'Gasto ficticio', paymentHistory: payments, paymentLocked: true, paid: payments.reduce((sum, p) => sum + p.amount, 0) === 70 });
  await root.set({ activeAreas: ['Post'], collaboratorEmails: ['editor@example.test', 'viewer@example.test'] });
  await Promise.all([
    ...['editor', 'viewer'].map(uid => root.collection('collaborators').doc(`${uid}@example.test`).set({
      role: 'jefe_area', canEditBudgetAreas: true, allowedTabs: ['areas'], allowedSubcategories: ['Post||Permitida'],
    })),
    ledger.doc('ready').set({ type: 'entrega', amount: 60, toUserEmail: 'editor@example.test', status: 'confirmed' }),
    ledger.doc('pending').set({ type: 'transferencia', amount: 100, cashAccount: 'personal', subdelivery: true, status: 'pending',
      fromUserEmail: 'viewer@example.test', toUserEmail: 'editor@example.test' }),
    ledger.doc('orphan').set({ type: 'pago', amount: 20, cashAccount: 'personal', fromUserEmail: 'viewer@example.test',
      collectionName: 'areaExpenses', itemId: 'orphan', paymentId: orphan.id }),
    area.doc('unfunded').set(expense('Permitida', [other, unfunded])),
    area.doc('external').set(expense('Permitida', [external])),
    area.doc('shared').set(expense('Permitida', [shared])),
    area.doc('orphan').set(expense('Permitida', [orphan])),
    area.doc('denied').set(expense('Excluida', [denied])),
    area.doc('legacy').set(expense('Permitida', [legacy])),
    ...parallel.map(p => area.doc(p.id).set(expense('Permitida', [p]))),
  ]);
  const assign = (itemId, payment, attemptId = itemId) => ({ action: 'assignOwnPaymentCash', projectId, collectionName: 'areaExpenses',
    itemId, paymentId: payment.id, expected: snapshot(payment), amount: payment.amount, date: payment.date, detail: payment.detail, attemptId });
  const requested = assign('unfunded', unfunded);
  await assert.rejects(invoke(requested, 'viewer'), { code: 'permission-denied' });
  await assert.rejects(invoke(assign('unfunded', other, 'foreign')), { code: 'permission-denied' });
  await assert.rejects(invoke(assign('denied', denied)), { code: 'permission-denied' });
  await assert.rejects(invoke(assign('shared', shared)), { code: 'permission-denied' });
  await assert.rejects(invoke(assign('external', external)), /sin caja ni terceros/);
  await assert.rejects(invoke(assign('orphan', orphan)), /Ya hay un movimiento/);
  await assert.rejects(invoke({ ...requested, cashAccount: 'general' }), { code: 'invalid-argument' });

  const result = await invoke(requested);
  const movementId = 'payment-unfunded-payment';
  assert.equal(result.paid, true);
  assert.equal(result.cashMovement.id, movementId);
  assert.equal(result.paymentHistory.length, 2);
  const { paymentHistory } = (await area.doc('unfunded').get()).data();
  assert.deepEqual(paymentHistory[0], other);
  const payment = paymentHistory[1];
  for (const key of ['id', 'date', 'amount', 'detail', 'createdBy', 'createdByEmail', 'receipt']) assert.deepEqual(payment[key], unfunded[key]);
  assert.equal(payment.cashMovementId, movementId);
  assert.equal(payment.method, 'caja_efectivo');
  assert.equal(payment.paidByEmail, 'editor@example.test');
  const debit = (await ledger.doc(movementId).get()).data();
  assert.equal(debit.fromUserEmail, 'editor@example.test');
  assert.equal(debit.cashAccount, 'personal');
  assert.equal(debit.amount, 30);
  assert.equal(debit.paymentId, unfunded.id);
  assert.equal((await root.get()).data().cashSubdeliveryRevision, 1);
  const audit = (await root.collection('activityLog').doc('own-payment-unfunded').get()).data();
  assert.equal(audit.before.method, 'otro');
  assert.equal(audit.after.cashMovementId, movementId);
  const retry = await invoke(requested);
  assert.equal(retry.repeated, true);
  assert.deepEqual(retry.cashMovement, result.cashMovement);
  await assert.rejects(invoke({ ...requested, attemptId: 'stale-assignment' }), /El pago cambió/);
  await assert.rejects(invoke(assign('unfunded', payment, 'already-assigned')), /sin caja ni terceros/);
  assert.equal((await ledger.where('paymentId', '==', unfunded.id).get()).size, 1);

  const concurrent = await Promise.allSettled(parallel.map(p => invoke(assign(p.id, p))));
  assert.equal(concurrent.filter(entry => entry.status === 'fulfilled').length, 1);
  assert.match(concurrent.find(entry => entry.status === 'rejected').reason.message, /saldo disponible/);
  const legacyResult = await invoke(assign('legacy', legacy));
  assert.equal(legacyResult.cashMovement.amount, 5);
  assert.equal((await ledger.where('fromUserEmail', '==', 'editor@example.test').get()).docs
    .reduce((sum, doc) => sum + doc.data().amount, 0), 60);
  const remove = { ...assign('unfunded', payment, 'remove-personal'), action: 'removeOwnPaymentCash' };
  const cashReceipt = db.doc('providerCashReceipts/own-correction-pending');
  await cashReceipt.set({ paymentKey: hash({ projectId, collectionName: 'areaExpenses', itemId: 'unfunded', paymentId: payment.id }), status: 'pending_signature' });
  await assert.rejects(invoke(remove), /recibo vigente o firmado/);
  await cashReceipt.update({ status: 'cancelled' });
  await assert.rejects(invoke(remove, 'viewer'), { code: 'permission-denied' });
  await assert.rejects(invoke({ ...remove, paidByEmail: 'viewer@example.test' }), { code: 'invalid-argument' });
  const removed = await invoke(remove);
  assert.equal(removed.removedCashMovementId, movementId);
  assert.equal(removed.paid, true);
  assert.equal((await ledger.doc(movementId).get()).exists, false);
  const withoutCash = (await area.doc('unfunded').get()).data().paymentHistory[1];
  assert.equal(withoutCash.method, 'otro');
  assert.equal(withoutCash.cashMovementId, undefined);
  assert.equal(withoutCash.cashAccount, undefined);
  assert.deepEqual(withoutCash.receipt, receipt);
  assert.deepEqual((await area.doc('unfunded').get()).data().paymentHistory[0], other);
  assert.equal((await invoke(remove)).removedCashMovementId, movementId);
  assert.equal((await invoke(assign('unfunded', withoutCash, 'reassign-personal'))).cashMovement.id, movementId);
  assert.equal((await invoke(remove)).removedCashMovementId, undefined, 'a delayed retry cannot hide reassigned cash');
  assert.equal((await ledger.doc(movementId).get()).exists, true);
  console.log('PASS: an authorized author assigns or removes their own cash while preserving the payment and documents.');
}
