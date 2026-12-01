import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { cashMovementOptions, prioritizeAssignedCashBox, resolvePaymentCashBoxChoice } from './cashBoxDefaults';
import { buildPaymentCashBoxOptions } from './cashBoxes';
import { PaymentModal } from '../pages/project-detail/PaymentModal';
import type { Payment } from '../pages/project-detail/types';
import { CashMovementDialog } from '../pages/project-detail/CashMovementDialog';
import { canEditExistingPayment } from './projectAccess';

const email = 'tomas@granberta.com';
const options = buildPaymentCashBoxOptions({ isProjectAdmin: true, hasPersonalCashBox: true, personalBalance: 0, currentUserEmail: email, currentUserName: 'Persona de prueba' });
test('payments prefer the actor’s assigned box, including zero balance, and retain an explicit General choice', () => {
  const generalFirst = [...options].reverse();
  assert.equal(prioritizeAssignedCashBox(generalFirst, email)[0].id, 'personal');
  assert.equal(generalFirst[0].id, 'general', 'ordering does not mutate the incoming options');
  assert.equal(resolvePaymentCashBoxChoice(generalFirst, email), 'personal');
  assert.equal(resolvePaymentCashBoxChoice(options, email, 'general'), 'general');
  assert.equal(resolvePaymentCashBoxChoice(options.map(box => ({ ...box, balance: 100 })), email, 'general'), 'general');
});
test('an automatic General default gives way to assigned cash when it loads; an explicit choice is preserved', () => {
  const initial = options.filter(box => box.id === 'general');
  assert.equal(resolvePaymentCashBoxChoice(initial, email), 'general');
  assert.equal(resolvePaymentCashBoxChoice(options, email), 'personal');
  assert.equal(resolvePaymentCashBoxChoice(options, email, 'general'), 'general');
  assert.equal(resolvePaymentCashBoxChoice([], email), '');
  assert.equal(resolvePaymentCashBoxChoice(initial, email, 'personal'), 'general', 'removed/unavailable options cannot remain selected');
});
test('a collaborator with assigned cash can make personal handovers and returns without access to General', () => {
  const ownOnly = buildPaymentCashBoxOptions({ isProjectAdmin: true, hasPersonalCashBox: true, personalBalance: 20, currentUserEmail: 'other@example.test', currentUserName: 'Otra persona' });
  assert.equal(resolvePaymentCashBoxChoice(ownOnly, 'other@example.test', 'general'), 'personal');
  assert.deepEqual(cashMovementOptions({ hasAssignedCashBox: true, canDeliver: false, canTransfer: true, canReturn: true }).map(row => row.kind), ['transferencia', 'devolucion']);
  assert.deepEqual(cashMovementOptions({ hasAssignedCashBox: false, canDeliver: false, canTransfer: false, canReturn: false }), []);
});
test('a General return can be registered without choosing a person; a personal delivery needs a recipient', () => {
  const options = ['Tomás', 'Agustín', 'Guido'].map((displayName, index) => ({ displayName, email: `recipient-${index}@example.test` }));
  const props = { kind: 'devolucion' as const, onKindChange() {}, onClose() {}, canDeliver: false, canTransfer: true, canReturn: true,
    recipients: [], recipientEmail: '', onRecipientChange() {}, availableBalance: 64100,
    ownName: 'Productor ficticio', defaultDate: '2026-11-25', busy: false, onSubmit() {} };
  const populated = renderToStaticMarkup(createElement(CashMovementDialog, props));
  assert.doesNotMatch(populated, /name="toUserEmail"|type="submit" disabled/);
  for (const person of options) assert.match(populated, new RegExp(person.displayName));
  assert.match(populated, /El importe queda reservado/);
  const loading = renderToStaticMarkup(createElement(CashMovementDialog, { ...props, kind: 'transferencia', recipientsLoading: true }));
  assert.match(loading, /Buscando destinatarios/);
  assert.match(loading, /type="submit" disabled/);
  const failed = renderToStaticMarkup(createElement(CashMovementDialog, { ...props, kind: 'transferencia', recipientsError: 'Probá de nuevo.' }));
  assert.match(failed, /role="alert"[^>]*>Probá de nuevo/);
});
test('movement creation and its selector share the assigned-cash-first order, with General still selectable', () => {
  const access = { hasAssignedCashBox: true, canDeliver: true, canTransfer: true, canReturn: true };
  const choices = cashMovementOptions(access);
  assert.deepEqual(choices.map(row => row.kind), ['transferencia', 'entrega', 'devolucion']);
  assert.equal(cashMovementOptions({ ...access, hasAssignedCashBox: false, canReturn: false })[0].kind, 'entrega');
  const html = renderToStaticMarkup(createElement(CashMovementDialog, { ...access, kind: choices[0].kind, onKindChange() {}, onClose() {}, recipients: [{ email: 'recipient@example.test' }], recipientEmail: 'recipient@example.test', onRecipientChange() {}, availableBalance: 20, currentBalance: 1750.5, ownName: 'Persona de prueba', defaultDate: '2026-11-11', busy: false, onSubmit() {} }));
  const select = html.match(/<select[^>]*id="cash-movement-kind"[\s\S]*?<\/select>/)![0];
  assert.match(select, /<option value="transferencia" selected="">/);
  assert(select.indexOf('value="transferencia"') < select.indexOf('value="entrega"'));
  assert.match(select, /Entregar a otra persona del proyecto \(saldo \$1\.750,5\)/);
  assert.match(html, /max="20"/, 'displaying the ledger balance preserves the lower available transfer limit');
});
function paymentHtml(actorEmail = email) {
  return renderToStaticMarkup(createElement(PaymentModal, {
    projectId: 'project-example', item: { id: 'expense', description: 'Gasto ficticio', total: 10, paymentHistory: [] },
    isOpen: true, canManagePayments: true, cashBoxOptions: [...options].reverse().map(box => ({ ...box, ownerEmail: actorEmail })),
    paymentType: 'areaExpenses', isDeletingPayment: null, currentUserEmail: actorEmail,
    onClose() {}, onPaymentStateChange() {}, onDeletePayment: async () => {},
  }));
}
test('the payment form selects personal cash and lists it before General without enabling cash use automatically', () => {
  const html = paymentHtml();
  const select = html.match(/<select[^>]*name="cashBoxId"[\s\S]*?<\/select>/)![0];
  assert.match(select, /<option value="personal" selected="">/);
  assert(select.indexOf('value="personal"') < select.indexOf('value="general"'));
  assert.match(select, /Caja asignada a Persona de prueba \(disponible \$0\)/);
  assert.doesNotMatch(html.match(/<input[^>]*name="useCashBox"[^>]*>/)![0], /checked/);
  assert.doesNotMatch(paymentHtml('other@example.test').match(/<select[^>]*name="cashBoxId"[\s\S]*?<\/select>/)![0], /value="general"/);
});

