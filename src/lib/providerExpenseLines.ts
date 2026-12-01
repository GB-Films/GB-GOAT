import { expensePayees } from './expensePayees';
import { isInternalBudgetEstimate } from './internalBudgetEstimate';
import { getProviderExpenseDocuments } from './providerDocuments';
import { isThirdPartyPayment } from './reimbursements';

const paymentLine = (payment: any, id: string | number, kind?: 'advance' | 'reimbursement') => ({
  id,
  amount: Number(payment.amount) || 0,
  detail: payment.detail || '',
  date: payment.date || '',
  loadedBy: payment.createdByName || payment.paidByName || payment.createdByEmail || payment.paidByEmail || '',
  kind,
  ...(payment.cashDeliveryId ? { cashDeliveryId: payment.cashDeliveryId } : {}),
});

export function providerExpenseLines(
  item: any,
  project: { id: string; name?: string; activeAreas?: string[] },
  collectionName: 'budgetItems' | 'areaExpenses',
  providerId: string,
) {
  const source = collectionName === 'budgetItems' ? 'Presupuesto Principal' : 'Gestion por Areas';
  const activeAreas = Array.isArray(project.activeAreas) ? project.activeAreas : [];
  if (isInternalBudgetEstimate(item) || (collectionName === 'budgetItems') === activeAreas.includes(item.area)) return [];
  const history = Array.isArray(item.paymentHistory) ? item.paymentHistory : [];
  if (item.providerId !== providerId && !history.some(payment =>
    isThirdPartyPayment(payment) && payment.thirdPartyPayerId === providerId)) return [];

  const finance = expensePayees(item);
  const id = `${project.id}-${source}-${item.id}`;
  const base = { projectId: project.id, projectName: project.name || 'Sin nombre',
    area: item.area || 'Sin area', paymentDate: item.paymentDate || '' };
  const reimbursements = finance.otherAdvances.filter(({ payment }) => payment.thirdPartyPayerId === providerId)
    .map(({ payment, index, advanced, reimbursed, pending }) => ({
      ...base,
      id: `${id}-reintegro-${payment.id || index}`,
      source: 'Reintegro a tercero',
      ...(payment.id ? { reimbursementTarget: { itemId: item.id, collectionName, paymentId: payment.id } } : {}),
      description: `Reintegro por ${item.description || 'gasto'}`,
      total: advanced / 100, paid: reimbursed / 100, debt: pending / 100,
      payments: (Array.isArray(payment.reimbursements) ? payment.reimbursements : [])
        .flatMap((entry, refundIndex) => entry ? [paymentLine(entry, entry.id || refundIndex, 'reimbursement')] : []),
      invoiceDocuments: [], otherReceiptDocuments: [],
      paymentReceiptDocuments: getProviderExpenseDocuments({ paymentHistory: payment.reimbursements }).paymentReceiptDocuments,
    }));
  if (item.providerId !== providerId) return reimbursements;

  const payments = history.flatMap((payment: any, index: number) => {
    if (!payment) return [];
    const paymentId = payment.id || index;
    if (!isThirdPartyPayment(payment) || payment.thirdPartyPayerId !== providerId) return [paymentLine(payment, paymentId)];
    return [
      paymentLine(payment, paymentId, 'advance'),
      ...(Array.isArray(payment.reimbursements) ? payment.reimbursements : []).flatMap((entry: any, refundIndex: number) =>
        entry ? [paymentLine(entry, `${paymentId}-reintegro-${entry.id || refundIndex}`, 'reimbursement')] : []),
    ];
  });
  return [...reimbursements, {
    ...base, id, item, source, expenseId: item.id, collectionName,
    description: item.description || 'Sin descripcion',
    total: finance.total, paid: finance.paid, debt: finance.debt,
    invoicePayment: finance.settlement, ownAdvance: finance.ownAdvance,
    payments, ...getProviderExpenseDocuments(item),
  }];
}
