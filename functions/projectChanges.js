'use strict';
const { createHash } = require('node:crypto');
const list = value => Array.isArray(value) ? value : [];
const digest = value => createHash('sha256').update(value).digest('hex');
const expenses = new Set(['areaExpenses', 'budgetItems']);
const tracked = new Set([...expenses, 'cashMovements', 'projectDocuments', 'collaborators']);

function protectedRow(row) {
  return row.paymentLocked === true || row.paid === true || (row.thirdPartyPayoutRequired != null && row.thirdPartyPayoutRequired !== false) ||
    row.invoiceIntakeSource != null || row.thirdPartyAuthorizationId != null || row.signatureId != null ||
    ['paymentHistory','sharedInvoices','sharedReceipts','sharedPaymentIds','sharedPaymentRecords'].some(key =>
      row[key] != null && (!Array.isArray(row[key]) || row[key].length > 0));
}

// A removed file is only a candidate. The object itself must also identify this
// specific row. Payments, shared records, signatures and portal files are outside this policy.
function removedFiles({ projectId, collectionName, itemId }, before, after) {
  if (!expenses.has(collectionName) || !before || protectedRow(before) || (after && protectedRow(after))) return [];
  const original = [before.invoice, ...list(before.invoices), ...list(before.otherReceipts)];
  const current = JSON.stringify(after || {});
  return [...new Set(original.map(file => file?.path).filter(path => {
    if (typeof path !== 'string' || current.includes(path)) return false;
    const matches = original.filter(file => file?.path === path);
    if (matches.some(file => !file.storageGeneration || file.portalUploadId || file.sharedRecordId ||
      file.storageGeneration !== matches[0].storageGeneration)) return false;
    const parts = path.split('/');
    if (parts.length !== 6 || parts[0] !== 'projects' || parts[1] !== projectId ||
        parts.some(part => !part || part === '.' || part === '..' || part.includes('\\'))) return false;
    return (parts[2] === 'areas' && parts[4] === 'facturas') ||
      (parts[2] === collectionName && parts[3] === itemId && parts[4] === 'comprobantes');
  }))];
}

function ownedObject(info, scope, eventTime, generation) {
  const m = info?.metadata || {};
  return m.expenseLifecycle === 'exclusive-v1' && !m.paymentId && !m.token &&
    m.projectId === scope.projectId && m.collectionName === scope.collectionName &&
    m.expenseId === scope.itemId && (!m.itemId || m.itemId === scope.itemId) &&
    !!generation && info.generation === generation && !!info.metageneration && !info.temporaryHold && !info.eventBasedHold &&
    !info.retentionExpirationTime && Date.parse(info.timeCreated) <= Date.parse(eventTime);
}

function references(data, path) {
  const text = JSON.stringify(data || {});
  return text.includes(path) || text.includes(encodeURIComponent(path));
}

async function currentReferences(db, project) {
  const sources = await Promise.all(['areaExpenses', 'budgetItems', 'projectDocuments', 'cashMovements', 'activityLog']
    .map(name => project.collection(name).get()));
  return sources.flatMap(source => source.docs.map(doc => doc.data()));
}

// Every payment backed by a direct invoice also records its path in the fiscal index.
// Look up only the detached path. Never enumerate the company's payment history.
async function financialReference(db, path) {
  const queries = [['providerFinancialRecords', 'file.path'], ['expenseInvoicePdfApplications', 'path']];
  const matches = await Promise.all(queries.map(([name, field]) =>
    db.collection(name).where(field, '==', path).limit(1).get()));
  return matches.some(result => !result.empty);
}

async function processChange({ db, bucket, timestamp, scope, before, after, eventTime, cleanupEnabled = false }) {
  const { projectId, collectionName } = scope;
  if (!tracked.has(collectionName)) return;
  const project = db.doc('projects/' + projectId);
  const signal = db.doc('projectViewSignals/' + projectId);
  if (!(await project.get()).exists) return signal.delete();
  await signal.set({ changedAt: timestamp() });
  // Signal delivery must work independently of Storage access. Explicitly
  // opt in only after a successful restore drill in an isolated bucket.
  if (cleanupEnabled !== true) return;
  const paths = removedFiles(scope, before, after);
  if (!paths.length) return;
  const [settings] = await bucket.getMetadata().catch(error => {
    if (Number(error.code) === 403) return [{}];
    throw error;
  });
  if (!(Number(settings.softDeletePolicy?.retentionDurationSeconds) >= 604800)) {
    console.warn('expense_file_retained_soft_delete_unavailable');
    return;
  }
  let records;
  for (const path of paths) {
    const file = bucket.file(path);
    const [info] = await file.getMetadata().catch(error => {
      if (Number(error.code) === 404) return [];
      throw error;
    });
    if (!info) continue;
    const original = [before.invoice, ...list(before.invoices), ...list(before.otherReceipts)].find(f => f?.path === path);
    if (!ownedObject(info, scope, eventTime, original.storageGeneration)) {
      console.warn('expense_file_retained', digest(path));
      continue;
    }
    if (await financialReference(db, path)) continue;
    records ??= await currentReferences(db, project);
    if (records.some(row => references(row, path))) continue;
    const latest = (await project.collection(collectionName).doc(scope.itemId).get()).data();
    if (latest && (protectedRow(latest) || references(latest, path))) continue;
    try {
      await file.delete({ ifGenerationMatch: info.generation, ifMetagenerationMatch: info.metageneration });
      console.info('expense_file_removed', digest(path), info.generation);
    } catch (error) {
      if (Number(error.code) === 404) continue;
      if (Number(error.code) === 412) { console.warn('expense_file_changed', digest(path)); continue; }
      throw error;
    }
  }
}
module.exports = { removedFiles, ownedObject, protectedRow, processChange };
