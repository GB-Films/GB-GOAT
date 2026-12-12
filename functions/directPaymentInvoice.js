const { createHash } = require('node:crypto');
const { HttpsError } = require('firebase-functions/v2/https');
const { boundObject } = require('./expenseInvoiceCheck');
const { GRAN_BERTA_CUIT, MAX_PDF_BYTES, hashFiscalInvoice, readExpenseInvoicePdf } = require('./expenseInvoicePdf');
const { allocationKey } = require('./providerFinanceAllocations');

const list = value => Array.isArray(value) ? value : [];
const fail = message => { throw new HttpsError('failed-precondition', message); };

async function readDirectPaymentInvoice({ db, tx, expense, allocation, authorization, invoiceStorage, priorPaidCents }) {
  if (expense.paid === true) fail('La fila ya figura pagada. Revisá su historial antes de registrar otra transferencia.');
  const originals = [expense.invoice, ...list(expense.invoices)].filter(file => file?.path || file?.url);
  const byPath = new Map();
  for (const original of originals) {
    if (typeof original.path !== 'string' || !original.path) fail('No se pudo identificar el original de la factura adjunta.');
    const prior = byPath.get(original.path);
    if (prior?.portalUploadId && original.portalUploadId && prior.portalUploadId !== original.portalUploadId)
      fail('La factura adjunta tiene referencias contradictorias.');
    if (!prior?.portalUploadId) byPath.set(original.path, original);
  }
  if (list(expense.sharedInvoices).length || byPath.size !== 1)
    fail('El pago requiere una factura del emisor autorizado que se pueda identificar en esta fila.');

  const file = byPath.values().next().value;
  const workKey = allocationKey(allocation);
  let manifest;
  if (file.portalUploadId) {
    if (!/^[\w-]{1,160}$/.test(file.portalUploadId)) fail('La referencia de la factura adjunta no es válida.');
    manifest = (await tx.get(db.doc('providerPortalInvoiceUploads/' + file.portalUploadId))).data();
    if (manifest?.providerId !== expense.providerId || manifest?.workKey !== workKey || manifest?.path !== file.path)
      fail('La factura adjunta no corresponde a este trabajo.');
  } else if (!file.path.startsWith('projects/' + allocation.projectId + '/areas/')) {
    fail('La factura adjunta no corresponde a este proyecto.');
  }

  const scope = { ...allocation, workKey };
  const info = await invoiceStorage?.inspectFile(file.path);
  if (!boundObject(file, info, scope, manifest) || info.contentType !== 'application/pdf'
    || !info.generation || !(Number(info.size) > 0 && Number(info.size) <= MAX_PDF_BYTES))
    fail('No se pudo verificar que el PDF adjunto corresponda a este trabajo.');
  const bytes = await invoiceStorage.downloadFile(file.path, info.generation);
  const parsed = bytes && await readExpenseInvoicePdf(bytes);
  if (!parsed || parsed.issue || parsed.issuerCuit !== authorization.party.cuit || parsed.recipientCuit !== GRAN_BERTA_CUIT)
    fail('No se pudo verificar que la factura adjunta sea del emisor autorizado y esté emitida a Gran Berta.');
  if (priorPaidCents + allocation.amountCents > parsed.netCents)
    fail('El pago supera el saldo del importe neto de la factura adjunta.');

  const fiscalKey = hashFiscalInvoice(parsed);
  const sourceRef = db.doc('expenseInvoicePdfApplications/' + fiscalKey);
  const [fiscal, source] = await Promise.all([
    tx.get(db.doc('providerFiscalKeys/' + fiscalKey)), tx.get(sourceRef),
  ]);
  const linked = source.data();
  if (fiscal.exists || linked && linked.workKey !== workKey)
    fail('La factura adjunta ya está registrada en otra aplicación financiera.');
  if (linked?.usedForPayment && (linked.path !== file.path || linked.generation !== String(info.generation)))
    fail('Cambió el original de la factura que respalda los pagos de esta fila.');
  return {
    sourceRef,
    evidence: { ...parsed, fiscalKey, id: file.id || file.portalUploadId || fiscalKey,
      path: file.path, generation: String(info.generation), sha256: createHash('sha256').update(bytes).digest('hex') },
  };
}

module.exports = { readDirectPaymentInvoice };
