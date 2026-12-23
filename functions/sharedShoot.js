'use strict';
const { HttpsError } = require('firebase-functions/v2/https');
const { FieldValue } = require('firebase-admin/firestore');
const { createHash } = require('node:crypto');
const { groupNames } = require('./areaStructureChange');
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

function allocationKey(ids, targets, row, description, cents, collectionName) {
  // V1 reservations predate the separate budget namespace.
  return digest([ids, targets, row.area, row.subcategory, normalize(description), cents,
    ...(collectionName === 'budgetItems' ? [collectionName] : [])]);
}

// Only the name travels with a cost. Keep the destination's order, budgets and permissions.
function canCreateGroup(scope, { area, subcategory }) {
  const { project, collaborator } = scope;
  if (!scope.admin && (!Array.isArray(collaborator?.allowedCategories) || !collaborator.allowedCategories.includes(area))) return false;
  if (!normalize(subcategory) || ['Sin subcategoria', '__proto__', 'constructor', 'prototype'].includes(subcategory)) return false;
  const groups = project.areaExpenseSubcategories;
  if (groups != null && (typeof groups !== 'object' || Array.isArray(groups))) return false;
  const names = groups?.[area];
  if (names != null && !Array.isArray(names)) return false;
  // A spelling variant must not create a second group or bypass an exclusion.
  const conflicts = name => name !== subcategory && normalize(name) === normalize(subcategory);
  return !groupNames(project, [], area).some(conflicts)
    && (scope.admin || !(collaborator.excludedSubcategories || []).some(key =>
      typeof key === 'string' && key.startsWith(area + '||') && conflicts(key.slice(area.length + 2))));
}

function createGroupPatch(project, { area, subcategory }, now) {
  const groups = project.areaExpenseSubcategories || {};
  return {
    areaExpenseSubcategories: { ...groups, [area]: [...(groups[area] || []), subcategory] },
    budgetRevision: FieldValue.increment(1), updatedAt: now,
  };
}

