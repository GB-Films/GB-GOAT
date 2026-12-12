import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ExpenseFilters, ExpensePayment, expensePaymentState, invoiceWarning, matchesExpenseFilter } from '../pages/project-detail/ExpenseView';
import { BANI_PROVIDER_ID } from './internalBudgetEstimate';
import { expenseGroupCollapsed } from './expenseSearchView';

test('same payment labels for cards and rows, including cents and unpriced drafts', () => {
  assert.equal(expensePaymentState({ total: 0, paid: true }), 'empty');
  assert.equal(matchesExpenseFilter({ total: 0 }, 'pending'), false);
  assert.equal(expensePaymentState({ total: 100 }), 'pending');
  assert.equal(expensePaymentState({ total: 100, paid: true }), 'paid');
  const partial = { total: 100, paymentHistory: [{ amount: 99.99 }] };
  assert.equal(expensePaymentState(partial), 'partial');
  assert.ok(matchesExpenseFilter(partial, 'pending'));
  assert.equal(expensePaymentState({ total: 0.3, paymentHistory: [{ amount: 0.1 }, { amount: 0.2 }] }), 'paid');
});

test('review is independent of payment, stale checks and provider changes', () => {
  const row = { total: 121, paid: true, providerId: 'a', invoice: { id: 'i', path: 'i.pdf' },
    invoicePdfChecks: [{ id: 'i', providerId: 'a', issues: [], netCents: 10000 }] };
  assert.ok(matchesExpenseFilter(row, 'paid'));
  assert.ok(matchesExpenseFilter(row, 'review'));
  assert.equal(invoiceWarning(row), 'Importe distinto');
  assert.equal(matchesExpenseFilter({ ...row, total: 100 }, 'review'), false);
  assert.equal(matchesExpenseFilter({ ...row, providerId: 'b' }, 'review'), false);
  assert.equal(matchesExpenseFilter({ ...row, invoice: undefined }, 'review'), false);
  assert.equal(matchesExpenseFilter(row, 'missing'), false);
  assert.equal(matchesExpenseFilter({ sharedInvoices: [{ id: 'doc' }] }, 'missing'), false);
  assert.equal(matchesExpenseFilter({ otherReceipts: [{ id: 'x' }] }, 'missing'), true);
});

test('estimates and hidden payments never appear as debts, no disabled controls leak status', () => {
  const estimate = { providerId: BANI_PROVIDER_ID, economicNature: 'internal_estimate', total: 12 };
  assert.equal(expensePaymentState(estimate), 'estimate');
  assert.equal(matchesExpenseFilter(estimate, 'pending'), false);
  assert.equal(matchesExpenseFilter(estimate, 'missing'), false);
  const item = { total: 12, paid: true };
  assert.equal(matchesExpenseFilter(item, 'paid', false), false);
  assert.equal(matchesExpenseFilter({ total: 12 }, 'pending', false), false);
  assert.doesNotMatch(renderToStaticMarkup(createElement(ExpensePayment, { item, disabled: true, onClick() {} })), /button|Pagado/);
  assert.doesNotMatch(renderToStaticMarkup(createElement(ExpenseFilters, { payments: false, value: 'all', onChange() {} })), /Por pagar|Pagados/);
  assert.equal(expenseGroupCollapsed(true, '', true), false);
  assert.equal(expenseGroupCollapsed(true, '', false), true);
});
