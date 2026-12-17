const { createHash, randomUUID } = require('node:crypto');
const { GRAN_BERTA_CUIT, MAX_PDF_BYTES, digits, validCuit, readExpenseInvoicePdf } = require('./expenseInvoicePdf');
const { boundObject } = require('./expenseInvoiceCheck');
const { isInternalBudgetEstimate } = require('./internalBudgetEstimate');
const { linkedAllocation, projectFinanceAccess } = require('./projectFinanceAccess');
const { canEditAreaExpense, deny } = require('./projectReadScope');
const { voucher } = require('./arcaSoap');

const list = v => Array.isArray(v) ? v : [];
const hash = v => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const safeId = v => typeof v === 'string' && /^[\w-]{1,160}$/.test(v);
const minute = 60000;
const payFresh = 15 * minute;
const match = (a, b) => a.id === b.id && !!a.shared === !!b.shared;
const pending = { issuer: 'pending', invoice: 'pending' };
const incomplete = { issuer: 'missing', invoice: 'missing' };
const transient = { issuer: 'retry', invoice: 'retry' };
const retryDelays = [2, 5, 15, 60, 240, 480];
const issuerReasons = new Set(['no_active_tax', 'no_relevant_tax', 'key_not_confirmed', 'unconfirmed']);

// This is a review of current evidence, never a ruling on the service date,
// deductibility, VAT credit or whether an existing payment was appropriate.
function classifyReview(result) {
  if (result.invoice === 'rejected') return 'rejected';
  if (result.relationship === 'third_party') return 'third_party_review';
  if (result.recordMismatch || result.exhausted || result.relationship === 'unknown'
      || [result.issuer, result.invoice].some(s => ['review', 'missing'].includes(s))) return 'observed';
  if ([result.issuer, result.invoice].some(s => ['pending', 'retry'].includes(s))) return 'pending';
  return result.relationship === 'provider' && result.issuer === 'active' && result.invoice === 'confirmed'
    ? 'checked' : 'observed';
}
const classified = result => ({ ...result, classification: classifyReview(result) });

function partyHint(row, source) {
  const check = list(row.invoicePdfChecks).find(c => match(c, source) && c.providerId === row.providerId);
  const shared = source.shared && list(row.sharedInvoices).find(f => f.id === source.id);
  return check?.issuer === 'third_party' || shared?.thirdPartyAuthorizationId ? 'third_party' : undefined;
}

function sources(row) {
  if (!row || isInternalBudgetEstimate(row)) return [];
  const direct = new Map();
  for (const f of [row.invoice, ...list(row.invoices)]) {
    const id = f?.id || f?.portalUploadId;
    if (safeId(id) && typeof f.path === 'string' && f.path) direct.set(id, { id, shared: false, file: f });
  }
  return [...direct.values(), ...list(row.sharedInvoices).filter(f => safeId(f?.id) && f.fileHidden !== true).map(f => ({ id: f.id, shared: true }))];
}
const fingerprint = (row, source) => hash([row.providerId, source.shared, source.id, source.file?.path, source.file?.portalUploadId,
  source.file?.storageGeneration, source.file?.sha256, partyHint(row, source),
  list(row.invoicePdfChecks).find(check => match(check, source))?.attempt]);
const identity = row => sources(row).map(source => fingerprint(row, source));
const key = s => [s.projectId, s.collectionName, s.itemId].join('/');

