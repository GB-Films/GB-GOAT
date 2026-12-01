import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ProviderProjectList } from '../components/ProviderProjectList';
import { settledCashReceiptReferences } from '../components/SettledCashReceiptForm';
import { expensePayableEntries } from './expensePayees';
import { calculateProjectFinance } from './projectFinance';
import { providerExpenseLines } from './providerExpenseLines';

const payerId = 'payee-example';
const active = { id: 'project-example', name: 'Rodaje de prueba', activeAreas: ['Producción'] };
const budget = { ...active, activeAreas: [] };
const advance = (amount: number) => ({ method: 'tercero', amount, thirdPartyPayerId: payerId,
  thirdPartyPayerName: 'Persona de prueba', date: '2026-09-17' });
const doc = (path: string) => ({ path, fileName: path.split('/').at(-1) });
test('settled cash receipt selection preserves historical reimbursed references to five expenses from the recipient portfolio', () => {
  const amounts = [35416.64, 16900, 9700, 12800, 11700];
  const lines = amounts.flatMap((amount, index) => {
    const row = expense('settled-' + index, ['', payerId, payerId, 'different-supplier', 'different-supplier'][index], amount,
      [{ ...advance(amount), id: 'advance-' + index, reimbursedAmount: amount, reimbursements: [
        { id: 'refund-' + index, amount, cashAccount: 'general' },
        { id: 'already-grouped-' + index, amount, cashAccount: 'general', cashDeliveryId: 'example' },
      ] }]);
    return providerExpenseLines(row, { ...(index === 3 ? budget : active), id: 'project-' + [0, 1, 1, 2, 3][index] },
      index === 3 ? 'budgetItems' : 'areaExpenses', payerId);
  });
  assert.deepEqual(settledCashReceiptReferences(lines, payerId).map(row => row.reimbursementId), amounts.map((_, index) => 'refund-' + index));
});
function expense(id: string, providerId: string, total: number, paymentHistory: object[]) {
  return { id, providerId, providerName: 'Proveedor de prueba', total, paymentHistory, area: 'Producción',
    description: `Traslado ${id}`, invoice: doc(`${id}/factura.pdf`), otherReceipts: [doc(`${id}/ticket.pdf`)] };
}

test('two self-funded expenses retain one line each, the documents and the outstanding reimbursement', () => {
  const rows = [16900, 9700].map((amount, index) => expense(`viaje-${index + 1}`, payerId, amount,
    [{ ...advance(amount), receipt: doc(`viaje-${index + 1}/adelanto.pdf`) }]));
  const lines = rows.flatMap(row => providerExpenseLines(row, active, 'areaExpenses', payerId));
  assert.equal(lines.length, 2);
  assert.deepEqual(lines.map(({ total, paid, debt }) => [total, paid, debt]), [[16900, 0, 16900], [9700, 0, 9700]]);
  assert.deepEqual(lines.map(line => line.invoiceDocuments.length), [1, 1]);
  assert.deepEqual(lines.map(line => line.otherReceiptDocuments.length), [1, 1]);
  assert.deepEqual(lines.map(line => line.paymentReceiptDocuments[0]?.path), ['viaje-1/adelanto.pdf', 'viaje-2/adelanto.pdf']);
  assert.deepEqual(lines.map(line => line.payments[0]?.kind), ['advance', 'advance']);
  assert.deepEqual(rows.flatMap(row => expensePayableEntries(row as Parameters<typeof expensePayableEntries>[0]))
    .map(({ total, paid, debt }) => [total, paid, debt]), [[16900, 0, 16900], [9700, 0, 9700]]);
  const finance = calculateProjectFinance(active, [], rows);
  assert.deepEqual([finance.spent, finance.paid, finance.debt], [26600, 0, 26600]);
  const html = renderToStaticMarkup(createElement(ProviderProjectList, { lines, initialProjectId: active.id, projects: [
    { id: active.id, name: active.name, total: finance.spent, paid: finance.paid, debt: finance.debt, invoices: 2, receipts: 4 },
  ] }));
  assert.match(html, /2 mov\./);
  assert.match(html, /Adelanto del proveedor/);
  assert.match(html, /Devuelto \$0/);
  assert.match(html, /\$26\.600/);
  assert.doesNotMatch(html, /4 mov\.|\$53\.200/);
});

