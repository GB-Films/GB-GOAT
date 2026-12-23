import assert from 'node:assert/strict';
import { exerciseFiscalReview } from './arcaFiscalReview.mjs';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { ref, uploadBytes } from 'firebase/storage';

const require = createRequire(new URL('../functions/package.json', import.meta.url));
const admin = require('firebase-admin');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const { createExpenseInvoiceCheck } = require('../functions/expenseInvoiceCheck');
const { scopedFiles } = require('../functions/projectScopedReads');
const { GRAN_BERTA_CUIT, hashFiscalInvoice, readExpenseInvoicePdf } = require('../functions/expenseInvoicePdf');
const projectId = 'demo-goat-invoice-reader';
const env = await initializeTestEnvironment({ projectId,
  firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') },
  storage: { rules: readFileSync(new URL('../storage.rules', import.meta.url), 'utf8') },
});
const app = admin.initializeApp({ projectId });
const db = app.firestore();
const root = db.doc('projects/project-fixture');
const provider = db.doc('providers/provider-fixture');
const editor = env.authenticatedContext('editor', { email: 'editor@example.test', email_verified: true });
const owner = env.authenticatedContext('owner', { email: 'owner@example.test', email_verified: true });
const editorEmail = 'editor@example.test';
const issuer = '20123456786';
const vatCents = 2100;
const base = { area: 'Arte', subcategory: '', providerId: provider.id, providerName: 'Prestador de prueba',
  total: 60, unitPrice: 30, quantity: 2, paid: false, paymentHistory: [], paymentLocked: false, paymentAuthorIds: [] };
const metadataByPath = new Map();
const parseByPath = new Map();
const pdfByPath = new Map();
const check = createExpenseInvoiceCheck({ db, timestamp: () => admin.firestore.FieldValue.serverTimestamp(),
  inspectFile: async path => metadataByPath.get(path), downloadFile: async path => pdfByPath.get(path) || Buffer.from(path),
  readPdf: async bytes => bytes.subarray(0, 5).toString() === '%PDF-' ? readExpenseInvoicePdf(bytes) : parseByPath.get(bytes.toString()), clock: () => new Date('2026-12-10T20:30:00Z'),
});
const folio = count => 'A 00001-' + String(count).padStart(8, '0');
const payload = (count, overrides = {}) => ({ issuerCuit: issuer, recipientCuit: GRAN_BERTA_CUIT, number: folio(count),
  totalCents: 12100, vatCents, netCents: 10000, ...overrides });

async function seed(itemId, parsed, row = {}, options = {}) {
  const { collectionName = 'areaExpenses', external = false, portal = false, projectOwner = false } = options;
  const uploader = projectOwner ? { uid: 'owner', email: 'owner@example.test', access: 'project_owner' }
    : { uid: 'editor', email: editorEmail, access: 'area_editor' };
  const ref = root.collection(collectionName).doc(itemId);
  const workKey = ['project-fixture', collectionName, itemId].join('/');
  await ref.set({ ...base, ...row });
  const before = await ref.get();
  const sha256 = 'a'.repeat(64);
  const path = portal ? 'providerPortalUploads/' + provider.id + '/' + sha256 + '/invoice'
    : 'projects/project-fixture/areas/arte/facturas/' + itemId + '.pdf';
  const file = { ...(!portal ? { id: 'invoice-' + itemId } : {}), path, contentType: 'application/pdf', uploadedBy: external ? 'provider_public_link' : uploader.email,
    ...(portal ? { portalUploadId: 'portal-upload-' + itemId } : {}) };
  const metadata = { areaFolder: 'arte', projectId: 'project-fixture', collectionName, expenseId: itemId,
    ...(external ? { token: 'upload-token' } : { uploaderUid: uploader.uid, uploadedBy: uploader.email, uploadAccessScope: uploader.access, invoiceReaderUpload: 'v1' }) };
  metadataByPath.set(path, { contentType: 'application/pdf', size: '900', generation: '123', metadata });
  parseByPath.set(path, parsed);
  if (portal) await db.doc('providerPortalInvoiceUploads/' + file.portalUploadId).set({ providerId: provider.id, workKey, path, sha256, status: 'active' });
  await ref.update({ invoice: file, invoices: [file] });
  const after = await ref.get();
  const event = { data: { before, after }, params: { projectId: 'project-fixture', collectionName, itemId } };
  const run = () => check(event).then(() => ref.get()).then(snap => snap.data());
  return { ref, run, file, workKey };
}