test('the payment history offers both actions for each method, with or without an attachment', () => {
  const own: Payment = { id: 'payment-example', amount: 40000, date: '2026-11-16', detail: '', type: 'total',
    createdBy: 'editor', createdByEmail: 'editor@example.test', correctionVersion: 'a'.repeat(64) };
  const receipt = { fileName: 'pago.pdf', originalFileName: 'pago.pdf', url: 'https://example.test/pago.pdf',
    path: 'pago.pdf', contentType: 'application/pdf', size: 42, uploadedAt: '2026-11-16', uploadedBy: 'editor@example.test' };
  const render = (payment: Payment, permitted = true) => renderToStaticMarkup(createElement(PaymentModal, {
    projectId: 'project-example', item: { id: 'expense', total: 40000, paymentHistory: [payment], createdBy: 'another-user' },
    isOpen: true, canManagePayments: permitted, canCorrectOwnPayments: permitted, cashBoxOptions: [],
    canEditPaymentRecord: record => permitted && canEditExistingPayment(false, record, 'editor', 'editor@example.test'),
    paymentType: 'areaExpenses', isDeletingPayment: null, currentUserEmail: 'editor@example.test',
    onClose() {}, onPaymentStateChange() {}, onDeletePayment: async () => {},
  }));
  const methods: Partial<Payment>[] = [
    { method: 'otro', paidByEmail: 'legacy-payer@example.test' },
    { method: 'caja_efectivo', cashAccount: 'personal', cashMovementId: 'own-cash', paidByEmail: 'editor@example.test' },
    { method: 'tercero', thirdPartyPayerId: 'payer-example', thirdPartyPayerName: 'Pagador de prueba' },
  ];
  for (const method of methods) {
    for (const proof of [null, receipt]) {
      const html = render({ ...own, ...method, receipt: proof });
      assert.match(html, />Editar<\/button>/);
      assert.match(html, /Eliminar mi pago/);
      assert.equal(html.includes('Ver comprobante'), Boolean(proof));
    }
  }
  for (const html of [render({ ...own, createdBy: 'another-user' }), render(own, false)]) {
    assert.doesNotMatch(html, /Eliminar mi pago|>Editar<\/button>/);
  }
  assert.doesNotMatch(render({ ...own, method: 'caja_efectivo' }), /Eliminar mi pago/);
  assert.doesNotMatch(render({ ...own, ...methods[2], reimbursedAmount: 50 }), /Eliminar mi pago/);
});
