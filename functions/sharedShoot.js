'use strict';
const { HttpsError } = require('firebase-functions/v2/https');
const { FieldValue } = require('firebase-admin/firestore');
const { createHash } = require('node:crypto');
const { projectFinanceAccess } = require('./projectFinanceAccess');
const { canReadTab, canReadExpense, canEditAreaExpense, deny } = require('./projectReadScope');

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
    if (!canReadExpense(access, 'areaExpenses', cost)) continue;
    const local = { id: doc.id, area: cost.area, subcategory: cost.subcategory, amount: cost.cents / 100 };
    if (!sources.has(cost.source)) sources.set(cost.source, await optionalAccess(db, access.actor, cost.source));
    const source = sources.get(cost.source);
    if (source && canReadTab(source, 'areas') && canReadExpense(source, 'areaExpenses', cost)) {
      Object.assign(local, { source: label(cost.source, source.project), total: cost.totalCents / 100, description: cost.description });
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
  const configure = action === 'configureShoot';
  if (configure && (!current.globalAdmin || !Array.isArray(input.projectIds))) deny();
  if (!configure && (typeof row.area !== 'string' || !row.area.trim() || typeof row.subcategory !== 'string'
    || row.area.length > 160 || row.subcategory.length > 160 || row.subcategory !== row.subcategory.trim()
    || row.subcategory.includes('||') || !editable(current, row))) deny();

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
    if (!editable(own, row)) deny();
    if (row.subcategory && !own.project.areaExpenseSubcategories?.[row.area]?.includes(row.subcategory)) {
      const matches = await tx.get(root(db, projectId).collection('areaExpenses').where('area', '==', row.area).where('subcategory', '==', row.subcategory).limit(1));
      if (matches.empty) fail('La subcategoría cambió. Actualizá el proyecto.');
    }
    const choices = ids.filter(id => {
      const scope = scopes.get(id);
      return editable(scope, row) && compatible(own.project, scope.project)
        && (id === projectId || !row.subcategory || scope.project.areaExpenseSubcategories?.[row.area]?.includes(row.subcategory));
    });
    const all = choices.length === ids.length;
    if (action === 'shootOptions') return { all, projects: choices.map(id => label(id, scopes.get(id).project)) };

    const correcting = action === 'correctShootExpense';
    const shared = correcting || input.destination === 'all';
    if (shared ? !all : !choices.includes(input.destination)) deny();
    const source = shared ? projectId : input.destination;
    const targets = shared ? ids : [source];
    const description = typeof input.description === 'string' ? input.description.trim() : '';
    const cents = input.amountCents;
    if (!description || description.length > 300 || !Number.isSafeInteger(cents) || cents < targets.length
      || cents > 1e12 || !validId(input.operationId)) fail('Revisá el concepto y el monto total en pesos.');
    // The same physical expense submitted from either project competes on a single reservation.
    const signature = digest([ids, targets, row.area, row.subcategory, normalize(description), cents]);
    const reservation = db.doc('sharedShootOperations/' + signature);
    const attempt = db.doc('sharedShootRequests/' + digest([actor.uid, input.operationId]));
    const [existing, retry] = await tx.getAll(reservation, attempt);
    if (retry.exists) {
      if (retry.data().signature !== signature || retry.data().source !== source || retry.data().action !== action
        || correcting && retry.data().itemId !== input.itemId) fail('El intento corresponde a otro gasto.');
      return { itemId: retry.data().itemId, source, repeated: true };
    }
    if (existing.exists) {
      const prior = existing.data();
      const expense = await tx.get(root(db, prior.source).collection('areaExpenses').doc(prior.itemId));
      if (shared || expense.exists && expense.data().total === cents / 100 && normalize(expense.data().description) === normalize(description)) {
        fail('Ya se registró este importe y concepto. Revisá el gasto o diferenciá el concepto si es otro.');
      }
    }
    if (correcting && !validId(input.itemId)) deny();
    const expenses = root(db, source).collection('areaExpenses');
    const ref = correcting ? expenses.doc(input.itemId) : expenses.doc();
    const split = portions(targets, cents);
    const amount = cents / 100;
    const trace = { source, itemId: ref.id, signature, createdBy: actor.uid, createdAt: now };
    if (correcting) {
      const before = (await tx.get(ref)).data();
      if (!before?.shootShare || before.area !== row.area || before.subcategory !== row.subcategory
        || before.description !== description || before.shootShare.count !== ids.length
        || Math.round(before.total * 100) !== input.previousCents) fail('El gasto cambió. Actualizá la página.');
      if (before.paid || before.paymentLocked || before.invoice || before.thirdPartyPayoutRequired
        || ['paymentHistory', 'invoices', 'sharedInvoices', 'sharedReceipts', 'sharedPaymentIds',
          'sharedPaymentRecords', 'otherReceipts'].some(key => before[key]?.length)) {
        fail('El importe ya tiene pagos, documentos o autorizaciones vinculadas.');
      }
      const peers = await tx.getAll(...ids.filter(id => id !== source).map(id => root(db, id).collection('shootCosts').doc(ref.id)));
      if (peers.some(doc => doc.data()?.source !== source || doc.data()?.totalCents !== input.previousCents)) {
        fail('El reparto requiere revisión de administración.');
      }
      const oldKey = digest([ids, targets, row.area, row.subcategory, normalize(description), input.previousCents]);
      const old = db.doc('sharedShootOperations/' + oldKey);
      if ((await tx.get(old)).data()?.itemId !== ref.id) fail('El gasto ya fue modificado.');
      tx.delete(old);
    }
    tx.create(attempt, { ...trace, action });
    tx.set(reservation, { ...trace, targets });
    if (correcting) tx.update(ref, { total: amount, unitPrice: amount, 'shootShare.cents': split.get(source), updatedAt: now });
    else tx.create(ref, {
      ...row, projectId: source, description, unit: 'Unidad', quantity: 1, unitPrice: amount, total: amount,
      providerId: '', providerName: '', order: Date.now(), createdBy: actor.uid, createdByEmail: actor.email,
      paymentHistory: [], paymentLocked: false, paymentAuthorIds: [], updatedAt: now, createdAt: now,
      ...(shared ? { shootShare: { cents: split.get(source), count: ids.length } } : {}),
    });
    for (const id of targets) {
      const project = root(db, id);
      const projectCents = split.get(id);
      if (shared) tx.update(project, { shootRevision: FieldValue.increment(1), shootAreas: FieldValue.arrayUnion(row.area) });
      if (id !== source) tx.set(project.collection('shootCosts').doc(ref.id), {
        ...row, source, description, cents: projectCents, totalCents: cents,
      });
      tx.create(project.collection('activityLog').doc(), {
        ...(correcting ? { previousAmount: portions(ids, input.previousCents).get(id) / 100 } : {}),
        action: correcting ? 'shoot_amount_corrected' : shared ? 'shoot_cost_allocated' : 'shoot_individual_expense', createdBy: actor.uid,
        createdAt: now, itemId: ref.id, amount: projectCents / 100, area: row.area, subcategory: row.subcategory,
      });
    }
    return { itemId: ref.id, source };
  });
}
module.exports = { sharedShoot, peerCosts, portions };
