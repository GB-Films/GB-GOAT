'use strict';
const { HttpsError } = require('firebase-functions/v2/https');
const { FieldValue } = require('firebase-admin/firestore');
const { createHash } = require('node:crypto');
const { projectFinanceAccess } = require('./projectFinanceAccess');
const { canReadTab, canReadExpense, canEditAreaExpense, deny } = require('./projectReadScope');

const { canEditScopedExpensePayments } = require('./scopedExpensePayments');
const { isInternalBudgetEstimate } = require('./internalBudgetEstimate');

const fail = message => { throw new HttpsError('failed-precondition', message); };
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validId = id => typeof id === 'string' && /^[\w-]{1,160}$/.test(id);
const normalize = value => String(value || '').normalize('NFD').replace(/\p{M}/gu, '').trim().replace(/\s+/g, ' ').toLowerCase();
const active = project => project && !project.archived && !project.archivedAt && !project.closed && !project.closedAt
  && ['presupuesto', 'aprobado', 'pre produccion', 'rodaje', 'post'].includes(normalize(project.status));
const compatible = (one, other) => active(one) && active(other) && !!normalize(one.companyName)
  && normalize(one.companyName) === normalize(other.companyName)
  && !!one.controlTotalOwnerUnit && one.controlTotalOwnerUnit === other.controlTotalOwnerUnit;
const editable = (access, row) => access && access.project.activeAreas?.includes(row.area)
  && canEditAreaExpense(access, row);
// Match the legacy categories shown by resolveBudgetCategories, including implicit Ejecutiva.
function budgetCategories(project) {
  const saved = Array.isArray(project.categories) ? project.categories.filter(Boolean) : [];
  if (project.executiveCategoryDefaultApplied === true) return saved;
  if (!saved.length) return ['Ejecutiva', 'Producción', 'Dirección', 'Guion', 'Arte', 'Vestuario',
    'Maquillaje', 'Fotografía', 'Sonido', 'Logística', 'Post-producción', 'Varios'];
  return saved.some(value => normalize(value).includes('ejecutiv')) ? saved : ['Ejecutiva', ...saved];
}
const budgetEditable = (scope, row) => scope?.admin && !scope.project.activeAreas?.includes(row.area)
  && (budgetCategories(scope.project).includes(row.area) || Object.hasOwn(scope.project.categoryBudgets || {}, row.area));
const label = (id, project) => ({ id, name: project.name || project.projectCode || id });
const root = (db, id) => db.doc('projects/' + id);
const groupRef = (db, id) => db.doc('sharedShootMemberships/' + id);

function portions(ids, cents) {
  const base = Math.floor(cents / ids.length);
  return new Map(ids.map((id, index) => [id, base + Number(index < cents % ids.length)]));
}

// Peer entries are cost allocations only. Never expose source files, contact information or payments.
async function peerCosts(db, projectId, access) {
  if (!access.project.shootRevision) return [];
  const docs = await root(db, projectId).collection('shootCosts').get();
  const sources = new Map();
  const result = [];
  for (const doc of docs.docs) {
    const cost = doc.data();
    const collectionName = cost.collectionName || 'areaExpenses';
    if (!canReadExpense(access, collectionName, cost)) continue;
    const local = { id: doc.id, collectionName, area: cost.area, subcategory: cost.subcategory, amount: cost.cents / 100 };
    if (!sources.has(cost.source)) sources.set(cost.source, await optionalAccess(db, access.actor, cost.source));
    const source = sources.get(cost.source);
    if (source && canReadTab(source, collectionName === 'budgetItems' ? 'presupuesto' : 'areas') && canReadExpense(source, collectionName, cost)) {
      Object.assign(local, { sourceItemId: cost.itemId || doc.id, source: label(cost.source, source.project), total: cost.totalCents / 100, description: cost.description });
    }
    result.push(local);
  }
  return result;
}

async function optionalAccess(db, actor, projectId) {
  try { return await projectFinanceAccess({ db, actor, projectId }); }
  catch (error) { if (error.code === 'permission-denied') return null; throw error; }
}

async function commercial(db, id, project, tx) {
  const ref = db.doc('projectCommercial/' + id);
  const snapshot = await (tx ? tx.get(ref) : ref.get());
  const data = snapshot.data() || (project.commercialDataVersion === 1 ? {} : project);
  return { ...project, companyName: data.companyName, controlTotalOwnerUnit: data.controlTotalOwnerUnit };
}

