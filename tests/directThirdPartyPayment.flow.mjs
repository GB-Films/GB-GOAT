import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../functions/package.json', import.meta.url));
const { PDFDocument, StandardFonts } = require('pdf-lib');
const { GRAN_BERTA_CUIT } = require('./expenseInvoicePdf');

export async function testDirectThirdPartyPayment({ db, admin, request, createProviderFinanceHandler }) {
  const projectId = 'direct-third-party', collectionName = 'areaExpenses', itemId = 'work';
  const providerId = 'direct-third-party-person', authorityId = 'direct-third-party-authority';
  const owner = { name: 'Tercero de prueba', cuit: '20123456786', holderCuit: '20123456786', cbu: '0000000000000000000000' };
  const path = 'projects/' + projectId + '/areas/Post/facturas/original.pdf';
  const expenseRef = db.doc('projects/' + projectId + '/' + collectionName + '/' + itemId);
  const authorityRef = db.doc('providerPortalDeclarations/' + authorityId);
  const attached = { id: 'old-id', path };
  const original = { providerId, area: 'Post', total: 880000, thirdPartyPayoutRequired: true, paymentHistory: [],
    invoice: attached, invoices: [{ ...attached, id: 'other-reference-same-object' }], sharedReceipts: [{ id: 'original-bank-document' }] };
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const lines = ['ORIGINAL', 'C COD. 011 FACTURA', 'Punto de Venta: 00003 Comp. Nro: 00000042', 'CUIT: 20-12345678-6',
    'Periodo Facturado Desde: 01/12/2026', 'CUIT: ' + GRAN_BERTA_CUIT + ' Apellido y Nombre / Razon Social: GRAN BERTA SRL',
    'Importe Otros Tributos: $ 0,00', 'Importe Total: $ 880.000,00', 'CAE N°: 12345678901234'];
  for (const copy of ['ORIGINAL', 'DUPLICADO', 'TRIPLICADO']) {
    const page = document.addPage([600, 800]);
    [copy, ...lines.slice(1)].forEach((line, index) => {
      let x = 35;
      const glyphs = [];
      for (const glyph of line) {
        if (glyph !== ' ') glyphs.push({ glyph, x });
        x += font.widthOfTextAtSize(glyph, 11) + 0.35;
      }
      // Separate PDF text objects and reverse their drawing order.
      for (const { glyph, x } of glyphs.reverse()) page.drawText(glyph, { x, y: 750 - 20 * index, font, size: 11 });
    });
  }
  const bytes = Buffer.from(await document.save());
  const declaration = { providerId, contentHash: 'proof-content', kind: 'third_party', status: 'active',
    proof: { complete: true, signedPdfSha256: 'proof-pdf', signedAt: '2026-10-26T11:00:00Z' }, effectiveRoles: ['invoice', 'payment'],
    content: { termsVersion: 'third-party-v5', validity: 'until_revoked', party: owner, workKeys: [projectId + '/' + collectionName + '/' + itemId] } };
  await Promise.all([
    db.doc('projects/' + projectId).set({ name: 'Pago a tercero', activeAreas: ['Post'], collaboratorEmails: ['editor@example.test'] }),
    db.doc('projects/' + projectId + '/collaborators/editor@example.test').set({ role: 'jefe_produccion', allowedCategories: ['Post'], allowedTabs: ['areas'] }),
    db.doc('providers/' + providerId).set({ type: 'persona' }),
    expenseRef.set(original),
    authorityRef.set(declaration),
  ]);
  let storageRow = itemId;
  const call = createProviderFinanceHandler({
    db, timestamp: () => admin.firestore.FieldValue.serverTimestamp(),
    verifyFile: async (_provider, _record, file, options) => {
      assert.equal(options.hash, true);
      return { ...file, fileName: 'transferencia.pdf', contentType: 'application/pdf', sha256: 'f'.repeat(64) };
    },
    readFile: async file => file.path === 'proof-of-transfer' ? 'Y29tcHJvYmFudGU=' : '',
    invoiceStorage: {
      inspectFile: async requested => {
        assert.equal(requested, path);
        return { size: bytes.length, contentType: 'application/pdf', generation: '12',
          metadata: { projectId, collectionName, itemId: storageRow, areaFolder: 'Post' } };
      },
      downloadFile: async (requested, generation) => {
        assert.equal(requested, path);
        assert.equal(generation, '12');
        return bytes;
      },
    },
  });
  const payment = { action: 'create', id: 'direct-pay', kind: 'payment', reference: 'bank-reference-test',
    thirdPartyAuthorizationId: authorityId, providerId, date: '2026-12-12', method: 'transfer',
    payeeName: owner.name, payeeCuit: owner.cuit, account: owner.cbu, total: 880000, net: 880000,
    file: { path: 'proof-of-transfer' }, allocations: [{ projectId, collectionName, itemId, amount: 880000 }] };
  await assert.rejects(call(request({ ...payment, file: null })), /comprobante de la transferencia/);
  await assert.rejects(call(request({ ...payment, account: 'otra cuenta' })), /cuenta y CUIT autorizados/);
  await assert.rejects(call(request({ ...payment, allocations: [{ ...payment.allocations[0], itemId: 'other-work' }] })), /no incluye todos/);
  await authorityRef.update({ status: 'revoked' });
  await assert.rejects(call(request(payment)), /no está vigente/);
  await authorityRef.update({ status: 'active' });
  await expenseRef.update({ invoices: [{ ...attached, path: path.replace('original', 'ambiguous') }] });
  await assert.rejects(call(request(payment)), /identificar en esta fila/);
  await expenseRef.update({ invoices: original.invoices });
  storageRow = 'other-work';
  await assert.rejects(call(request(payment)), /PDF adjunto corresponda/);
  storageRow = itemId;
  await expenseRef.update({ paid: true });
  await assert.rejects(call(request(payment)), /ya figura pagada/);
  await expenseRef.update({ paid: false });
  const [first, retry] = await Promise.all([call(request(payment)), call(request(payment))]);
  assert.deepEqual(first, { id: payment.id, status: 'active' });
  assert.deepEqual(retry, first);
  await assert.rejects(call(request({ ...payment, id: 'another-pay', reference: 'another-reference' })), /comprobante de pago ya está registrado/);

  const expense = (await expenseRef.get()).data();
  assert.equal(expense.total, 880000);
  assert.equal(expense.paid, true);
  assert.equal(expense.paymentHistory.length, 1);
  assert.equal(expense.paymentHistory[0].amount, 880000);
  assert.equal(expense.paymentHistory[0].sharedRecordId, payment.id);
  assert.equal(expense.paymentHistory[0].thirdPartyAuthorizationId, authorityId);
  assert.deepEqual(expense.invoice, original.invoice);
  assert.deepEqual(expense.invoices, original.invoices);
  assert.deepEqual(expense.sharedReceipts, original.sharedReceipts);
  assert.equal(expense.sharedInvoices, undefined);
  const financial = (await db.doc('providerFinancialRecords/' + payment.id).get()).data();
  assert.equal(financial.thirdPartyAuthorization.declarationId, authorityId);
  assert.equal(financial.allocations[0].directInvoice.number, 'C 00003-00000042');
  assert.equal(financial.allocations[0].directInvoice.path, path);
  assert.equal(financial.allocations[0].directInvoice.generation, '12');
  assert.equal((await db.collection('projects/' + projectId + '/cashMovements').get()).size, 0);
  const downloaded = await call({ auth: { uid: 'editor', token: { email: 'editor@example.test', email_verified: true } },
    data: { action: 'download', id: payment.id, projectId, collectionName, itemId } });
  assert.equal(downloaded.base64, 'Y29tcHJvYmFudGU=');
  await call(request({ action: 'cancel', id: payment.id, reason: 'Prueba de anulación' }));
  const reopened = (await expenseRef.get()).data();
  assert.equal(reopened.paid, false);
  assert.deepEqual(reopened.paymentHistory, []);
  assert.deepEqual(reopened.invoice, original.invoice);
  console.log('Authorized transfer: same-row original, ambiguous and stale evidence denied, retry and receipt deduplicated, receipt in Payments, cancellation preserves the invoice.');
}
