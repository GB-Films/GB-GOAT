import { Check, CircleDashed, CircleAlert, CircleDot, Clock3 } from 'lucide-react';
import { getExpenseInvoices } from '../../lib/invoices';
import { getPaymentTotal } from '../../lib/projectFinance';
import { isInternalBudgetEstimate } from '../../lib/internalBudgetEstimate';
import { moneyCents } from '../../lib/sharedAllocations';
import { sharedInvoiceReferences } from '../../lib/sharedExpenseInvoices';
import { arcaStatus } from '../../lib/arcaReview';
import { invoicePdfStatus } from './InvoicePdfStatus';

const states = {
  paid: ['Pagado', Check],
  partial: ['Parcial', CircleDot],
  pending: ['Pendiente', Clock3],
  empty: ['Sin monto', CircleDashed],
  estimate: ['Estimación', CircleDashed],
} as const;

export function expensePaymentState(item: any, paid = getPaymentTotal(item)): keyof typeof states {
  if (isInternalBudgetEstimate(item)) return 'estimate';
  const total = moneyCents(item.total);
  const paidCents = moneyCents(paid);
  if (total <= 0 && paidCents <= 0) return 'empty';
  if (item.paid === true || paidCents >= total) return 'paid';
  return paidCents > 0 ? 'partial' : 'pending';
}

export function ExpensePayment({ item, disabled, onClick }: { item: any; disabled: boolean; onClick: () => void }) {
  const state = expensePaymentState(item);
  if (state === 'estimate') return <span className="text-xs text-slate-500">Estimación</span>;
  if (disabled) return <span className="text-xs text-slate-500" title="Pagos no disponibles en esta vista">—</span>;
  const [label, Icon] = states[state];
  return <button type="button" className="expense-payment" data-state={state} onClick={onClick}
    title="Ver pagos y comprobantes" aria-label={label + ' · Ver pagos y comprobantes'}>
    <Icon size={14} aria-hidden="true" />{label}
  </button>;
}

export function invoiceWarning(item: any) {
  const statuses = getExpenseInvoices(item).map(invoice => invoicePdfStatus(item, invoice));
  const arca = (item.invoicePdfChecks || []).filter((check: any) => check.providerId === (item.providerId || '') &&
    (check.shared ? sharedInvoiceReferences(item).some(f => f.id === check.id) : statuses.some(s => s?.check === check)))
    .map((check: any) => arcaStatus(check.arca, check.issuer === 'third_party'))
    .reduce((top: ReturnType<typeof arcaStatus>, status: ReturnType<typeof arcaStatus>) =>
      status && status.priority > (top?.priority ?? 0) ? status : top, null);
  if (arca?.rejected) return arca.label;
  if (statuses.some(status => status?.tone === 'error')) return 'Revisar datos fiscales';
  if (statuses.some(status => status?.rowAmount)) return 'Importe distinto';
  if (arca) return arca.label;
  return statuses.some(status => status?.tone === 'review') ? 'Revisar factura' : '';
}

export function InvoiceNotice({ item }: { item: any }) {
  const warning = invoiceWarning(item);
  return warning ? <span className="expense-warning"><CircleAlert size={13} aria-hidden="true" />{warning}</span> : null;
}

const filters = {
  all: 'Todos', pending: 'Por pagar', paid: 'Pagados', review: 'Revisar factura', missing: 'Sin factura',
};
export type ExpenseFilter = keyof typeof filters;
export function matchesExpenseFilter(item: any, filter: ExpenseFilter, canViewPayments = true) {
  if (filter === 'all') return true;
  if (isInternalBudgetEstimate(item)) return false;
  if (filter === 'review') return Boolean(invoiceWarning(item));
  if (filter === 'missing') return !getExpenseInvoices(item).length && !sharedInvoiceReferences(item).length;
  if (!canViewPayments) return false;
  const state = expensePaymentState(item);
  return filter === 'paid' ? state === 'paid' : state === 'pending' || state === 'partial';
}

export function ExpenseFilters({ value, onChange, payments = true }: {
  value: ExpenseFilter; onChange: (next: ExpenseFilter) => void; payments?: boolean;
}) {
  return <div role="group" aria-label="Filtrar gastos" className="expense-filters">
    {(Object.keys(filters) as ExpenseFilter[]).map(key =>
      !payments && (key === 'pending' || key === 'paid') ? null :
      <button type="button" key={key} aria-pressed={key === value}
        onClick={event => {
          event.currentTarget.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
          onChange(key === value ? 'all' : key);
        }}>{filters[key]}</button>)}
  </div>;
}
