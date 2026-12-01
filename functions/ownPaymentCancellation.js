const { HttpsError } = require('firebase-functions/v2/https');
const { email, hash, list } = require('./providerPortalModel');
const { projectFinanceAccess } = require('./projectFinanceAccess');
const { canEditAreaExpense } = require('./projectReadScope');
const { isInternalBudgetEstimate } = require('./internalBudgetEstimate');
const { paymentCorrectionSnapshot } = require('./paymentCorrectionSnapshot');
const { assertCashReceiptCanChange } = require('./providerCashReceipts');
const { scopedFiles, wire } = require('./projectScopedReads');

const fail = (message, code = 'failed-precondition') => { throw new HttpsError(code, message); };
const cents = amount => Math.round(amount * 100);
const validId = value => typeof value === 'string' && /^[\w-]{1,160}$/.test(value);

function createOwnPaymentCancellation({ db, timestamp }) {
  return async (actor, input) => {
    const { projectId, itemId, paymentId, attemptId, expectedVersion } = input;
    const collectionName = 'areaExpenses';
    if (![projectId, itemId, paymentId].every(validId) || input.collectionName !== collectionName
      || typeof expectedVersion !== 'string' || !/^[a-f0-9]{64}$/.test(expectedVersion)
      || typeof attemptId !== 'string' || !/^[a-f0-9-]{36}$/i.test(attemptId)
      || Object.keys(input).some(key => !['action', 'projectId', 'collectionName', 'itemId', 'paymentId', 'attemptId', 'expectedVersion'].includes(key))) {
      fail('Volvé a abrir el pago antes de confirmar la anulación.', 'invalid-argument');
    }

    const scope = { projectId, collectionName, itemId, paymentId };
    const root = db.doc(`projects/${projectId}`);
    const expenseRef = root.collection(collectionName).doc(itemId);
    const auditRef = root.collection('activityLog').doc(`own-payment-cancelled-${attemptId}`);
    const fingerprint = hash({ actor, scope, expectedVersion });
    const cancelPayment = () => db.runTransaction(async tx => {
      const access = await projectFinanceAccess({ db, transaction: tx, actor, projectId });
      const [expenseSnap, priorAudit] = await Promise.all([tx.get(expenseRef), tx.get(auditRef)]);
      const expense = expenseSnap.data();
      if (!canEditAreaExpense(access, expense) || isInternalBudgetEstimate(expense)
        || !list(access.project.activeAreas).includes(expense.area)) {
        fail('No tenés permiso para anular pagos de esta fila.', 'permission-denied');
      }
      const history = list(expense.paymentHistory);
      const response = (payments, paid, cashMovementId) => ({
        paymentHistory: wire(scopedFiles(projectId, collectionName, { id: itemId, paymentHistory: payments }).paymentHistory), paid, cashMovementId,
      });
      if (priorAudit.exists) {
        const prior = priorAudit.data();
        if (prior.fingerprint !== fingerprint) fail('Este intento corresponde a otro pago. Volvé a abrir el historial.');
        return response(history, expense.paid === true, prior.cashMovementId);
      }

      const matching = history.filter(payment => payment?.id === paymentId);
      if (matching.length !== 1) fail('El pago cambió o ya fue anulado. Actualizá el historial.');
      const [payment] = matching;
      if (payment.createdBy !== actor.uid || payment.createdByEmail && email(payment.createdByEmail) !== actor.email) {
        fail('Sólo podés anular los pagos que cargaste vos.', 'permission-denied');
      }
      const isAdvance = payment.method === 'tercero';
      if (payment.sharedRecordId || !isAdvance && (payment.thirdPartyPayerId || payment.thirdPartyPayerName)) {
        fail('Administración debe revisar los pagos compartidos o con datos de pagador inconsistentes.');
      }
      if (payment.reimbursements != null && (!Array.isArray(payment.reimbursements) || payment.reimbursements.length)
        || payment.reimbursedAmount && Number(payment.reimbursedAmount) !== 0) fail('Primero hay que revisar los reintegros de este pago.');
      if (payment.cashAccount === 'general' || payment.paidByEmail && email(payment.paidByEmail) !== actor.email) {
        fail('Sólo podés anular un egreso de tu propia caja del proyecto.', 'permission-denied');
      }
      if (hash(paymentCorrectionSnapshot(payment)) !== expectedVersion) fail('El pago cambió. Volvé a abrir el historial antes de anularlo.');
      if (!Number.isFinite(Number(expense.total))
        || history.some(row => !Number.isFinite(row?.amount) || cents(row.amount) <= 0 || !Number.isSafeInteger(cents(row.amount)))) {
        fail('El historial de pagos necesita revisión antes de anular este pago.');
      }

      const [cash] = await Promise.all([
        tx.get(root.collection('cashMovements').where('itemId', '==', itemId).limit(501)),
        assertCashReceiptCanChange(db, tx, scope),
      ]);

      const movements = cash.docs.filter(doc => {
        const row = doc.data();
        return doc.id === payment.cashMovementId || (!row.collectionName || row.collectionName === collectionName)
          && (row.paymentId === paymentId || !row.paymentId && ['pago', 'reintegro'].includes(row.type));
      });
      const cashRef = payment.cashMovementId;
      const movementDoc = movements[0];
      const movement = movementDoc?.data();
      const hasSamePersonalMovement = validId(cashRef) && movements.length === 1 && movementDoc.id === cashRef
        && payment.method === 'caja_efectivo' && (payment.cashAccount || 'personal') === 'personal'
        && movement.type === 'pago' && (movement.cashAccount || 'personal') === 'personal'
        && email(movement.fromUserEmail) === actor.email && email(payment.paidByEmail) === actor.email
        && movement.collectionName === collectionName && movement.paymentId === paymentId && typeof movement.amount === 'number'
        && cents(movement.amount) === cents(payment.amount) && !movement.sharedRecordId && !movement.subdelivery
        && (!movement.status || movement.status === 'confirmed');
      const isWithoutCashMovement = !cashRef && !payment.cashAccount && !movements.length
        && (isAdvance || !payment.method || payment.method === 'otro');
      if (cash.size > 500 || !hasSamePersonalMovement && !isWithoutCashMovement) {
        fail('El movimiento de caja no coincide con el pago. Pedile a Administración que lo revise.');
      }

      const remaining = history.filter(row => row.id !== paymentId);
      const remainingCents = remaining.reduce((sum, row) => sum + cents(row.amount), 0);
      if (!Number.isSafeInteger(remainingCents)) fail('El historial de pagos necesita revisión antes de anular este pago.');
      const paid = remaining.length > 0 && remainingCents >= cents(Number(expense.total));
      const now = timestamp();
      tx.update(expenseRef, { paymentHistory: remaining, paid, paymentLocked: true, lastFinancialAuditId: auditRef.id, updatedAt: now });
      if (hasSamePersonalMovement) {
        tx.delete(movementDoc.ref);
        tx.update(root, { cashSubdeliveryRevision: (Number(access.project.cashSubdeliveryRevision) || 0) + 1 });
      }
      tx.create(auditRef, { action: 'payment_deleted', ...scope, fingerprint, amount: payment.amount,
        cashMovementId: cashRef || '', deletedCashMovementCount: hasSamePersonalMovement ? 1 : 0,
        paymentIndex: history.indexOf(payment), previousPayment: payment, previousCashMovement: movement || null,
        deletedBy: actor.uid, deletedByEmail: actor.email, deletedByName: String(access.user?.displayName || actor.email),
        deletedByRole: access.collaborator?.role || access.user?.role || '', createdAt: now });
      return response(remaining, paid, cashRef || '');
    });
    try {
      return await cancelPayment();
    } catch (error) {
      if (error?.code !== 3 || !/transaction is invalid or closed/i.test(error.details || error.message)) throw error;
      // A fresh transaction uses the same audit key and rechecks the current payment.
      return cancelPayment();
    }
  };
}

module.exports = { createOwnPaymentCancellation };
