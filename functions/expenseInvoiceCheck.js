const { isInternalBudgetEstimate } = require('./internalBudgetEstimate');
const { projectFinanceAccess } = require('./projectFinanceAccess');
const { canEditAreaExpense } = require('./projectReadScope');
const { latestThirdPartyByWork, effectiveThirdParty } = require('./providerAuthorizationValidity');
const { GRAN_BERTA_CUIT, MAX_PDF_BYTES, digits, validCuit, hashFiscalInvoice, readExpenseInvoicePdf } = require('./expenseInvoicePdf');

const INVOICE_REVIEW_VERSION = 2;
const list = value => Array.isArray(value) ? value : [];
const cents = value => Math.round(Number(value) * 100);
const fileId = value => /^[\w-]{1,160}$/.test(value || '');
const fileKey = file => file?.id || file?.portalUploadId || '';
const documentFiles = row => [...new Map([row?.invoice, ...list(row?.invoices)]
  .filter(file => fileId(fileKey(file)) && file?.path).map(file => [fileKey(file), file])).values()];
const protectedRow = row => row.paid === true || row.paymentLocked === true || list(row.paymentHistory).length > 0
  || list(row.sharedPaymentIds).length > 0 || list(row.sharedPaymentRecords).length > 0;

function allowedIssuer(row, provider, declarations, workKey, issuer, now) {
  if (validCuit(issuer) && [provider?.cuit, provider?.cuitNormalized].map(digits).includes(issuer)) return 'provider';
  const latest = latestThirdPartyByWork(declarations.filter(declaration => declaration.providerId === row.providerId));
  const current = provider?.type === 'persona' && effectiveThirdParty(latest, workKey, now);
  const approved = current && current.proof?.signedPdfSha256
    && digits(current.content?.party?.cuit) === issuer && digits(current.content?.party?.holderCuit) === issuer;
  return approved ? 'third_party' : null;
}

function boundObject(file, info, scope, manifest) {
  if (!info || typeof file.path !== 'string' || file.path.includes('\\') || file.path.split('/').some(part => !part || part === '..' || part === '.')) return null;
  const metadata = info.metadata || {};
  if (file.portalUploadId) {
    if (!manifest || manifest.status !== 'active' || manifest.workKey !== scope.workKey || manifest.path !== file.path
      || file.path !== 'providerPortalUploads/' + manifest.providerId + '/' + manifest.sha256 + '/invoice') return null;
    return {};
  }
  const parts = file.path.split('/');
  if (parts.length !== 6 || parts[0] !== 'projects' || parts[1] !== scope.projectId || parts[2] !== 'areas' || parts[4] !== 'facturas'
    || metadata.projectId !== scope.projectId || metadata.collectionName !== scope.collectionName
    || (metadata.expenseId || metadata.itemId) !== scope.itemId || metadata.areaFolder !== parts[3]) return null;
  if (file.uploadedBy === 'provider_public_link' || metadata.token) return {};
  const uid = metadata.uploaderUid, email = String(metadata.uploadedBy || '').toLowerCase().trim();
  const actor = metadata.invoiceReaderUpload === 'v1' && ['global_admin', 'project_owner', 'project_admin', 'area_editor'].includes(metadata.uploadAccessScope) && fileId(uid) && /^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(email) && email === String(file.uploadedBy || '').toLowerCase().trim()
    ? { uid, email } : null;
  return { actor, reviewOnly: metadata.invoiceReaderReviewOnly === 'true' };
}

async function canSetPrice(db, transaction, project, scope, row, actor) {
  if (!actor) return false;
  try {
    const access = await projectFinanceAccess({ db, transaction, actor, projectId: scope.projectId });
    return scope.collectionName === 'areaExpenses' ? canEditAreaExpense(access, row) && list(project.activeAreas).includes(row.area)
      : access.admin && !list(project.activeAreas).includes(row.area);
  } catch (error) {
    if (error.code === 'permission-denied') return false;
    throw error;
  }
}

const amountVersion = row => JSON.stringify([row.unitPrice, row.quantity, row.total, row.providerId, row.area, row.subcategory]);
function getPriceUpdate(row, parsed) {
  const quantity = row.quantity === undefined ? 1 : row.quantity;
  if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0) return null;
  const unitPrice = Math.round(parsed.netCents / quantity) / 100;
  if (!Number.isFinite(unitPrice) || unitPrice <= 0 || cents(unitPrice * quantity) !== parsed.netCents) return null;
  return { total: parsed.netCents / 100, unitPrice };
}

