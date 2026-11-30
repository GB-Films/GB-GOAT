import { getItemTotal, getPaymentTotal } from './projectFinance';
import { getRecordedReimbursedCents, isThirdPartyPayment, type ThirdPartyPayment } from './reimbursements';

type ExpensePayment = ThirdPartyPayment & { date?: unknown };
type ExpenseWithPayments = { total?: number; providerId?: string; paymentHistory?: ExpensePayment[] };
const moneyCents = (amount: unknown) => Math.round((Number(amount) || 0) * 100);

export function expensePayees(item: ExpenseWithPayments) {
  const total = getItemTotal(item);
  const settled = moneyCents(getPaymentTotal(item));
  const supplierDebt = Math.max(0, moneyCents(total) - settled);
  const history = Array.isArray(item.paymentHistory) ? item.paymentHistory : [];
  const advances = history.flatMap((payment, index) => {
    if (!isThirdPartyPayment(payment)) return [];
    const advanced = moneyCents(payment.amount);
    const reimbursed = getRecordedReimbursedCents(payment);
    return [{
      payment, index, advanced, reimbursed, pending: Math.max(0, advanced - reimbursed),
      isSupplier: Boolean(item.providerId && payment.thirdPartyPayerId === item.providerId),
    }];
  });
  const own = advances.filter(advance => advance.isSupplier);
  const ownTotals = own.reduce((sum, entry) => ({
    advanced: sum.advanced + entry.advanced, reimbursed: sum.reimbursed + entry.reimbursed, pending: sum.pending + entry.pending,
  }), { advanced: 0, reimbursed: 0, pending: 0 });
  return {
    total,
    paid: (settled - ownTotals.advanced + ownTotals.reimbursed) / 100,
    debt: (supplierDebt + ownTotals.pending) / 100,
    settlement: { total, paid: settled / 100, debt: supplierDebt / 100 },
    ownAdvance: own.length ? { advanced: ownTotals.advanced / 100, reimbursed: ownTotals.reimbursed / 100, pending: ownTotals.pending / 100 } : undefined,
    otherAdvances: advances.filter(advance => !advance.isSupplier),
    reimbursementDate: own.find(advance => advance.pending > 0)?.payment.date,
  };
}

export function expensePayableEntries(item: ExpenseWithPayments & {
  id: string; description?: string; providerName?: string; paymentDate?: unknown;
}) {
  const payees = expensePayees(item);
  const description = item.description || 'Gasto';
  const hasOwnReimbursement = Boolean(payees.ownAdvance?.pending);
  return [{
    id: item.id, providerId: item.providerId, providerName: item.providerName,
    description: hasOwnReimbursement ? `${description} · Incluye reintegro al proveedor` : description,
    total: payees.total, paid: payees.paid, debt: payees.debt,
    paymentDate: item.paymentDate || (hasOwnReimbursement && !payees.settlement.debt ? payees.reimbursementDate : undefined),
    onlyReimbursement: false,
  }, ...payees.otherAdvances.map(({ payment, index, advanced, reimbursed, pending }) => ({
    id: `${item.id}-reintegro-${payment.id || index}`,
    providerId: payment.thirdPartyPayerId, providerName: payment.thirdPartyPayerName || 'Persona sin identificar',
    description: `Reintegro por ${description}`,
    total: advanced / 100, paid: reimbursed / 100, debt: pending / 100,
    paymentDate: payment.date, onlyReimbursement: true,
  }))];
}