async function sharedShoot(db, actor, input) {
  const { projectId, action } = input;
  if (!validId(projectId)) deny();
  const current = await projectFinanceAccess({ db, actor, projectId });
  if (current.user?.email?.trim().toLowerCase() !== actor.email) deny();
  if (action === 'shootCosts') return { costs: await peerCosts(db, projectId, { ...current, actor }) };
  if (action === 'shootCandidates') {
    if (!current.globalAdmin || !active(current.project)) deny();
    const own = await commercial(db, projectId, current.project);
    if (!own.companyName || !own.controlTotalOwnerUnit) return { candidates: [] };
    const catalogs = await Promise.all(['projectCommercial', 'projects'].map(name =>
      db.collection(name).where('companyName', '==', own.companyName).limit(101).get()));
    const ids = [...new Set(catalogs.flatMap(snapshot => snapshot.docs.map(doc => doc.id)))];
    const visible = await Promise.all(ids.filter(id => id !== projectId).map(async id => {
      const scope = await optionalAccess(db, actor, id);
      if (!scope || scope.project.shootRevision) return null;
      return compatible(own, await commercial(db, id, scope.project)) ? label(id, scope.project) : null;
    }));
    return { candidates: visible.filter(Boolean) };
  }
  const row = { area: input.area, subcategory: input.subcategory || '' };
  const collectionName = input.collectionName ?? 'areaExpenses';
  const budget = collectionName === 'budgetItems';
  const canUse = budget ? budgetEditable : editable;
  const distributing = action === 'distributeShootExpense';
  const existingRow = distributing || (action === 'shootOptions' && input.itemId !== undefined);
  if (!['areaExpenses', 'budgetItems'].includes(collectionName) || budget && row.subcategory
    || existingRow && !validId(input.itemId)) deny();
  const configure = action === 'configureShoot';
  if (configure && (!current.globalAdmin || !Array.isArray(input.projectIds))) deny();
  if (!configure && (typeof row.area !== 'string' || !row.area.trim() || typeof row.subcategory !== 'string'
    || row.area.length > 160 || row.subcategory.length > 160 || row.subcategory !== row.subcategory.trim()
    || row.subcategory.includes('||') || !canUse(current, row))) deny();

  return db.runTransaction(async tx => {
    const previous = (await tx.get(groupRef(db, projectId))).data();
    const ids = configure ? [...input.projectIds].sort() : previous?.ids;
    if (!ids || !ids.includes(projectId) || ids.length < 2 || ids.length > 8 || !ids.every(validId)
      || new Set(ids).size !== ids.length) fail('Elegí entre dos y ocho proyectos distintos.');
    const scopes = new Map();
    for (const id of ids) {
      try {
        const scope = await projectFinanceAccess({ db, actor, transaction: tx, projectId: id });
        if (scope.user?.email?.trim().toLowerCase() !== actor.email || configure && !scope.globalAdmin) deny();
        scope.project = await commercial(db, id, scope.project, tx);
        scopes.set(id, scope);
      } catch (error) {
        if (error.code !== 'permission-denied' || configure || id === projectId) throw error;
      }
    }
    const own = scopes.get(projectId);
    if (!active(own.project)) fail('Este proyecto está cerrado o fuera de producción.');
    const now = FieldValue.serverTimestamp();
    if (configure) {
      const memberships = await tx.getAll(...ids.map(id => groupRef(db, id)));
      if (memberships.every(doc => digest(doc.data()?.ids || []) === digest(ids))) return { configured: true };
      if (memberships.some(doc => doc.exists)) fail('Algún proyecto ya tiene rodaje compartido.');
      for (const id of ids) {
        const project = scopes.get(id).project;
        if (project.shootRevision || !compatible(own.project, project)) fail('Revisá empresa, unidad y estado de los proyectos.');
        tx.create(groupRef(db, id), { ids, createdBy: actor.uid, createdAt: now });
        tx.update(root(db, id), { shootRevision: 1 });
        tx.create(root(db, id).collection('activityLog').doc(), {
          action: 'shoot_configured', createdAt: now, createdBy: actor.uid, projectCount: ids.length,
        });
      }
      return { configured: true };
    }
    if (!canUse(own, row)) deny();
    if (row.subcategory && !own.project.areaExpenseSubcategories?.[row.area]?.includes(row.subcategory)) {
      const matches = await tx.get(root(db, projectId).collection('areaExpenses').where('area', '==', row.area).where('subcategory', '==', row.subcategory).limit(1));
      if (matches.empty) fail('La subcategoría cambió. Actualizá el proyecto.');
    }
    const choices = ids.filter(id => {
      const scope = scopes.get(id);
      return canUse(scope, row) && compatible(own.project, scope.project)
        && (id === projectId || !row.subcategory || scope.project.areaExpenseSubcategories?.[row.area]?.includes(row.subcategory));
    });
    const all = choices.length === ids.length;
    const correcting = action === 'correctShootExpense';
    const together = correcting || input.destination === 'all';
    if (action !== 'shootOptions' && (together ? !all : !choices.includes(input.destination))) deny();
    const source = together || existingRow || action === 'shootOptions' ? projectId : input.destination;
    const expenses = root(db, source).collection(collectionName);
    if (correcting && !validId(input.itemId)) deny();
    const ref = existingRow || correcting ? expenses.doc(input.itemId) : expenses.doc();
    const snapshot = existingRow ? await tx.get(ref) : null;
    const original = snapshot?.data();
    let version;
    if (existingRow) {
      if (!original || original.area !== row.area || (original.subcategory || '') !== row.subcategory
        || original.projectId && original.projectId !== projectId || !canUse(own, original)) deny();
      if (!own.admin && !canEditScopedExpensePayments(original, actor)) deny();
      if (original.economicNature === 'internal_estimate' || isInternalBudgetEstimate(original)
        || original.currency && original.currency !== 'ARS') fail('Sólo se pueden distribuir gastos reales en pesos.');
      version = digest([projectId, collectionName, ref.id, snapshot.updateTime.seconds, snapshot.updateTime.nanoseconds]);
    }
    if (action === 'shootOptions') {
      if (original?.shootShare) fail('La fila ya fue distribuida. Actualizá la vista.');
      return { all, projects: choices.map(id => label(id, scopes.get(id).project)),
        ...(original ? { version, amountCents: Math.round(original.total * 100), description: original.description || '' } : {}) };
    }
    if (distributing && input.destination === projectId) fail('La fila ya corresponde a este proyecto.');
    // On existing rows an exclusive destination moves only the cost. The payable stays on the original.
    const shared = together || distributing;
    const targets = together ? ids : [input.destination];
    const participants = [...new Set([source, ...targets])];
    const description = typeof input.description === 'string' ? input.description.trim() : '';
    const cents = input.amountCents;
    if ((!description && !distributing) || description.length > (distributing ? 4000 : 300)
      || !Number.isSafeInteger(cents) || cents < targets.length
      || cents > 1e12 || !validId(input.operationId)) fail('Revisá el concepto y el monto total en pesos.');
    // Keep V1 reservations in the same namespace. Budget rows have a separate source of truth.
    const keyFor = value => digest([ids, targets, row.area, row.subcategory, normalize(description), value,
      ...(budget ? [collectionName] : [])]);
    const signature = keyFor(cents);
    const reservation = db.doc('sharedShootOperations/' + signature);
    const attempt = db.doc('sharedShootRequests/' + digest([actor.uid, input.operationId]));
    const [existing, retry] = await tx.getAll(reservation, attempt);
    if (retry.exists) {
      const prior = retry.data();
      if (prior.signature !== signature || prior.source !== source || prior.action !== action
        || (correcting || distributing) && prior.itemId !== input.itemId
        || distributing && (!original.shootShare || prior.version !== input.version)) fail('El intento corresponde a otro gasto.');
      return { itemId: prior.itemId, source, repeated: true };
    }
    if (distributing) {
      if (original.shootShare || version !== input.version || typeof original.total !== 'number'
        || cents !== Math.round(original.total * 100) || (original.description || '').trim() !== description) {
        fail('La fila cambió o ya tiene reparto. Actualizá el proyecto antes de distribuir.');
      }
    }
    if (existing.exists) {
      const prior = existing.data();
      const expense = await tx.get(root(db, prior.source).collection(collectionName).doc(prior.itemId));
      if (shared || expense.exists && expense.data().total === cents / 100 && normalize(expense.data().description) === normalize(description)) {
        fail('Ya se registró este importe y concepto. Revisá el gasto o diferenciá el concepto si es otro.');
      }
    }
    const split = portions(targets, cents);
    if (!split.has(source)) split.set(source, 0);
    const amount = cents / 100;
    const trace = { source, itemId: ref.id, signature, createdBy: actor.uid, createdAt: now, collectionName,
      ...(distributing ? { version } : {}) };
    // V1 rows keep their document ID. Existing imports can have equal IDs across projects.
    const peerId = budget || distributing ? digest([source, collectionName, ref.id]) : ref.id;
    if (correcting) {
      const before = (await tx.get(ref)).data();
      if (!before?.shootShare || before.shootShare.distributed || before.area !== row.area || before.subcategory !== row.subcategory
        || before.description !== description || before.shootShare.count !== ids.length
        || Math.round(before.total * 100) !== input.previousCents) fail('El gasto cambió. Actualizá la página.');
      if (before.paid || before.paymentLocked || before.invoice || before.thirdPartyPayoutRequired
        || ['paymentHistory', 'invoices', 'sharedInvoices', 'sharedReceipts', 'sharedPaymentIds',
          'sharedPaymentRecords', 'otherReceipts'].some(key => before[key]?.length)) {
        fail('El importe ya tiene pagos, documentos o autorizaciones vinculadas.');
      }
      const peers = await tx.getAll(...ids.filter(id => id !== source).map(id => root(db, id).collection('shootCosts').doc(peerId)));
      if (peers.some(doc => doc.data()?.source !== source || doc.data()?.totalCents !== input.previousCents)) {
        fail('El reparto requiere revisión de administración.');
      }
      const oldKey = keyFor(input.previousCents);
      const old = db.doc('sharedShootOperations/' + oldKey);
      if ((await tx.get(old)).data()?.itemId !== ref.id) fail('El gasto ya fue modificado.');
      tx.delete(old);
    }
    tx.create(attempt, { ...trace, action });
    tx.set(reservation, { ...trace, targets });
    if (correcting) tx.update(ref, { total: amount, unitPrice: amount, 'shootShare.cents': split.get(source), updatedAt: now });
    else if (distributing) tx.update(ref, {
      shootShare: { cents: split.get(source), count: participants.length, distributed: true }, updatedAt: now,
    });
    else tx.create(ref, {
      ...row, projectId: source, description, unit: 'Unidad', quantity: 1, unitPrice: amount, total: amount,
      providerId: '', providerName: '', order: Date.now(), createdBy: actor.uid, createdByEmail: actor.email,
      paymentHistory: [], paymentLocked: false, paymentAuthorIds: [], updatedAt: now, createdAt: now,
      ...(shared ? { shootShare: { cents: split.get(source), count: ids.length } } : {}),
    });
    for (const id of participants) {
      const project = root(db, id);
      const projectCents = split.get(id);
      if (shared || budget) tx.update(project, {
        ...(budget ? { budgetRevision: FieldValue.increment(1) } : {}),
        ...(shared ? { shootRevision: FieldValue.increment(1),
          [budget ? 'shootBudgetAreas' : 'shootAreas']: FieldValue.arrayUnion(row.area) } : {}),
      });
      if (id !== source) {
        const peer = project.collection('shootCosts').doc(peerId);
        const allocation = { ...row, collectionName, source, itemId: ref.id, description, cents: projectCents, totalCents: cents };
        if (correcting) tx.set(peer, allocation);
        else tx.create(peer, allocation);
      }
      tx.create(project.collection('activityLog').doc(), {
        ...(correcting ? { previousAmount: portions(ids, input.previousCents).get(id) / 100 } : {}),
        collectionName, action: distributing ? 'shoot_existing_distributed' : correcting ? 'shoot_amount_corrected' : shared ? 'shoot_cost_allocated' : 'shoot_individual_expense', createdBy: actor.uid,
        createdAt: now, itemId: ref.id, amount: projectCents / 100, area: row.area, subcategory: row.subcategory,
      });
    }
    return { itemId: ref.id, source };
  });
}
module.exports = { sharedShoot, peerCosts, portions };