function createExpenseInvoiceCheck({ db, inspectFile, downloadFile, timestamp, readPdf = readExpenseInvoicePdf, clock = () => new Date() }) {
  return async ({ params, data, reviewOnly = false, declarationReview = false }) => {
    const { projectId, itemId, collectionName } = params;
    if (!['budgetItems', 'areaExpenses'].includes(collectionName) || !data?.after.exists) return;
    const workKey = [projectId, collectionName, itemId].join('/');
    const scope = { projectId, itemId, collectionName, workKey };
    const after = data.after.data(), before = data.before.data();
    const providerChanged = (before?.providerId || '') !== (after.providerId || '');
    const previous = new Map(documentFiles(before).map(file => [fileKey(file), file.path]));
    const checks = list(after.invoicePdfChecks);
    const candidates = documentFiles(after).filter(file => reviewOnly || previous.get(fileKey(file)) !== file.path || providerChanged
      || !checks.some(check => check.id === fileKey(file) && check.version === INVOICE_REVIEW_VERSION
        && check.providerId === (after.providerId || '')));
    if (!reviewOnly && before && !providerChanged && amountVersion(before) === amountVersion(after)
      && JSON.stringify(before.invoicePdfChecks || []) !== JSON.stringify(checks)
      && candidates.every(file => previous.get(fileKey(file)) === file.path)) return;
    if (!candidates.length || isInternalBudgetEstimate(after)) return;
    const expenseRef = db.doc('projects/' + workKey);
    const projectRef = db.doc('projects/' + projectId);

    for (const file of candidates) {
      const id = fileKey(file);
      const historical = reviewOnly || previous.get(id) === file.path;
      const existing = (await expenseRef.get()).data();
      if (!documentFiles(existing).some(current => fileKey(current) === id && current.path === file.path)
        || existing.providerId !== after.providerId) continue;
      const version = data.after.updateTime;
      const attempt = [String(version.seconds).padStart(12, '0'), String(version.nanoseconds).padStart(9, '0')].join('.');
      if (list(existing.invoicePdfChecks).some(check => check.id === id && check.attempt === attempt)) continue;
      const manifestRef = fileId(file.portalUploadId) ? db.doc('providerPortalInvoiceUploads/' + file.portalUploadId) : null;
      const manifest = manifestRef ? (await manifestRef.get()).data() : null;
      const possiblePath = manifestRef ? manifest?.path === file.path && manifest?.providerId === after.providerId
        : file.path.startsWith('projects/' + projectId + '/areas/') && file.path.split('/').length === 6;
      const info = possiblePath ? await inspectFile(file.path) : null;
      const origin = boundObject(file, info, scope, manifest);
      let parsed = { issue: 'unavailable' };
      if (origin) {
        if (info.contentType !== 'application/pdf') parsed = { issue: 'not_pdf' };
        else if (Number(info.size) > MAX_PDF_BYTES || !info.generation) parsed = { issue: 'invalid_pdf' };
        else {
          const bytes = await downloadFile(file.path, info.generation);
          if (bytes) parsed = await readPdf(bytes);
        }
      }

      await db.runTransaction(async transaction => {
        const [snap, projectSnap] = await Promise.all([transaction.get(expenseRef), transaction.get(projectRef)]);
        const row = snap.data(), project = projectSnap.data();
        if (!row || !project || isInternalBudgetEstimate(row) || row.providerId !== after.providerId
          || !documentFiles(row).some(current => fileKey(current) === id && current.path === file.path)
          || list(row.invoicePdfChecks).some(check => check.id === id && check.attempt >= attempt)) return;
        if (manifestRef) {
          const currentManifest = (await transaction.get(manifestRef)).data();
          if (currentManifest?.revision !== manifest?.revision || currentManifest?.status !== manifest?.status) return;
        }
        const issues = parsed.issue ? [parsed.issue] : [];
        let issuer = null;
        if (parsed.issuerCuit) {
          const provider = fileId(row.providerId) ? (await transaction.get(db.doc('providers/' + row.providerId))).data() : null;
          let declarations = [];
          if (provider?.type === 'persona' && ![provider.cuit, provider.cuitNormalized].map(digits).includes(parsed.issuerCuit)) {
            const snapshots = await transaction.get(db.collection('providerPortalDeclarations').where('providerId', '==', row.providerId).limit(501));
            if (snapshots.size < 501) declarations = snapshots.docs.map(doc => ({ ...doc.data(), id: doc.id }));
          }
          issuer = allowedIssuer(row, provider, declarations, workKey, parsed.issuerCuit, clock());
          if (!issuer) {
            if (!provider) issues.push('no_provider');
            else if (![provider.cuit, provider.cuitNormalized].map(digits).some(validCuit)) issues.push('provider_cuit_missing');
            else issues.push('issuer_mismatch');
          }
        }
        if (parsed.recipientCuit && parsed.recipientCuit !== GRAN_BERTA_CUIT) issues.push('recipient_mismatch');

        let updatedPrice, reservation;
        if (!issues.length) {
          const indexId = hashFiscalInvoice(parsed);
          const fiscalRef = db.doc('providerFiscalKeys/' + indexId);
          const autoRef = db.doc('expenseInvoicePdfApplications/' + indexId);
          const [fiscal, auto] = await Promise.all([transaction.get(fiscalRef), transaction.get(autoRef)]);
          if (fiscal.exists || auto.exists && auto.data().workKey !== workKey) issues.push('duplicate');
          else if (documentFiles(row).length !== 1 || list(row.sharedInvoices).length) issues.push('multiple_invoices');
          else if (origin?.reviewOnly) issues.push('batch_review');
          else if (cents(row.total) !== parsed.netCents) {
            if (protectedRow(row)) issues.push('payment_exists');
            else if ((providerChanged && previous.has(id)) || amountVersion(row) !== amountVersion(after)) issues.push('expense_changed');
            else if (row.total !== 0 || historical) issues.push('amount_mismatch');
            else if (!(await canSetPrice(db, transaction, project, scope, row, origin?.actor))) issues.push('confirm_external');
            else {
              updatedPrice = getPriceUpdate(row, parsed);
              if (!updatedPrice) issues.push('quantity_precision');
            }
          }
          if (!historical && !issues.length && !auto.exists) reservation = autoRef;
        }

        const check = { id, attempt, version: INVOICE_REVIEW_VERSION, providerId: row.providerId || '', issues, issuer, applied: Boolean(updatedPrice),
          ...(parsed.number ? { number: parsed.number } : {}),
          ...(parsed.netCents !== undefined ? { netCents: parsed.netCents, vatCents: parsed.vatCents, totalCents: parsed.totalCents } : {}) };
        if (declarationReview && reviewOnly) {
          const prior = list(row.invoicePdfChecks).find(item => item.id === id && item.providerId === row.providerId);
          if (prior) {
            // Preserve the fact that the original upload set the price.
            check.applied = prior.applied === true;
            if (require('node:util').isDeepStrictEqual({ ...prior, attempt }, check)) return;
          }
        }
        const currentIds = new Set(documentFiles(row).map(fileKey));
        const invoicePdfChecks = [
          ...list(row.invoicePdfChecks).filter(previous => previous.shared && list(row.sharedInvoices).some(f => f.id === previous.id)),
          ...list(row.invoicePdfChecks).filter(previous => !previous.shared && previous.id !== id && currentIds.has(previous.id)).slice(-29), check,
        ];
        const updatedAt = timestamp();
        if (reservation) transaction.create(reservation, { workKey, invoiceId: id, createdAt: updatedAt });
        if (updatedPrice) transaction.create(projectRef.collection('activityLog').doc(), {
          action: 'expense_invoice_pdf_amount_applied', collectionName, itemId, invoiceId: id, invoiceNumber: parsed.number,
          previousTotal: row.total ?? null, total: updatedPrice.total, vatCents: parsed.vatCents,
          updatedBy: origin.actor.uid, updatedByEmail: origin.actor.email, createdAt: updatedAt,
        });
        transaction.update(expenseRef, { invoicePdfChecks, ...(updatedPrice ? { ...updatedPrice, updatedAt } : {}) });
      });
    }
  };
}

module.exports = { boundObject, createExpenseInvoiceCheck };
