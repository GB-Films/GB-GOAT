import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { projectRefresh } from './projectRefresh';
import { calculateProjectFinance } from './projectFinance';
import { BANI_PROVIDER_ID } from './internalBudgetEstimate';

const { summarize } = createRequire(import.meta.url)('../../functions/dashboardTotals.js');

test('dashboard matches project totals including allocations, internal estimates and partial reimbursements', () => {
  const estimated = { area: 'A', providerId: BANI_PROVIDER_ID, economicNature: 'internal_estimate', total: 83 };
  const budget = [estimated, { area: 'A', total: 15 }, { area: 'B', total: 10 }, { area: 'C', total: 30 }];
  const expenses = [estimated, { area: 'B', total: 100, paymentHistory: [
    { amount: 20.25, method: 'tercero', reimbursements: [{ amount: 3.02 }] },
    { amount: 10.45, method: 'tercero', reimbursedAmount: 2.55 },
    { amount: 12, method: 'transferencia' },
  ] }, { total: 23, paymentHistory: [{amount: 30}] }];
  for (const project of [{}, { activeAreas: ['B'] }, { activeAreas: ['A', 'B'], categoryBudgets: { A: 0, B: 20, D: 42, E: -1 } }]) {
    const { spent, committedBudget, debt } = calculateProjectFinance(project, budget, expenses);
    assert.deepEqual(summarize(project, budget, expenses), { spent, committedBudget, debt });
  }
});

test('scope changes during a request force one more read and stopped views do not refresh', async () => {
  let calls = 0;
  const task = projectRefresh(async () => { calls++; }, () => false);
  task.accessChanged();
  task.accessChanged();
  task.accessChanged();
  assert.equal(calls, 1);
  await Promise.resolve();
  assert.equal(calls, 2);
  task.stop();
  task.accessChanged();
  assert.equal(calls, 2);
});

test('refresh batches bursts, skips hidden views and has a visible fallback', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let calls = 0, visible = true;
  const task = projectRefresh(async () => { calls++; }, () => visible);
  task.invalidate();
  t.mock.timers.tick(150);
  task.invalidate();
  t.mock.timers.tick(70);
  await Promise.resolve();
  assert.equal(calls, 1);
  t.mock.timers.tick(119999);
  assert.equal(calls, 1);
  t.mock.timers.tick(1);
  await Promise.resolve();
  assert.equal(calls, 2);
  visible = false;
  task.invalidate();
  t.mock.timers.tick(220);
  assert.equal(calls, 2);
  task.stop();
});