try {
  await Promise.all([
    root.set({ name: 'Proyecto de prueba', activeAreas: ['Arte'], createdBy: 'owner', collaboratorEmails: [editorEmail] }),
    provider.set({ type: 'persona', cuit: '20-12345678-6' }),
    db.doc('users/editor').set({ role: 'jefe_produccion', email: editorEmail }),
    db.doc('users/owner').set({ role: 'admin', email: 'owner@example.test' }),
    root.collection('collaborators').doc(editorEmail).set({ role: 'jefe_produccion', allowedTabs: ['areas'], allowedCategories: ['Arte'], canEditBudgetAreas: true }),
  ]);
  const originalInvoice = payload(1, { netCents: 20000000, vatCents: 4200000, totalCents: 24200000 });
  const emptyCost = { total: 0, unitPrice: 0 };
  const original = await seed('original', originalInvoice, emptyCost);
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([600, 800]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  [
    'A COD. 001 FACTURA', 'Punto de Venta: 00001 Comp. Nro: 00000001', 'CUIT EMISOR: ' + issuer,
    'CUIT RECEPTOR: ' + GRAN_BERTA_CUIT, 'Importe Neto Gravado: $ 200000,00',
    'IVA 21%: $ 42000,00', 'Importe Total: $ 242000,00', 'CAE: 98765432101234', 'Fecha de Emision: 16/12/2026',
  ].forEach((text, index) => page.drawText(text, { x: 30, y: 770 - 24 * index, font, size: 12 }));
  pdfByPath.set(original.file.path, Buffer.from(await pdf.save()));
  await Promise.all([original.run(), original.run()]);
  const result = (await original.ref.get()).data();
  assert.equal(result.total, 200000);
  assert.equal(result.unitPrice, 100000);
  assert.equal(result.quantity, 2);
  assert.deepEqual(result.invoicePdfChecks[0].issues, []);
  assert.equal(result.invoicePdfChecks[0].vatCents, 4200000);
  assert.deepEqual(result.paymentHistory, []);
  assert.equal((await root.collection('activityLog').get()).size, 1);
  assert.equal((await db.doc('expenseInvoicePdfApplications/' + hashFiscalInvoice(payload(1))).get()).data().workKey, original.workKey);

  for (const context of [editor, owner]) {
    const clientRef = doc(context.firestore(), original.ref.path);
    await assertFails(updateDoc(clientRef, { invoicePdfChecks: [] }));
  }
  const realStoragePath = 'projects/project-fixture/areas/arte/facturas/storage-auth.pdf';
  const upload = overrides => uploadBytes(ref(editor.storage(), realStoragePath), new Uint8Array([37, 80, 68, 70]), {
    contentType: 'application/pdf', customMetadata: { area: 'Arte', areaFolder: 'arte', projectId: 'project-fixture',
      collectionName: 'areaExpenses', expenseId: 'original', uploadAccessScope: 'area_editor', uploaderUid: 'editor',
      uploadedBy: editorEmail, invoiceReaderUpload: 'v1', ...overrides },
  });
  await assertFails(upload({ uploadedBy: 'owner@example.test' }));
  await assertSucceeds(upload({}));

  const duplicate = await seed('duplicate', originalInvoice);
  assert.deepEqual((await duplicate.run()).invoicePdfChecks[0].issues, ['duplicate']);
  const paid = await seed('paid', payload(2), { paid: true, paymentHistory: [{ id: 'payment', amount: 60 }] });
  assert.equal((await paid.run()).total, 60);
  assert.deepEqual((await paid.run()).invoicePdfChecks[0].issues, ['payment_exists']);
  const entered = await seed('entered-cost', payload(15));
  const enteredExpense = await entered.run();
  assert.equal(enteredExpense.total, 60);
  assert.equal(enteredExpense.unitPrice, 30);
  assert.equal(enteredExpense.invoicePdfChecks[0].netCents, 10000);
  assert.equal(enteredExpense.invoicePdfChecks[0].applied, false);
  assert.deepEqual(enteredExpense.invoicePdfChecks[0].issues, ['amount_mismatch']);
  assert.equal((await root.collection('activityLog').get()).size, 1);

  const equal = await seed('exact-amount', payload(16), { total: 100, unitPrice: 50 });
  const equalExpense = await equal.run();
  assert.equal(equalExpense.total, 100);
  assert.equal(equalExpense.invoicePdfChecks[0].applied, false);
  assert.deepEqual(equalExpense.invoicePdfChecks[0].issues, []);

  const changed = await seed('changed', payload(3), emptyCost);
  await changed.ref.update({ total: 90, unitPrice: 45 });
  assert.deepEqual((await changed.run()).invoicePdfChecks[0].issues, ['expense_changed']);
  assert.equal((await changed.run()).total, 90);
  const multiple = await seed('multiple', payload(4), { sharedInvoices: [{ id: 'existing', amountCents: 6000 }] });
  assert.deepEqual((await multiple.run()).invoicePdfChecks[0].issues, ['multiple_invoices']);
  const bulk = await seed('bulk-first-file', payload(14));
  metadataByPath.get(bulk.file.path).metadata.invoiceReaderReviewOnly = 'true';
  assert.deepEqual((await bulk.run()).invoicePdfChecks[0].issues, ['batch_review']);
  assert.equal((await bulk.run()).total, 60);
  const mismatch = await seed('recipient', payload(5, { recipientCuit: issuer }));
  assert.deepEqual((await mismatch.run()).invoicePdfChecks[0].issues, ['recipient_mismatch']);
  const portal = await seed('portal', payload(6), emptyCost, { portal: true });
  const portalExpense = await portal.run();
  assert.deepEqual(portalExpense.invoicePdfChecks[0].issues, ['confirm_external']);
  const portalProjection = scopedFiles('project-fixture', 'areaExpenses', { ...portalExpense, id: portal.ref.id });
  assert.equal(portalProjection.invoices[0].pdfCheckId, portalProjection.invoicePdfChecks[0].id);
  assert.equal(portalProjection.invoices[0].path, undefined);
  const link = await seed('public', payload(7), emptyCost, { external: true });
  assert.deepEqual((await link.run()).invoicePdfChecks[0].issues, ['confirm_external']);
  const inactive = await seed('out-of-scope', payload(8), { ...emptyCost, area: 'Privada' });
  assert.deepEqual((await inactive.run()).invoicePdfChecks[0].issues, ['confirm_external']);
  const unlinked = await seed('unlinked', payload(9), { providerId: '' });
  assert.deepEqual((await unlinked.run()).invoicePdfChecks[0].issues, ['no_provider']);
  const scan = await seed('scan', { issue: 'no_text' });
  assert.deepEqual((await scan.run()).invoicePdfChecks[0].issues, ['no_text']);
  const replaced = await seed('removed', payload(10));
  await replaced.ref.update({ invoice: null, invoices: [] });
  assert.equal((await replaced.run()).invoicePdfChecks, undefined);

  const thirdCuit = '27274553400';
  const third = await seed('third-party', payload(11, { issuerCuit: thirdCuit }), { ...emptyCost, thirdPartyPayoutRequired: true });
  const unauthorized = await seed('unauthorized-party', payload(12, { issuerCuit: thirdCuit }));
  await db.doc('providerPortalDeclarations/third-party').set({ kind: 'third_party', providerId: provider.id, status: 'active',
    effectiveRoles: ['invoice', 'payment'], proof: { complete: true, signedPdfSha256: 'proof-sha', signedAt: '2026-12-09T12:00:00Z' },
    content: { termsVersion: 'third-party-v5', validity: 'until_revoked', workKeys: [third.workKey], party: { cuit: thirdCuit, holderCuit: thirdCuit } } });
  assert.equal((await third.run()).invoicePdfChecks[0].issuer, 'third_party');
  assert.equal((await third.run()).total, 100);
  assert.deepEqual((await unauthorized.run()).invoicePdfChecks[0].issues, ['issuer_mismatch']);

  const budget = await seed('zero-budget', payload(17), { ...emptyCost, area: 'Honorarios' },
    { collectionName: 'budgetItems', projectOwner: true });
  const budgetExpense = await budget.run();
  assert.equal(budgetExpense.total, 100);
  assert.equal(budgetExpense.invoicePdfChecks[0].applied, true);

  const historical = await seed('existing-before-reader', payload(19, {
    totalCents: 50400009, vatCents: 8747109, netCents: 41652900,
  }), { total: 504000, unitPrice: 504000, quantity: 1 });
  const oldSnapshot = await historical.ref.get();
  const params = { projectId: 'project-fixture', collectionName: 'areaExpenses', itemId: historical.ref.id };
  const { createProviderFinanceHandler } = require('../functions/providerFinance');
  const finance = createProviderFinanceHandler({ db, reviewExpenseInvoices: check,
    timestamp: () => admin.firestore.FieldValue.serverTimestamp() });
  const data = { ...params, action: 'reviewExistingExpenseInvoices' };
  const auth = (uid, email, email_verified = true) => ({ uid, token: { email, email_verified } });
  await assert.rejects(finance({ auth: auth('editor', editorEmail), data }), { code: 'permission-denied' });
  await assert.rejects(finance({ auth: auth('reader-admin', 'info@granbertafilms.com', false), data }), { code: 'permission-denied' });
  assert.equal((await historical.ref.get()).updateTime.isEqual(oldSnapshot.updateTime), true);
  const runReview = () => finance({ auth: auth('reader-admin', 'info@granbertafilms.com'), data });
  assert.deepEqual(await runReview(), { reviewed: true });
  const reviewed = (await historical.ref.get()).data();
  assert.equal(reviewed.total, 504000);
  assert.equal(reviewed.invoicePdfChecks[0].netCents, 41652900);
  assert.deepEqual(reviewed.invoicePdfChecks[0].issues, ['amount_mismatch']);
  const oldFormat = await seed('old-unrecognized', payload(20), emptyCost);
  await oldFormat.ref.update({ invoicePdfChecks: [{ id: oldFormat.file.id, providerId: provider.id, attempt: '0',
    issues: ['unrecognized'], applied: false }] });
  const stale = await oldFormat.ref.get();
  await oldFormat.ref.update({ description: 'Edición ordinaria' });
  await check({ params: { ...params, itemId: oldFormat.ref.id }, data: { before: stale, after: await oldFormat.ref.get() } });
  const rechecked = (await oldFormat.ref.get()).data();
  assert.equal(rechecked.total, 0);
  assert.equal(rechecked.invoicePdfChecks[0].applied, false);
  assert.deepEqual(rechecked.invoicePdfChecks[0].issues, ['amount_mismatch']);
  assert.equal((await db.doc('expenseInvoicePdfApplications/' + hashFiscalInvoice(payload(20))).get()).exists, false);

  const { createDeclarationInvoiceReview } = require('../functions/declarationInvoiceReview');
  const reviewDeclaration = createDeclarationInvoiceReview(db, check);
  const decl = db.doc('providerPortalDeclarations/late');
  const late = await seed('late', payload(30, { issuerCuit: thirdCuit }), { total: 100, paid: true, paymentHistory: [{ amount: 100 }] });
  const previousBudget = await seed('previous-budget', payload(31, { issuerCuit: thirdCuit }), emptyCost, { collectionName: 'budgetItems' });
  await late.run();
  await previousBudget.run();
  const beforeLate = (await late.ref.get()).data();
  assert.deepEqual(beforeLate.invoicePdfChecks[0].issues, ['issuer_mismatch']);
  const template = (await db.doc('providerPortalDeclarations/third-party').get()).data();
  const content = { ...template.content, workKeys: [late.workKey, previousBudget.workKey, late.workKey, 'bad/path', 'project-fixture/areaExpenses/missing'] };
  async function transition(ref, value) {
    const before = await ref.get();
    await ref.set(value);
    return { data: { before, after: await ref.get() } };
  }
  const signed = { ...template, content };
  await reviewDeclaration(await transition(decl, { ...signed, status: 'pending' }));
  await reviewDeclaration(await transition(decl, { ...signed, effectiveRoles: ['payment'] }));
  assert.equal((await late.ref.get()).data().invoicePdfChecks[0].issuer, null);
  const activated = await transition(decl, signed);
  await Promise.all([reviewDeclaration(activated), reviewDeclaration(activated)]);
  const validated = await late.ref.get();
  const { invoicePdfChecks, ...unchanged } = validated.data();
  assert.deepEqual(invoicePdfChecks[0].issues, []);
  assert.equal(invoicePdfChecks[0].issuer, 'third_party');
  assert.deepEqual({ ...unchanged, invoicePdfChecks: beforeLate.invoicePdfChecks }, beforeLate);
  assert.equal((await previousBudget.ref.get()).data().total, 0);
  assert.deepEqual((await previousBudget.ref.get()).data().invoicePdfChecks[0].issues, ['amount_mismatch']);
  await reviewDeclaration(activated);
  assert(validated.updateTime.isEqual((await late.ref.get()).updateTime));
  await reviewDeclaration(await transition(decl, { ...signed, content: { ...content, workKeys: [late.workKey] } }));
  assert.deepEqual((await previousBudget.ref.get()).data().invoicePdfChecks[0].issues, ['issuer_mismatch']);
  const replacement = db.doc('providerPortalDeclarations/replacement');
  const newer = { ...signed, proof: { ...signed.proof, signedAt: '2026-12-10T12:00:00Z' } };
  await reviewDeclaration(await transition(replacement, { ...newer, content: { ...content, party: { cuit: issuer, holderCuit: issuer } } }));
  await reviewDeclaration(activated);
  assert.deepEqual((await late.ref.get()).data().invoicePdfChecks[0].issues, ['issuer_mismatch']);
  await reviewDeclaration(await transition(replacement, newer));
  assert.equal((await late.ref.get()).data().invoicePdfChecks[0].issuer, 'third_party');
  const revoked = await transition(replacement, { ...newer, status: 'revoked' });
  await reviewDeclaration(revoked);
  await reviewDeclaration(activated);
  assert.deepEqual((await late.ref.get()).data().invoicePdfChecks[0].issues, ['issuer_mismatch']);
  assert.equal((await db.doc('expenseInvoicePdfApplications/' + hashFiscalInvoice(payload(30, { issuerCuit: thirdCuit }))).get()).exists, false);
  await late.ref.update({ providerId: 'different' });
  const moved = await late.ref.get();
  await reviewDeclaration(revoked);
  assert(moved.updateTime.isEqual((await late.ref.get()).updateTime));
  console.log('PASS declaration changes: signed late, scope, replacement, revocation, retry, concurrent delivery and financial integrity.');

  const native = await seed('native-duplicate', payload(13));
  await db.doc('providerFiscalKeys/' + hashFiscalInvoice(payload(13))).set({ recordId: 'existing-financial-record' });
  assert.deepEqual((await native.run()).invoicePdfChecks[0].issues, ['duplicate']);
  const { createArcaReview } = require('../functions/arcaReview');
  let time = Date.now(), offline = true;
  const calls = [];
  const worker = createArcaReview({ db, clock: () => time,
    storage: { inspectFile: async path => metadataByPath.get(path), downloadFile: async path => pdfByPath.get(path) || Buffer.from(path) },
    readPdf: async (bytes, options) => bytes.subarray(0, 5).toString() === '%PDF-' ? readExpenseInvoicePdf(bytes, options)
      : parseByPath.get(bytes.toString()),
    client: async (kind, input) => {
      calls.push([kind, input]);
      if (kind === 'issuer') return 'active';
      if (offline) throw Error('PRIVATE TRANSPORT ERROR');
      return 'confirmed';
    },
  });
  const target = entry => ({ ...params, itemId: entry.ref.id });
  const eventFor = async entry => ({ params: target(entry), data: { before: { data: () => ({}) }, after: await entry.ref.get() } });
  const handler = createProviderFinanceHandler({ db, arca: worker });
  const request = (entry, verified = true) => handler({
    auth: { uid: 'editor', token: { email: editorEmail, email_verified: verified } },
    data: { action: 'reviewArcaBeforePayment', targets: [target(entry)], issuerCuit: 'untrusted' },
  });
  const status = async entry => (await entry.ref.get()).data().invoicePdfChecks[0].arca;
  await assert.rejects(request(original, false), { code: 'permission-denied' });
  await assert.rejects(request(inactive), { code: 'permission-denied' });
  await worker.changed(await eventFor(original));
  await worker.changed(await eventFor(original));
  assert.equal((await status(original)).invoice, 'pending');
  assert.equal(calls.length, 0);
  const jobs = await db.collection('arcaReviewJobs').get();
  assert.equal(jobs.size, 1);
  assert.doesNotMatch(JSON.stringify(jobs.docs[0].data()), /98765432101234|20123456786|\.pdf/);
  await assertFails(getDoc(doc(owner.firestore(), jobs.docs[0].ref.path)));
  await assertFails(getDoc(doc(editor.firestore(), 'arcaReviewCache/anything')));
  await Promise.all([worker.batch(), worker.batch()]);
  assert.equal(calls.length, 2);
  assert.equal(calls.find(([kind]) => kind === 'invoice')[1].ImpTotal, '242000.00');
  assert.equal((await status(original)).issuer, 'active');
  assert.equal((await status(original)).invoice, 'retry');
  assert.equal(await worker.batch(), 0);
  offline = false;
  time += 180000;
  await worker.batch();
  assert.equal(calls.length, 3);
  assert.equal((await status(original)).invoice, 'confirmed');
  assert.equal((await request(original)).results[0].invoice, 'confirmed');
  assert.equal(await worker.batch(), 0);
  const clean = (await original.ref.get()).data();
  assert.equal(clean.total, result.total);
  assert.deepEqual(clean.paymentHistory, result.paymentHistory);
  assert.doesNotMatch(JSON.stringify(clean.invoicePdfChecks), /98765432101234|PRIVATE TRANSPORT ERROR|20123456786/);
  const projection = scopedFiles('project-fixture', 'areaExpenses', { ...clean, id: original.ref.id });
  assert.equal(projection.invoicePdfChecks[0].arca.issuer, 'active');
  assert.equal(projection.invoicePdfChecks[0].attempt, undefined);
  time += 16 * 60000;
  assert.equal((await request(original)).results[0].invoice, 'pending');
  await worker.batch();
  assert.equal(calls.length, 5);

  // Shared finance allocations and actual third-party issuer. One consultation per key.
  const shared = { ref: root.collection('areaExpenses').doc('shared') };
  const sharedPath = 'providerFinance/' + provider.id + '/shared-invoice/file.pdf';
  const sharedParsed = { ...parseByPath.get(third.file.path), arca: { mode: 'CAE', date: '20261216', authorization: '12345678901234' } };
  parseByPath.set(third.file.path, sharedParsed);
  parseByPath.set(sharedPath, sharedParsed);
  metadataByPath.set(sharedPath, { generation: '1', size: 55, contentType: 'application/pdf' });
  await shared.ref.set({ ...base, sharedInvoices: [{ id: 'shared-invoice' }] });
  await db.doc('providerFinancialRecords/shared-invoice').set({ status: 'active', kind: 'invoice',
    providerId: provider.id, issuerCuit: thirdCuit, file: { path: sharedPath }, allocations: [target(shared)] });
  await worker.changed(await eventFor(third));
  await worker.changed(await eventFor(shared));
  await worker.changed(await eventFor(scan));
  await worker.changed(await eventFor(portal));
  await worker.batch();
  assert.equal((await status(shared)).invoice, 'confirmed');
  assert.equal((await status(third)).invoice, 'confirmed');
  assert.equal((await status(scan)).issuer, 'missing');
  assert.equal((await status(portal)).invoice, 'missing');
  assert.equal(calls.filter(([kind, cuit]) => kind === 'issuer' && cuit === thirdCuit).length, 1);
  assert.equal(calls.filter(([kind, fields]) => kind === 'invoice' && fields.CuitEmisor === thirdCuit).length, 1);
  const hidden = { ref: root.collection('areaExpenses').doc('hidden') };
  await hidden.ref.set({ ...base, sharedInvoices: [{ id: 'shared-invoice', fileHidden: true }] });
  assert.deepEqual((await request(hidden)).results, []);
  assert.equal(await worker.batch(), 0);
  const detached = await seed('detached', sharedParsed);
  await detached.run();
  await worker.changed(await eventFor(detached));
  await detached.ref.update({ invoice: null, invoices: [], invoicePdfChecks: [] });
  await worker.batch();
  assert.deepEqual((await detached.ref.get()).data().invoicePdfChecks, []);
  assert.equal(await worker.batch(), 0);
  await exerciseFiscalReview(db);
  console.log('PASS ARCA: private jobs, scope, retries, stale source, pre-payment, no financial changes, shared and third-party dedupe.');
  console.log('PASS invoice PDF review: scoped and external uploads, trusted metadata, native and row dedupe, certified third party, zero-only automatic amounts, preserved existing costs, audited retries.');
} finally {
  await env.cleanup();
  await app.delete();
}
