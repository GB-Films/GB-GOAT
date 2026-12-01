const { canAccessGeneralCash } = require('./generalCashAccess');
const { HttpsError } = require('firebase-functions/v2/https');
const { email, hash, id, list } = require('./providerPortalModel');
const { projectFinanceAccess } = require('./projectFinanceAccess');
const { canEditAreaExpense } = require('./projectReadScope');
const { availablePersonalCents } = require('./cashSubdelivery');
const { isInternalBudgetEstimate } = require('./internalBudgetEstimate');
const fail = message => { throw new HttpsError('failed-precondition', message); };
const cents = value => Math.round(Number(value) * 100);
const { paymentCorrectionSnapshot } = require('./paymentCorrectionSnapshot');
const { assertCashReceiptCanChange } = require('./providerCashReceipts');
const { scopedFiles } = require('./projectScopedReads');
const clientValue = value => value?.toDate ? value.toDate().toISOString() : value instanceof Date ? value.toISOString()
  : Array.isArray(value) ? value.map(clientValue) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, clientValue(entry)])) : value;
function createOwnPaymentCorrection({ db, timestamp, verifyPaymentReceipt }) {
  return async (actor, input) => {
    const projectId = id(input.projectId), itemId = id(input.itemId), paymentId = id(input.paymentId), attemptId = id(input.attemptId);
    if (input.collectionName !== 'areaExpenses') fail('La corrección requiere permisos sobre el área del gasto.');
    const assignPersonalCash = input.action === 'assignOwnPaymentCash';
    const removePersonalCash = input.action === 'removeOwnPaymentCash';
    if ((assignPersonalCash || removePersonalCash) && Object.keys(input).some(key => ![
      'action', 'projectId', 'collectionName', 'itemId', 'paymentId', 'attemptId', 'expected', 'expectedVersion', 'amount', 'date', 'detail', 'receipt',
    ].includes(key))) throw new HttpsError('invalid-argument', 'La corrección sólo admite tu caja asignada en este proyecto.');
    const expectedVersion = typeof input.expectedVersion === 'string' ? input.expectedVersion : '';
    if (expectedVersion && !/^[a-f0-9]{64}$/.test(expectedVersion)) fail('Versión de pago inválida.');
    if (!expectedVersion && (!input.expected || typeof input.expected !== 'object' || Array.isArray(input.expected))) fail('Falta la versión del pago que abriste.');
    const expectedKeys = ['id', 'createdBy', 'createdByEmail', 'amount', 'detail', 'date', 'receiptPath', 'cashMovementId', 'cashAccount', 'paidByEmail', 'method'];
    if (!expectedVersion && (Object.keys(input.expected).length !== expectedKeys.length || Object.entries(input.expected).some(([key, value]) => !expectedKeys.includes(key)
      || (key === 'amount' || key === 'date' ? value !== null && (typeof value !== 'number' || !Number.isFinite(value)) : typeof value !== 'string' || value.length > 2000)))) fail('Versión de pago inválida.');
    if (typeof input.amount !== 'number' || !Number.isFinite(input.amount) || input.amount <= 0 || input.amount > 1e10
      || Math.abs(input.amount * 100 - cents(input.amount)) > 0.0001) fail('Importe inválido.');
    const date = new Date(`${input.date}T12:00:00Z`);
    if (typeof input.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input.date) || !Number.isFinite(date.getTime())
      || date.toISOString().slice(0, 10) !== input.date) fail('Fecha inválida.');
    if (typeof input.detail !== 'string' || input.detail.length > 2000) fail('Detalle inválido.');
    const root = db.doc(`projects/${projectId}`), expenseRef = root.collection('areaExpenses').doc(itemId);
    const auditRef = root.collection('activityLog').doc(`own-payment-${attemptId}`);
    const ledgerRef = root.collection('cashMovements');
    const assignedMovementRef = assignPersonalCash ? ledgerRef.doc(`payment-${paymentId.length <= 152 ? paymentId : hash(paymentId)}`) : null;
    const fingerprint = hash({ actor, projectId, itemId, paymentId, expected: expectedVersion || input.expected, amount: input.amount, date: input.date, detail: input.detail,
      ...(assignPersonalCash ? { assignPersonalCash } : {}),
      ...(removePersonalCash ? { removePersonalCash } : {}),
      receipt: input.receipt ? { path: input.receipt.path, url: input.receipt.url } : null });
    return db.runTransaction(async tx => {
      const access = await projectFinanceAccess({ db, transaction: tx, actor, projectId });
      const [expenseSnap, priorAudit] = await Promise.all([tx.get(expenseRef), tx.get(auditRef)]);
      const expense = expenseSnap.data(), collaborator = access.collaborator;
      if (!canEditAreaExpense(access, expense) || isInternalBudgetEstimate(expense)
        || !list(access.project.activeAreas).includes(expense.area))
        throw new HttpsError('permission-denied', 'No podés corregir pagos de esta área.');
      const history = list(expense.paymentHistory), index = history.findIndex(payment => payment.id === paymentId), payment = history[index];
      if (!payment || history.some((row, position) => row.id === paymentId && position !== index)
        || payment.sharedRecordId || payment.cashDeliveryId || payment.createdBy !== actor.uid
        || payment.createdByEmail && email(payment.createdByEmail) !== actor.email)
        throw new HttpsError('permission-denied', 'Sólo podés corregir pagos que cargaste vos.');
      if (payment.cashAccount === 'general' && !canAccessGeneralCash(actor.email)) throw new HttpsError('permission-denied', 'Caja General sólo está habilitada para sus responsables.');
      const clientHistory = payments => clientValue(access.admin ? payments : scopedFiles(projectId, 'areaExpenses', { id: itemId, paymentHistory: payments }).paymentHistory);
      if (priorAudit.exists) {
        if (priorAudit.data().fingerprint !== fingerprint) fail('El intento ya corresponde a otra corrección.');
        const result = { paymentHistory: clientHistory(history), paid: expense.paid, repeated: true,
          ...(removePersonalCash && payment.cashMovementId !== priorAudit.data().oldCashMovementId
            ? { removedCashMovementId: priorAudit.data().oldCashMovementId } : {}) };
        if (assignedMovementRef && payment.cashMovementId === assignedMovementRef.id) {
          const cash = (await tx.get(assignedMovementRef)).data();
          if (cash?.type === 'pago' && cash.cashAccount === 'personal' && cash.fromUserEmail === actor.email
            && cash.collectionName === 'areaExpenses' && cash.itemId === itemId && cash.paymentId === paymentId)
            result.cashMovement = clientValue({ ...cash, id: assignedMovementRef.id });
        }
        return result;
      }
      if (hash(paymentCorrectionSnapshot(payment)) !== (expectedVersion || hash(input.expected))) fail('El pago cambió. Volvé a abrirlo antes de corregirlo.');
      if (history.some(row => typeof row.amount !== 'number' || !Number.isFinite(row.amount) || row.amount <= 0)) fail('Revisá el historial antes de corregirlo.');
      const totalPaid = history.reduce((sum, row, position) => sum + (position === index ? cents(input.amount) : cents(row.amount)), 0);
      if (!Number.isFinite(Number(expense.total)) || totalPaid > cents(expense.total)) fail('El pago supera el saldo disponible del gasto.');
      const reimbursed = list(payment.reimbursements).reduce((sum, row) => sum + cents(row.amount), 0);
      if (cents(input.amount) < Math.max(reimbursed, cents(payment.reimbursedAmount || 0))) fail('El pago no puede quedar por debajo de sus reintegros.');
      if ((assignPersonalCash || removePersonalCash) && (payment.method === 'tercero' || payment.thirdPartyPayerId || payment.thirdPartyPayerName
        || payment.paidByEmail && email(payment.paidByEmail) !== actor.email
        || list(payment.reimbursements).length || Number(payment.reimbursedAmount) > 0))
        fail(assignPersonalCash ? 'Sólo podés asignar tu caja a un pago propio registrado sin caja ni terceros.'
          : 'Sólo podés quitar la caja de un pago propio sin terceros ni reintegros.');
      if (assignPersonalCash && (payment.cashMovementId || payment.cashAccount || payment.method && payment.method !== 'otro'))
        fail('Sólo podés asignar tu caja a un pago propio registrado sin caja ni terceros.');
      const movementRef = payment.cashMovementId ? ledgerRef.doc(id(payment.cashMovementId)) : null;
      if (Boolean(movementRef) !== (payment.method === 'caja_efectivo')) fail('El vínculo con la caja cambió.');
      const movement = movementRef ? (await tx.get(movementRef)).data() : null;
      if (movementRef && (!movement || movement.type !== 'pago' || movement.sharedRecordId || movement.subdelivery
        || movement.collectionName !== 'areaExpenses' || movement.itemId !== itemId || movement.paymentId !== paymentId
        || (movement.cashAccount || 'personal') !== (payment.cashAccount || 'personal')
        || payment.paidByEmail && email(movement.fromUserEmail) !== email(payment.paidByEmail)
        || movement.status && movement.status !== 'confirmed'
        || cents(movement.amount) !== cents(payment.amount))) fail('El vínculo con la caja cambió.');
      if (movement?.cashAccount === 'general' && !canAccessGeneralCash(actor.email)) throw new HttpsError('permission-denied', 'Caja General sólo está habilitada para sus responsables.');
      const editsPersonalCash = movement && movement.cashAccount !== 'general';
      if (editsPersonalCash && email(movement.fromUserEmail) !== actor.email) throw new HttpsError('permission-denied', 'No podés modificar la caja de otra persona.');
      if (removePersonalCash && !editsPersonalCash) fail('Sólo podés quitar tu caja personal de este pago.');
      if (assignPersonalCash || editsPersonalCash) {
        const ledger = await tx.get(ledgerRef.limit(2001));
        if (ledger.size > 2000) fail('La caja requiere revisión por su volumen de movimientos.');
        const movements = ledger.docs.map(row => ({ ...row.data(), id: row.id }));
        if (assignedMovementRef && movements.some(row => row.id === assignedMovementRef.id || row.type === 'pago'
          && row.collectionName === 'areaExpenses' && row.itemId === itemId && row.paymentId === paymentId))
          fail('Ya hay un movimiento de caja para este pago. Pedile a Administración que revise el vínculo.');
        if (removePersonalCash && movements.some(row => row.id !== movementRef.id && ['pago', 'reintegro'].includes(row.type)
          && (!row.collectionName || row.collectionName === 'areaExpenses') && row.itemId === itemId
          && (!row.paymentId || row.paymentId === paymentId)))
          fail('Hay otros movimientos vinculados a este pago. Pedile a Administración que los revise.');
        const previousDebit = editsPersonalCash ? cents(payment.amount) : 0;
        if (!removePersonalCash && cents(input.amount) > previousDebit + availablePersonalCents(movements, actor.email)) fail('El monto supera el saldo disponible de tu caja.');
      }
      const nextType = totalPaid >= cents(expense.total) ? 'total' : 'partial';
      const paymentDate = new Date(paymentCorrectionSnapshot(payment).date ?? NaN);
      if (movement && (removePersonalCash || cents(input.amount) !== cents(payment.amount) || nextType !== payment.type
        || input.detail !== (payment.detail || '') || !Number.isFinite(paymentDate.getTime()) || input.date !== paymentDate.toISOString().slice(0, 10)))
        await assertCashReceiptCanChange(db, tx, { projectId, collectionName: 'areaExpenses', itemId, paymentId });
      let receipt = payment.receipt || null;
      if (input.receipt && input.receipt.path !== receipt?.path) {
        if (!verifyPaymentReceipt) fail('No está disponible la verificación del comprobante.');
        receipt = { ...(await verifyPaymentReceipt({ projectId, collectionName: 'areaExpenses', itemId, paymentId }, input.receipt)), uploadedAt: new Date(), uploadedBy: actor.email };
      }
      const nextPayment = { ...payment, amount: cents(input.amount) / 100, date: input.date, detail: input.detail,
        type: nextType, receipt };
      let cashMovement;
      if (assignedMovementRef) {
        const name = String(access.user?.displayName || actor.email).slice(0, 200), now = new Date();
        Object.assign(nextPayment, { method: 'caja_efectivo', cashAccount: 'personal', cashMovementId: assignedMovementRef.id,
          cashBoxLabel: `Caja asignada a ${name}`, paidByEmail: actor.email, paidByName: name });
        cashMovement = { type: 'pago', cashAccount: 'personal', amount: nextPayment.amount, date: nextPayment.date,
          fromUserEmail: actor.email, fromUserName: name, collectionName: 'areaExpenses', itemId, paymentId,
          area: expense.area || '', subcategory: expense.subcategory || '', description: expense.description || '', notes: input.detail,
          createdBy: actor.uid, createdByEmail: actor.email, createdByName: name, createdAt: now, updatedAt: now };
        tx.create(assignedMovementRef, cashMovement);
      } else if (removePersonalCash) {
        for (const key of ['cashMovementId', 'cashAccount', 'cashBoxLabel', 'paidByEmail', 'paidByName']) delete nextPayment[key];
        nextPayment.method = 'otro';
      }
      const nextHistory = history.map((row, position) => position === index ? nextPayment : row);
      // Use the existing server-owned cash revision to serialize concurrent
      // corrections across different expenses and subdeliveries in this project.
      if (assignPersonalCash || editsPersonalCash) tx.update(root, { cashSubdeliveryRevision: Number(access.project.cashSubdeliveryRevision || 0) + 1 });
      tx.update(expenseRef, { paymentHistory: nextHistory, paid: totalPaid >= cents(expense.total), paymentLocked: true, lastFinancialAuditId: auditRef.id, updatedAt: timestamp() });
      if (removePersonalCash) tx.delete(movementRef);
      else if (movementRef) tx.update(movementRef, { amount: nextPayment.amount, date: input.date, notes: input.detail, updatedAt: timestamp() });
      tx.create(auditRef, { action: 'payment_corrected', collectionName: 'areaExpenses', itemId, paymentId, paymentIndex: index,
        cashMovementId: nextPayment.cashMovementId || '', oldCashMovementId: payment.cashMovementId || '',
        ...(removePersonalCash ? { previousCashMovement: movement } : {}),
        oldAmount: payment.amount, amount: nextPayment.amount, before: payment, after: nextPayment,
        fingerprint, deletedBy: actor.uid, deletedByEmail: actor.email, deletedByName: String(access.user?.displayName || actor.email), deletedByRole: collaborator?.role || access.user.role, createdAt: timestamp() });
      return { paymentHistory: clientHistory(nextHistory), paid: totalPaid >= cents(expense.total), repeated: false,
        ...(cashMovement ? { cashMovement: clientValue({ ...cashMovement, id: assignedMovementRef.id }) } : {}),
        ...(removePersonalCash ? { removedCashMovementId: movementRef.id } : {}) };
    });
  };
}
module.exports = { createOwnPaymentCorrection, paymentCorrectionSnapshot };
