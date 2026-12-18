const { createHash } = require('node:crypto');
const { HttpsError } = require('firebase-functions/v2/https');
const { projectFinanceAccess } = require('./projectFinanceAccess');

const approvalPath = 'historicalPaymentReconciliationConfig/approved';
const safeId = value => typeof value === 'string' && /^[\w-]{1,160}$/.test(value);
const list = value => Array.isArray(value) ? value : [];
const fail = message => { throw new HttpsError('failed-precondition', message); };

function fitsScope(approval, input) {
  return approval?.enabled === true && approval.projectId === input.projectId
    && approval.itemId === input.itemId && input.collectionName === 'areaExpenses'
    && safeId(approval.projectId) && safeId(approval.itemId);
}

function validateApproval(approval) {
  const { receipts, totalCents, date, operation, providerId, beneficiary } = approval;
  if (!safeId(operation) || !safeId(providerId) || typeof beneficiary !== 'string' || !beneficiary.trim()
    || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))
    || !Number.isSafeInteger(totalCents) || totalCents <= 0
    || !Array.isArray(receipts) || receipts.length !== 2
    || !receipts.every(entry => safeId(entry?.id) && safeId(entry.reference) && /^(\d{1,25})$/.test(entry.generation)
      && /^[a-f0-9]{64}$/.test(entry.sha256) && typeof entry.origin === 'string' && entry.origin.trim()
      && Number.isSafeInteger(entry.amountCents) && entry.amountCents > 0)
    || new Set(receipts.map(entry => entry.id)).size !== 2 || new Set(receipts.map(entry => entry.sha256)).size !== 2
    || new Set(receipts.map(entry => entry.reference)).size !== 2
    || receipts.reduce((sum, entry) => sum + entry.amountCents, 0) !== totalCents)
    fail('La conciliación necesita una aprobación administrativa válida.');
}

async function historicalPaymentReconciliation({ db, actor, input, timestamp, invoiceStorage }) {
  const approvalRef = db.doc(approvalPath);
  const approvalSnap = await approvalRef.get();
  const approval = approvalSnap.data();
  const preview = input.action === 'previewHistoricalPaymentReconciliation';
  if (!fitsScope(approval, input)) {
    if (preview) return { available: false };
    fail('La rendición no tiene una conciliación histórica habilitada.');
  }
  validateApproval(approval);
  const { projectId, itemId, providerId, operation, totalCents, receipts, date, beneficiary } = approval;
  const access = await projectFinanceAccess({ db, actor, projectId });
  if (!access.globalAdmin) throw new HttpsError('permission-denied', 'La conciliación requiere Administración global.');
  const expense = db.doc('projects/' + projectId + '/areaExpenses/' + itemId);
  const audit = db.doc('projects/' + projectId + '/activityLog/' + operation);

  const isOpen = row => row?.providerId === providerId && row.thirdPartyPayoutRequired === true
    && row.paid !== true && Math.round(Number(row.total) * 100) === totalCents && !list(row.paymentHistory).length
    && !list(row.sharedPaymentIds).length && !list(row.sharedPaymentRecords).length;
  const applied = (row, auditRow) => {
    if (!auditRow.exists) return false;
    if (auditRow.data().action !== 'historical_payment_reconciled' || auditRow.data().itemId !== itemId
      || !receipts.every(entry => list(row?.paymentHistory).some(payment => payment.id === entry.id
        && payment.amount === entry.amountCents / 100 && payment.historicalReconciliationId === operation)))
      fail('La conciliación anterior requiere revisión de Administración.');
    return true;
  };

  const [expenseSnap, auditSnap] = await Promise.all([expense.get(), audit.get()]);
  const row = expenseSnap.data();
  if (preview) return { available: isOpen(row) && !auditSnap.exists, amountCents: totalCents, date };
  if (input.confirmed !== true) fail('Confirmá la conciliación de la rendición histórica indicada.');
  if (applied(row, auditSnap)) return { status: 'already_reconciled', amountCents: totalCents };
  if (!isOpen(row)) fail('La rendición cambió o tiene pagos registrados. Revisá su historial.');
  const docs = receipts.map(entry => {
    const matches = list(row.otherReceipts).filter(file => file?.id === entry.id);
    const path = expense.path + '/comprobantes/' + entry.id + '.pdf';
    if (matches.length !== 1 || (matches[0].path || matches[0].storagePath) !== path)
      fail('Falta el comprobante original de una de las operaciones.');
    return { ...entry, path };
  });
  for (const doc of docs) {
    const info = await invoiceStorage.inspectFile(doc.path);
    if (String(info?.generation) !== doc.generation || info?.metadata?.projectId !== projectId
      || info.metadata.collectionName !== 'areaExpenses' || info.metadata.itemId !== itemId || info.contentType !== 'application/pdf'
      || !(Number(info.size) > 0 && Number(info.size) <= 10 * 1024 * 1024)) fail('No se pudo verificar el comprobante histórico.');
    const bytes = await invoiceStorage.downloadFile(doc.path, doc.generation);
    if (!bytes || createHash('sha256').update(bytes).digest('hex') !== doc.sha256) fail('Cambió un comprobante histórico.');
  }

  return db.runTransaction(async tx => {
    const currentAccess = await projectFinanceAccess({ db, actor, projectId, transaction: tx });
    if (!currentAccess.globalAdmin) throw new HttpsError('permission-denied', 'La conciliación requiere Administración global.');
    const [latest, auditNow, currentApproval] = await Promise.all([tx.get(expense), tx.get(audit), tx.get(approvalRef)]);
    if (!currentApproval.updateTime?.isEqual(approvalSnap.updateTime)) fail('Cambió la autorización administrativa. Volvé a consultar la rendición.');
    const current = latest.data();
    if (applied(current, auditNow)) return { status: 'already_reconciled', amountCents: totalCents };
    if (!isOpen(current) || !latest.updateTime.isEqual(expenseSnap.updateTime))
      fail('La rendición cambió o tiene pagos registrados. Revisá su historial.');
    const keys = docs.map(entry => db.doc('providerPaymentKeys/receipt-' + entry.sha256));
    if ((await tx.getAll(...keys)).some(snapshot => snapshot.exists)) fail('Un comprobante ya se usó en otro pago.');
    const now = timestamp();
    tx.update(expense, {
      paymentHistory: docs.map(doc => ({
        id: doc.id, date, amount: doc.amountCents / 100, method: 'otro', type: 'partial',
        historicalReconciliationId: operation, historicalReceiptId: doc.id,
        detail: 'Pago histórico a ' + beneficiary + ' · ' + doc.origin + ' · Ref. ' + doc.reference,
        createdBy: actor.uid, createdByEmail: actor.email, createdByRole: 'admin',
      })),
      paid: true, paymentLocked: true, updatedAt: now,
      paymentAuthorIds: [...new Set([...list(current.paymentAuthorIds), actor.uid])],
    });
    for (const ref of keys) tx.create(ref, { historicalReconciliationId: operation, projectId, itemId, createdAt: now });
    tx.create(audit, { action: 'historical_payment_reconciled', collectionName: 'areaExpenses', itemId, providerId,
      actor, date, amountCents: totalCents, beneficiary, evidence: docs, source: approval.source || 'Conciliación documentada',
      createdAt: now });
    return { status: 'reconciled', amountCents: totalCents };
  });
}
module.exports = { historicalPaymentReconciliation };