test('partial refunds and payments by other people preserve each creditor and the original history', () => {
  const receipt = doc('reintegros/devolucion.pdf');
  const payments = [
    { id: 'company', amount: 10 },
    { id: 'self', ...advance(40), reimbursements: [{ id: 'partial', amount: 15, receipt }] },
    { id: 'other', ...advance(30), thirdPartyPayerId: 'another-payer' },
  ];
  const row = expense('mixed', payerId, 100, payments);
  const [supplier] = providerExpenseLines(row, active, 'areaExpenses', payerId);
  assert.deepEqual([supplier.total, supplier.paid, supplier.debt], [100, 55, 45]);
  assert.deepEqual('ownAdvance' in supplier && supplier.ownAdvance, { advanced: 40, reimbursed: 15, pending: 25 });
  assert.deepEqual('invoicePayment' in supplier && supplier.invoicePayment, { total: 100, paid: 80, debt: 20 });
  assert.deepEqual(supplier.payments.map(({ kind, amount }) => [kind, amount]), [[undefined, 10], ['advance', 40], ['reimbursement', 15], [undefined, 30]]);
  assert.deepEqual(supplier.paymentReceiptDocuments.map(file => file.path), [receipt.path]);
  const [other] = providerExpenseLines(row, active, 'areaExpenses', 'another-payer');
  assert.deepEqual([other.total, other.paid, other.debt], [30, 0, 30]);
  const payable = expensePayableEntries(row as Parameters<typeof expensePayableEntries>[0]);
  assert.deepEqual(payable.map(({ providerId, debt, onlyReimbursement }) => [providerId, debt, onlyReimbursement]),
    [[payerId, 45, false], ['another-payer', 30, true]]);
  const finance = calculateProjectFinance(active, [], [row]);
  assert.deepEqual([finance.spent, finance.paid, finance.debt], [100, 25, 75]);
  assert.equal(row.paymentHistory, payments);
});

test('the separate Samsung, Stella and unassigned advances are preserved, including legacy amounts', () => {
  const cases = [
    { project: active, collection: 'areaExpenses', row: expense('samsung', 'other-supplier', 11700, [advance(11700)]) },
    { project: budget, collection: 'budgetItems', row: expense('stella', 'other-supplier', 12800, [advance(12800)]) },
    { project: active, collection: 'areaExpenses', row: expense('unassigned', '', 35416.64, [advance(35416.64)]) },
  ] as const;
  for (const { project, collection, row } of cases) {
    const lines = providerExpenseLines(row, project, collection, payerId);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].source, 'Reintegro a tercero');
    assert.deepEqual([lines[0].paid, lines[0].debt], [0, row.total]);
    assert.equal(lines[0].invoiceDocuments.length, 0);
  }
  const legacy = expense('old', payerId, 100, [null!, { ...advance(100), amount: '100.00', reimbursedAmount: '29.50' }]);
  const [row] = providerExpenseLines(legacy, active, 'areaExpenses', payerId);
  assert.deepEqual([row.paid, row.debt, row.payments.length], [29.5, 70.5, 1]);
  const current = expense('new', payerId, 100, [{ ...advance(100), reimbursedAmount: 29.5, reimbursements: [] }]);
  const [currentRow] = providerExpenseLines(current, active, 'areaExpenses', payerId);
  assert.deepEqual([currentRow.paid, currentRow.debt], [0, 100], 'the recorded entries prevail when a history exists');
  assert.equal(providerExpenseLines(legacy, active, 'budgetItems', payerId).length, 0, 'the budget mirror remains excluded');
});
