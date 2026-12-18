const { createHash } = require('node:crypto');
const { HttpsError } = require('firebase-functions/v2/https');
const { projectFinanceAccess } = require('./projectFinanceAccess');

const projectId = 'ct-G-RA-0001';
const itemId = 'admin-bancor-huter-rendicion-movilidad-20261029';
const providerId = 'QUtaeSZ7bDjf4uFu8c6a';
const date = '2026-11-16';
const operation = 'reconcile-huter-mobility-20261116';
const totalCents = 20623754;
const evidence = [
  { id: 'huter-rendicion-deposito-020346002', reference: '020346002', generation: '1796067664703033', amountCents: 20000000,
    sha256: '4a0db432c1bc27d85b15734da8f0ece31d789fdb45d67770b3a5665e5dc91609', origin: 'Depósito desde Caja GB conciliado en CT' },
  { id: 'huter-rendicion-mp-188955912269', reference: '188955912269', generation: '1796067670720483', amountCents: 623754,
    sha256: '315808f92abd6de5c5c105bd504e4d5e1a5e23b06ba1762918d4f4d758806d9f', origin: 'Mercado Pago personal conciliado en CT' },
];
const list = value => Array.isArray(value) ? value : [];
const fail = message => { throw new HttpsError('failed-precondition', message); };

function selectEvidence(row, receipts) {
  return receipts.map(entry => {
    const matches = list(row.otherReceipts).filter(file => file?.id === entry.id);
    const expected = 'projects/' + projectId + '/areaExpenses/' + itemId + '/comprobantes/' + entry.id + '.pdf';
    if (matches.length !== 1 || (matches[0].path || matches[0].storagePath) !== expected) fail('Falta el comprobante original de una de las operaciones.');
    return { ...entry, path: expected };
  });
}

async function reconcileHuterHistoricalPayment({ db, actor, input, timestamp, invoiceStorage, receipts = evidence }) {
  if (input.projectId !== projectId || input.itemId !== itemId || input.confirmed !== true)
    fail('Confirmá la conciliación de la rendición histórica indicada.');
  const access = await projectFinanceAccess({ db, actor, projectId });
  if (!access.globalAdmin) throw new HttpsError('permission-denied', 'La conciliación requiere Administración global.');
  const expense = db.doc('projects/' + projectId + '/areaExpenses/' + itemId);
  const audit = db.doc('projects/' + projectId + '/activityLog/' + operation);
  const applied = (row, auditRow) => {
    if (!auditRow.exists) return false;
    if (auditRow.data().action !== 'historical_payment_reconciled' || auditRow.data().itemId !== itemId ||
      !receipts.every(entry => list(row.paymentHistory).some(payment =>
        payment.id === entry.id && payment.amount === entry.amountCents / 100 && payment.historicalReconciliationId === operation)))
      fail('La conciliación anterior requiere revisión de Administración.');
    return true;
  };
  const [expenseSnap, auditSnap] = await Promise.all([expense.get(), audit.get()]);
  const row = expenseSnap.data();
  if (!row) fail('No se encontró la rendición.');
  if (applied(row, auditSnap)) return { status: 'already_reconciled', amountCents: totalCents };
  const docs = selectEvidence(row, receipts);
  for (const doc of docs) {
    const metadata = await invoiceStorage.inspectFile(doc.path);
    if (String(metadata?.generation) !== doc.generation || metadata?.metadata?.projectId !== projectId
      || metadata.metadata.collectionName !== 'areaExpenses' || metadata.metadata.itemId !== itemId || metadata.contentType !== 'application/pdf' || !(Number(metadata.size) > 0 && Number(metadata.size) <= 10 * 1024 * 1024))
      fail('No se pudo verificar el comprobante histórico.');
    const bytes = await invoiceStorage.downloadFile(doc.path, metadata.generation);
    if (!bytes || createHash('sha256').update(bytes).digest('hex') !== doc.sha256) fail('Cambió un comprobante histórico.');
  }

  return db.runTransaction(async tx => {
    const currentAccess = await projectFinanceAccess({ db, actor, projectId, transaction: tx });
    if (!currentAccess.globalAdmin) throw new HttpsError('permission-denied', 'La conciliación requiere Administración global.');
    const [latest, auditNow] = await Promise.all([tx.get(expense), tx.get(audit)]);
    const current = latest.data();
    if (!current) fail('No se encontró la rendición.');
    if (applied(current, auditNow)) return { status: 'already_reconciled', amountCents: totalCents };
    if (!latest.updateTime.isEqual(expenseSnap.updateTime) || current.providerId !== providerId || current.thirdPartyPayoutRequired !== true
      || current.paid === true || Math.round(Number(current.total) * 100) !== totalCents || list(current.paymentHistory).length
      || list(current.sharedPaymentIds).length || list(current.sharedPaymentRecords).length)
      fail('La rendición cambió o tiene pagos registrados. Revisá el historial antes de aplicar la conciliación.');
    const keys = receipts.map(entry => db.doc('providerPaymentKeys/receipt-' + entry.sha256));
    if ((await Promise.all(keys.map(ref => tx.get(ref)))).some(snapshot => snapshot.exists)) fail('Un comprobante ya se usó en otro pago.');
    const now = timestamp();
    tx.update(expense, {
      paymentHistory: docs.map(doc => ({
        id: doc.id, date, amount: doc.amountCents / 100, method: 'otro', type: 'partial',
        historicalReconciliationId: operation, historicalReceiptId: doc.id,
        detail: 'Pago histórico a María José Garnero · ' + doc.origin + ' · Ref. ' + doc.reference,
        createdBy: actor.uid, createdByEmail: actor.email, createdByRole: 'admin',
      })),
      paid: true, paymentLocked: true, updatedAt: now,
      paymentAuthorIds: [...new Set([...list(current.paymentAuthorIds), actor.uid])],
    });
    // A permanent evidence reservation is independent of a financial record.
    for (let i = 0; i < keys.length; i++) tx.create(keys[i], { historicalReconciliationId: operation, projectId, itemId, createdAt: now });
    tx.create(audit, { action: 'historical_payment_reconciled', collectionName: 'areaExpenses', itemId, providerId: current.providerId,
      actor, date, amountCents: totalCents, beneficiary: 'María José Garnero', evidence: docs, source: 'Control Total 460, 606 y 63',
      createdAt: now });
    return { status: 'reconciled', amountCents: totalCents };
  });
}
module.exports = { reconcileHuterHistoricalPayment };