// Reconstruct the allocation from the actual peer documents, never from a client-supplied list.
// Only the private request records the full breakdown. Local logs must not disclose peer identities.
async function changeDistribution({ db, tx, actor, input, ids, choices, missingGroups, scopes, row, ref, original, version, collectionName, now }) {
  const source = input.projectId;
  const budget = collectionName === 'budgetItems';
  const share = original.shootShare;
  const cents = Math.round(original.total * 100);
  const description = original.description || '';
  const stale = () => fail('El gasto o su reparto cambió. Actualizá el proyecto y revisá la distribución.');
  if (!share || typeof original.total !== 'number' || !Number.isSafeInteger(cents) || cents < 1 ||
      typeof description !== 'string' || !Number.isSafeInteger(share.cents)) stale();
  const peerId = budget || share.distributed ? digest([source, collectionName, ref.id]) : ref.id;
  const others = ids.filter(id => id !== source);
  const snapshots = await tx.getAll(...others.map(id => root(db, id).collection('shootCosts').doc(peerId)));
  const before = new Map([[source, share.cents]]);
  for (const [i, snap] of snapshots.entries()) {
    if (!snap.exists) continue;
    const id = others[i];
    if (!choices.includes(id)) deny();
    const cost = snap.data();
    if (cost.source !== source || (cost.itemId || snap.id) !== ref.id ||
        (cost.collectionName || 'areaExpenses') !== collectionName || cost.area !== row.area ||
        (cost.subcategory || '') !== row.subcategory || cost.description !== description.trim() ||
        cost.totalCents !== cents || !Number.isSafeInteger(cost.cents) || cost.cents <= 0) stale();
    before.set(id, cost.cents);
  }
  const previous = ids.filter(id => before.get(id) > 0);
  // V2 included the zero-cost origin in the count for an exclusive peer.
  const legacyExclusive = share.distributed && share.cents === 0 && share.count === 2 && previous.length === 1;
  if ((!legacyExclusive && previous.length !== share.count) || (previous.length !== 1 && previous.length !== ids.length) ||
      share.cents < 0 || [...portions(previous, cents)].some(([id, value]) => before.get(id) !== value)) stale();
  const key = targets => allocationKey(ids, targets, row, description, cents, collectionName);
  const reserved = targets => db.doc('sharedShootOperations/' + key(targets));
  const old = await tx.get(reserved(previous));
  const matches = data => data?.source === source && data.itemId === ref.id &&
    (data.collectionName || 'areaExpenses') === collectionName;
  if (!matches(old.data()) || digest(old.data().targets || []) !== digest(previous)) stale();
  const currentDestination = previous.length === 1 ? previous[0] : 'all';
  const revision = digest([version, ids, ...snapshots.map(s => s.exists ? [s.updateTime.seconds, s.updateTime.nanoseconds] : null)]);
  if (input.action === 'shootOptions') {
    return { all: choices.length === ids.length, projects: choices.map(id => label(id, scopes.get(id).project)),
      version: revision, amountCents: cents, description, currentDestination };
  }
  if (input.action === 'editShootDescription') {
    const nextText = typeof input.description === 'string' ? input.description.trim() : '';
    if (!nextText || nextText.length > 4000) fail('Escribí una descripción de hasta 4000 caracteres.');
    if (!validId(input.operationId) || ![...before.keys()].every(id => choices.includes(id))) deny();
    const attempt = db.doc('sharedShootRequests/' + digest([actor.uid, input.operationId]));
    const retry = (await tx.get(attempt)).data();
    const signature = allocationKey(ids, previous, row, nextText, cents, collectionName);
    if (retry) {
      if (!matches(retry) || retry.action !== input.action || retry.version !== input.version ||
          retry.signature !== signature || nextText !== description) stale();
      return { source, itemId: ref.id, repeated: true };
    }
    if (input.version !== revision || nextText === description) stale();
    const reservation = db.doc('sharedShootOperations/' + signature);
    if (reservation.id !== old.id) {
      if ((await tx.get(reservation)).exists) fail('Ya hay un gasto con ese concepto e importe en el reparto.');
      tx.delete(old.ref);
      tx.create(reservation, { ...old.data(), signature });
    }
    const trace = { action: input.action, collectionName, itemId: ref.id, createdBy: actor.uid, createdAt: now };
    tx.create(attempt, { ...trace, source, signature, version: revision, before: description, after: nextText });
    tx.update(ref, { description: nextText, updatedAt: now });
    for (const id of before.keys()) {
      const project = root(db, id);
      if (id !== source) tx.update(project.collection('shootCosts').doc(peerId), { description: nextText });
      tx.update(project, { shootRevision: FieldValue.increment(1),
        ...(budget ? { budgetRevision: FieldValue.increment(1) } : {}) });
      tx.create(project.collection('activityLog').doc(), { ...trace, action: 'shoot_description_updated', ...row });
    }
    return { source, itemId: ref.id };
  }
  const targets = input.destination === 'all' ? ids : [input.destination];
  if (!targets.every(id => choices.includes(id)) || !validId(input.operationId)) deny();
  if (cents < targets.length || input.amountCents !== cents || input.description !== description.trim()) stale();
  const attempt = db.doc('sharedShootRequests/' + digest([actor.uid, input.operationId]));
  const retry = (await tx.get(attempt)).data();
  const signature = key(targets);
  if (retry) {
    if (!matches(retry) || retry.action !== input.action || retry.signature !== signature ||
        retry.version !== input.version || currentDestination !== input.destination ||
        !Object.keys(retry.before).every(id => choices.includes(id))) stale();
    return { source, itemId: ref.id, repeated: true };
  }
  if (input.version !== revision || currentDestination === input.destination) stale();
  const next = await tx.get(reserved(targets));
  // A prior individual entry can already hold its own exclusive reservation.
  if (next.exists && !matches(next.data())) fail('Ya hay otro gasto con ese concepto e importe en el destino.');
  const after = portions(targets, cents);
  if (!after.has(source)) after.set(source, 0);
  const affected = [...new Set([...before.keys(), ...after.keys()])];
  const marker = budget ? 'shootBudgetAreas' : 'shootAreas';
  const release = new Set();
  for (const id of affected) {
    if (!choices.includes(id)) deny();
    if (after.has(id)) continue;
    const project = root(db, id);
    const incoming = await tx.get(project.collection('shootCosts').where('area', '==', row.area).select('collectionName'));
    if (incoming.docs.some(doc => doc.id !== peerId &&
        (doc.data().collectionName || 'areaExpenses') === collectionName)) continue;
    const local = await tx.get(project.collection(collectionName).where('area', '==', row.area).select('shootShare'));
    if (!local.docs.some(doc => doc.data().shootShare)) release.add(id);
  }
  const trace = { source, itemId: ref.id, collectionName, createdBy: actor.uid, createdAt: now, signature };
  tx.create(attempt, { ...trace, action: input.action, version: revision,
    before: Object.fromEntries(before), after: Object.fromEntries(after) });
  tx.delete(old.ref);
  tx.set(next.ref, { ...trace, targets });
  tx.update(ref, { 'shootShare.cents': after.get(source), 'shootShare.count': targets.length, updatedAt: now });
  for (const id of affected) {
    const project = root(db, id);
    const local = after.get(id) || 0;
    const createGroup = local > 0 && missingGroups.has(id);
    tx.update(project, { shootRevision: FieldValue.increment(1),
      ...(createGroup ? createGroupPatch(scopes.get(id).project, row, now) : {}),
      ...(budget ? { budgetRevision: FieldValue.increment(1) } : {}),
      [marker]: release.has(id) ? FieldValue.arrayRemove(row.area) : FieldValue.arrayUnion(row.area) });
    if (id !== source) {
      const peer = project.collection('shootCosts').doc(peerId);
      if (local) tx.set(peer, { ...row, collectionName, source, itemId: ref.id, description: description.trim(),
        cents: local, totalCents: cents });
      else tx.delete(peer);
    }
    tx.create(project.collection('activityLog').doc(), { collectionName, action: 'shoot_cost_redistributed',
      ...(createGroup ? { subcategoryCreated: true } : {}),
      createdBy: actor.uid, createdAt: now, itemId: ref.id, previousAmount: (before.get(id) || 0) / 100,
      amount: local / 100, area: row.area, subcategory: row.subcategory });
  }
  return { itemId: ref.id, source };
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
  const editing = action === 'editShootDescription';
  const modifying = editing || action === 'redistributeShootExpense' || (action === 'shootOptions' && input.modify === true);
  const existingRow = modifying || distributing || (action === 'shootOptions' && input.itemId !== undefined);
  if (!['areaExpenses', 'budgetItems'].includes(collectionName) || budget && row.subcategory
    || existingRow && !validId(input.itemId)) deny();
  const configure = action === 'configureShoot';
  if (configure && (!current.globalAdmin || !Array.isArray(input.projectIds))) deny();
  if (!configure && (typeof row.area !== 'string' || !row.area.trim() || typeof row.subcategory !== 'string'
    || row.area.length > 160 || row.subcategory.length > 160 || row.subcategory !== row.subcategory.trim()
    || row.subcategory.includes('||') || !canUse(current, row))) deny();

  const transact = async tx => {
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
    const missingGroups = new Set();
    const choices = ids.filter(id => {
      const scope = scopes.get(id);
      if (!canUse(scope, row) || !compatible(own.project, scope.project)) return false;
      if (id === projectId || !row.subcategory || scope.project.areaExpenseSubcategories?.[row.area]?.includes(row.subcategory)) return true;
      if (!canCreateGroup(scope, row)) return false;
      missingGroups.add(id);
      return true;
    });
    const all = choices.length === ids.length;
    const correcting = action === 'correctShootExpense';
    const together = correcting || input.destination === 'all';
    if (!editing && action !== 'shootOptions' && (together ? !all : !choices.includes(input.destination))) deny();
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
      // A cost-only redistribution never edits the expense details or payment records.
      if ((!modifying || editing) && !own.admin && !canEditScopedExpensePayments(original, actor)) deny();
      if (original.economicNature === 'internal_estimate' || isInternalBudgetEstimate(original)
        || original.currency && original.currency !== 'ARS') fail('Sólo se pueden distribuir gastos reales en pesos.');
      version = digest([projectId, collectionName, ref.id, snapshot.updateTime.seconds, snapshot.updateTime.nanoseconds]);
    }
    if (modifying) return changeDistribution({ db, tx, actor, input, ids, choices, missingGroups, scopes, row, ref, original, version, collectionName, now });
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
    const keyFor = value => allocationKey(ids, targets, row, description, value, collectionName);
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
        || before.description !== description || before.shootShare.cents <= 0 || before.shootShare.count !== ids.length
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
      shootShare: { cents: split.get(source), count: targets.length, distributed: true }, updatedAt: now,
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
      const createGroup = missingGroups.has(id);
      if (shared || budget || createGroup) tx.update(project, {
        ...(createGroup ? createGroupPatch(scopes.get(id).project, row, now) : {}),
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
        ...(createGroup ? { subcategoryCreated: true } : {}),
        ...(correcting ? { previousAmount: portions(ids, input.previousCents).get(id) / 100 } : {}),
        collectionName, action: distributing ? 'shoot_existing_distributed' : correcting ? 'shoot_amount_corrected' : shared ? 'shoot_cost_allocated' : 'shoot_individual_expense', createdBy: actor.uid,
        createdAt: now, itemId: ref.id, amount: projectCents / 100, area: row.area, subcategory: row.subcategory,
      });
    }
    return { itemId: ref.id, source };
  };
  try {
    return await db.runTransaction(transact);
  } catch (error) {
    // A competing commit can close a query transaction without returning Firestore's retryable ABORTED code.
    // Replay once with the same request key and recheck all rights, version and reservations.
    if ((action !== 'redistributeShootExpense' && !editing) || error.code !== 3 || error.details !== 'Transaction is invalid or closed.') throw error;
    return db.runTransaction(transact);
  }
}
module.exports = { sharedShoot, peerCosts, portions };
