'use strict';
const { isInternalBudgetEstimate } = require('./internalBudgetEstimate');

const amount = value => Number(value) || 0;
const cents = value => Math.round(amount(value) * 100);
const list = value => Array.isArray(value) ? value : [];

// Administrative indicators only. Do not persist or return any expense, provider or file.
function summarize(project, budget, expenses) {
  const totals = new Map(), estimates = new Map();
  const projectedBudget = list(project.shootCosts).filter(cost => cost.collectionName === 'budgetItems')
    .map(cost => ({ area: cost.area, total: cost.cents / 100 }));
  for (const row of [...budget, ...projectedBudget]) {
    if (!row.area) continue;
    const target = isInternalBudgetEstimate(row) ? estimates : totals;
    target.set(row.area, (target.get(row.area) || 0) + (row.shootShare ? row.shootShare.cents / 100 : amount(row.total)));
  }
  for (const [area, estimate] of estimates) totals.set(area, estimate);
  for (const [area, n] of Object.entries(Array.isArray(project.categoryBudgets) ? {} : project.categoryBudgets || {})) {
    if (area && Number.isFinite(n) && n >= 0 && Number.isSafeInteger(cents(n))) totals.set(area, n);
  }
  const committedBudget = [...totals.values()].reduce((a, b) => a + b, 0);
  let spent = list(project.shootCosts).reduce((sum, cost) => sum + cost.cents / 100, 0), debt = 0;
  for (const row of [...expenses, ...budget.filter(row => !list(project.activeAreas).includes(row.area))]) {
    if (isInternalBudgetEstimate(row)) continue;
    spent += row.shootShare ? row.shootShare.cents / 100 : amount(row.total);
    let paid = 0, advances = 0;
    for (const p of list(row.paymentHistory)) {
      paid += amount(p?.amount);
      if (p?.method !== 'tercero') continue;
      const reimbursed = Array.isArray(p.reimbursements)
        ? p.reimbursements.reduce((sum, r) => sum + cents(r?.amount), 0) : Math.max(0, cents(p.reimbursedAmount));
      advances += Math.max(0, cents(p.amount) - reimbursed);
    }
    debt += Math.max(0, amount(row.total) - paid) + advances / 100;
  }
  return { committedBudget, spent, debt };
}

function createDashboardTotals(db, now = Date.now) {
  const { HttpsError } = require('firebase-functions/v2/https');
  const { projectFinanceAccess } = require('./projectFinanceAccess');
  // A bounded process-local cache, never an authorization cache. An explicit refresh bypasses it.
  const cache = new Map();
  async function read(actor, projectId, force) {
    const { project, globalAdmin } = await projectFinanceAccess({ db, actor, projectId });
    if (!globalAdmin) throw new HttpsError('permission-denied', 'Acceso restringido.');
    const signal = await db.doc('projectViewSignals/' + projectId).get();
    const key = JSON.stringify([signal.updateTime?.seconds, signal.updateTime?.nanoseconds,
      project.shootRevision, project.activeAreas, project.categoryBudgets]);
    const previous = cache.get(projectId);
    if (!force && previous?.key === key && now() < previous.expires) return previous.totals;
    const expires = now() + 60_000;
    const lines = async collection => (await db.collection('projects/' + projectId + '/' + collection)
      .select('shootShare', 'area', 'providerId', 'economicNature', 'total', 'paymentHistory').get()).docs.map(row => row.data());
    const shootCosts = project.shootRevision ? (await db.collection('projects/' + projectId + '/shootCosts').select('cents', 'collectionName', 'area').get()).docs.map(doc => doc.data()) : [];
    const totals = summarize({ ...project, shootCosts }, ...await Promise.all([lines('budgetItems'), lines('areaExpenses')]));
    if (cache.size >= 256) cache.delete(cache.keys().next().value);
    cache.set(projectId, { key, totals, expires });
    return totals;
  }
  return async (actor, input) => {
    const ids = input.projectIds;
    if (!Array.isArray(ids) || !ids.length || ids.length > 50 || ids.some(id => typeof id !== 'string' || !/^[\w-]{1,160}$/.test(id)))
      throw new HttpsError('invalid-argument', 'Proyectos inválidos.');
    const queue = [...new Set(ids)], results = [];
    await Promise.all(Array.from({ length: Math.min(6, queue.length) }, async () => {
      while (queue.length) {
        const projectId = queue.shift();
        try { results.push({ projectId, ...await read(actor, projectId, input.refresh === true) }); }
        catch { results.push({ projectId, unavailable: true }); }
      }
    }));
    return { results };
  };
}
module.exports = { summarize, createDashboardTotals };