// Only references and hashes enter the private queue. Never copy PDF text, CAE,
// SOAP payloads or financial details into a job or a client-facing projection.
function createArcaReview({ db, client, storage, readPdf = readExpenseInvoicePdf, clock = Date.now, enabled = typeof client === 'function' }) {
  async function enqueue(scope, actor) {
    const { projectId, collectionName, itemId } = scope;
    if (![projectId, itemId].every(safeId) || !['areaExpenses', 'budgetItems'].includes(collectionName)) deny();
    const ref = db.doc('projects/' + key(scope));
    return db.runTransaction(async tx => {
      const row = (await tx.get(ref)).data();
      if (actor) {
        const access = await projectFinanceAccess({ db, actor, transaction: tx, projectId });
        if (!row || isInternalBudgetEstimate(row) || !(collectionName === 'areaExpenses'
          ? canEditAreaExpense(access, row) : access.admin && !list(access.project.activeAreas).includes(row.area))) deny();
      }
      if (!row) return [];
      const items = sources(row);
      const checks = list(row.invoicePdfChecks);
      const jobs = items.map(source => db.doc('arcaReviewJobs/' + hash([key(scope), source.shared, source.id])));
      const prior = await Promise.all(jobs.map(job => tx.get(job)));
      const now = clock();
      const next = checks.filter(check => items.some(item => match(check, item)));
      const results = items.map((source, i) => {
        const { id, shared } = source;
        const check = next.find(c => match(c, source));
        const version = fingerprint(row, source);
        const old = prior[i].data();
        const fresh = check?.arca && Math.min(old?.finished, check.arca.issuerAt ?? old?.finished,
          check.arca.invoiceAt ?? old?.finished) > now - payFresh;
        if (old?.version === version && check?.arca && (old.due != null || !actor || fresh)) {
          if (actor && old.due != null && !old.prepay && !old.lease) tx.update(jobs[i], { prepay: true });
          return check.arca;
        }
        // No request-controlled issuer, URL, document number or price.
        tx.set(jobs[i], { projectId, collectionName, itemId, id, shared, version, tries: 0, due: now, prepay: !!actor });
        // Keep an earlier warning visible while a fresh payment check is queued.
        const priorStatus = old?.version === version && check?.arca;
        const relationship = partyHint(row, source) || priorStatus?.relationship;
        const status = classified(priorStatus ? {
          ...(relationship ? { relationship } : {}),
          ...(priorStatus.recordMismatch ? { recordMismatch: true } : {}),
          issuer: check.arca.issuer === 'review' ? 'review' : 'pending',
          invoice: ['review', 'rejected'].includes(check.arca.invoice) ? check.arca.invoice : 'pending',
        } : { ...pending, ...(relationship ? { relationship } : {}) });
        const patch = { ...check, id, shared, providerId: row.providerId || '', issues: check?.issues || [], arca: status };
        if (check) next[next.indexOf(check)] = patch;
        else next.push(patch);
        return status;
      });
      if (JSON.stringify(next) !== JSON.stringify(checks)) tx.update(ref, { invoicePdfChecks: next });
      return results;
    });
  }

  async function changed({ data, params, reviewOnly }) {
    if (!enabled || !data?.after.exists) return;
    const before = identity(data.before.data()), after = identity(data.after.data());
    if (!reviewOnly && JSON.stringify(before) === JSON.stringify(after)) return;
    if (before.length || after.length) await enqueue(params);
  }

  async function beforePayment(actor, input) {
    if (!enabled) return { enabled: false };
    if (!Array.isArray(input.targets) || !input.targets.length || input.targets.length > 10) deny();
    const results = [];
    for (const target of input.targets) results.push(...await enqueue(target || {}, actor));
    return { enabled: true, results };
  }

  async function parse(job, source, row) {
    let file = source.file, manifest, record;
    if (source.shared) {
      record = (await db.doc('providerFinancialRecords/' + source.id).get()).data();
      if (record?.status !== 'active' || record.kind !== 'invoice'
        || !linkedAllocation({ ...record, id: source.id }, job.projectId, job.itemId, job.collectionName, row)) return null;
      file = record.file;
      const prefix = 'providerFinance/' + record.providerId + '/' + source.id + '/';
      if (!safeId(record.providerId) || !file?.path?.startsWith(prefix) || file.path.slice(prefix.length).includes('/')) return null;
    } else if (file.portalUploadId) {
      if (!safeId(file.portalUploadId)) return null;
      manifest = (await db.doc('providerPortalInvoiceUploads/' + file.portalUploadId).get()).data();
      if (!manifest || manifest.providerId !== row.providerId || manifest.path !== file.path) return null;
    } else if (!file.path.startsWith('projects/' + job.projectId + '/areas/')) return null;
    const info = await storage.inspectFile(file.path);
    if (!info || !info.generation || file.storageGeneration && String(info.generation) !== String(file.storageGeneration)
      || info.contentType !== 'application/pdf'
      || !(Number(info.size) > 0 && Number(info.size) <= MAX_PDF_BYTES)
      || !source.shared && !boundObject(file, info, { ...job, workKey: key(job) }, manifest)) return null;
    const bytes = await storage.downloadFile(file.path, info.generation);
    if (!bytes || file.sha256 && createHash('sha256').update(bytes).digest('hex') !== file.sha256) return null;
    const parsed = await readPdf(bytes, { forArca: true });
    if (!record) return parsed;
    // A shared invoice is checked against its original, not the partial
    // allocation or the amount still outstanding on the expense.
    const recordMismatch = Boolean(record.issuerCuit && digits(record.issuerCuit) !== parsed.issuerCuit
      || record.recipientCuit && digits(record.recipientCuit) !== parsed.recipientCuit
      || !record.documentOnly && record.number && record.number !== parsed.number);
    return { ...parsed, recordMismatch, thirdParty: Boolean(record.thirdPartyAuthorizationId) };
  }

  // Lease both the job and the shared cache key. No network I/O in transactions.
  async function lookup(kind, input, prepay) {
    const ref = db.doc('arcaReviewCache/' + hash([kind, input]));
    const lease = randomUUID(), now = clock();
    const ttl = prepay ? payFresh : (kind === 'issuer' ? 24 : 168) * 60 * minute;
    const hit = await db.runTransaction(async tx => {
      const prior = (await tx.get(ref)).data();
      if (prior?.until > now) return { status: 'retry' };
      if (prior?.checked > now - ttl) return prior;
      tx.set(ref, { lease, until: now + minute });
      return null;
    });
    if (hit) return hit;
    let response;
    try { response = await client(kind, input); } catch { response = 'retry'; }
    const status = typeof response === 'string' ? response : response?.status;
    const reason = kind === 'issuer' && status === 'review' && issuerReasons.has(response?.reason) ? response.reason : null;
    const allowed = kind === 'issuer' ? ['active', 'review'] : ['confirmed', 'review', 'rejected'];
    const result = allowed.includes(status) ? { status, checked: clock(), ...(reason ? { reason } : {}) } : { status: 'retry', until: clock() + minute };
    await db.runTransaction(async tx => {
      if ((await tx.get(ref)).data()?.lease === lease) tx.set(ref, result);
    });
    return result;
  }

  async function verify(job, source, row) {
    const parsed = await parse(job, source, row);
    if (!parsed || !validCuit(parsed.issuerCuit) || parsed.recipientCuit !== GRAN_BERTA_CUIT) return incomplete;
    const provider = safeId(row.providerId) ? (await db.doc('providers/' + row.providerId).get()).data() : null;
    const cuits = [...new Set([provider?.cuit, provider?.cuitNormalized].map(digits).filter(validCuit))];
    const relationship = parsed.thirdParty || partyHint(row, source) ? 'third_party'
      : cuits.length !== 1 ? 'unknown' : cuits[0] === parsed.issuerCuit ? 'provider' : 'third_party';
    const request = voucher(parsed);
    const [issuer, invoice] = await Promise.all([lookup('issuer', parsed.issuerCuit, job.prepay),
      request ? lookup('invoice', request, job.prepay) : { status: 'missing' }]);
    return { issuer: issuer.status, invoice: invoice.status, relationship,
      ...(issuer.reason ? { issuerReason: issuer.reason } : {}),
      ...(parsed.recordMismatch ? { recordMismatch: true } : {}),
      ...(issuer.checked ? { issuerAt: issuer.checked } : {}), ...(invoice.checked ? { invoiceAt: invoice.checked } : {}) };
  }

  async function run(ref) {
    const lease = randomUUID();
    const job = await db.runTransaction(async tx => {
      const data = (await tx.get(ref)).data();
      if (!Number.isFinite(data?.due) || data.due > clock()) return null;
      tx.update(ref, { lease, due: clock() + 3 * minute });
      return data;
    });
    if (!job) return;
    const expense = db.doc('projects/' + key(job));
    const current = row => sources(row).find(source => match(source, job) && fingerprint(row, source) === job.version);
    const row = (await expense.get()).data(), source = current(row);
    let result;
    try { result = source ? await verify(job, source, row) : incomplete; }
    catch { result = transient; }
    await db.runTransaction(async tx => {
      const [task, snap] = await Promise.all([tx.get(ref), tx.get(expense)]);
      if (task.data()?.lease !== lease) return;
      const live = snap.data(), checks = list(live?.invoicePdfChecks);
      if (!current(live) || !checks.some(check => match(check, job))) { tx.delete(ref); return; }
      const prior = checks.find(check => match(check, job)).arca;
      if (!result.relationship && prior?.relationship === 'third_party') result = { ...result, relationship: 'third_party' };
      const retry = [result.issuer, result.invoice].includes('retry');
      if (retry && job.tries < retryDelays.length) {
        tx.set(ref, { ...job, lease: null, due: clock() + retryDelays[job.tries] * minute, tries: job.tries + 1 });
      } else {
        if (retry) result = { ...result, exhausted: true };
        tx.set(ref, { version: job.version, finished: clock() });
      }
      tx.update(expense, { invoicePdfChecks: checks.map(c => match(c, job) ? { ...c, arca: classified(result) } : c) });
    });
  }

  async function batch() {
    if (!enabled || !client) return 0;
    const due = await db.collection('arcaReviewJobs').where('due', '<=', clock()).orderBy('due').limit(8).get();
    for (const doc of due.docs) await run(doc.ref);
    return due.size;
  }
  return { changed, beforePayment, batch };
}
module.exports = { createArcaReview, classifyReview };
