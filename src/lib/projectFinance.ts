import { resolveResultIncidences } from './resultIncidences';
import { getCompanyPaid, getItemReimbursementBalance } from './reimbursements';
import { isInternalBudgetEstimate } from './internalBudgetEstimate';
import { categoryBudgetMap, getCategoryBudget, getAssignedBudgetTotal } from './categoryBudgets';

export type ProjectExpenseCollection = 'budgetItems' | 'areaExpenses';
export type ProjectExpenseSource = 'budget' | 'area';

export type ProjectExpenseEntry<T = any> = {
  item: T;
  collectionName: ProjectExpenseCollection;
  source: ProjectExpenseSource;
};

export const getItemTotal = (item: any) => Number(item?.total) || 0;

import { expenseCost, incomingCost, shootCosts } from './shootCosts';
export { expenseCost, incomingCost, shootCosts, type ShootCost } from './shootCosts';

export const getPaymentTotal = (item: any) => {
  const history = Array.isArray(item?.paymentHistory) ? item.paymentHistory : [];
  return history.reduce((total: number, payment: any) => total + (Number(payment?.amount) || 0), 0);
};

export const getItemProviderDebt = (item: any) => isInternalBudgetEstimate(item) ? 0 : Math.max(0, getItemTotal(item) - getPaymentTotal(item));

export const getItemDebt = (item: any) => isInternalBudgetEstimate(item) ? 0 : getItemProviderDebt(item) + getItemReimbursementBalance(item);

export const getStandaloneBudgetItems = <T extends { area?: string }>(project: any, budgetItems: T[]) => {
  const activeAreas = Array.isArray(project?.activeAreas) ? project.activeAreas : [];
  return budgetItems.filter((item) => !activeAreas.includes(item.area) && !isInternalBudgetEstimate(item));
};

export const getProjectExpenseEntries = <T extends { area?: string }>(
  project: any,
  budgetItems: T[],
  areaExpenses: T[],
): Array<ProjectExpenseEntry<T>> => [
  ...areaExpenses.filter(item => !isInternalBudgetEstimate(item)).map((item) => ({ item, collectionName: 'areaExpenses' as const, source: 'area' as const })),
  ...getStandaloneBudgetItems(project, budgetItems)
    .map((item) => ({ item, collectionName: 'budgetItems' as const, source: 'budget' as const })),
];

// Shared standalone lines are real costs, even when the category has a separate spending cap.
export function sharedBudgetSpent(project: any, items: any[], area: string) {
  const incoming = incomingCost(project, area, 'budgetItems');
  if (!incoming && !items.some(item => item.area === area && item.shootShare)) return 0;
  return items.filter(item => item.area === area && !isInternalBudgetEstimate(item))
    .reduce((total, item) => total + expenseCost(item), incoming);
}

// A line explicitly assigned 100% elsewhere is a known zero, not an unused budget.
export function useAssignedEstimate(area: string, actual: number, budget: any[], expenses: any[]) {
  if (budget.some(item => item.area === area && isInternalBudgetEstimate(item))) return true;
  const allocatedAway = (item: any) => item.area === area && item.shootShare?.cents === 0;
  return actual === 0 && !budget.some(allocatedAway) && !expenses.some(allocatedAway);
}

export const calculateProjectResult = (project: any, budgetItems: any[], areaExpenses: any[]) => {
  const configuredCategories = Array.isArray(project?.categories) ? project.categories : [];
  const categories = Array.from(new Set([
    ...configuredCategories,
    ...shootCosts(project).map(row => row.area),
    ...shootCosts(project, 'budgetItems').map(row => row.area),
    ...budgetItems.map((item) => item?.area).filter(Boolean),
    ...areaExpenses.map((item) => item?.area).filter(Boolean),
    ...Object.keys(categoryBudgetMap(project)),
  ]));
  const categoryTotals = categories
    .map((area) => {
      const assigned = getCategoryBudget(project, budgetItems, area);
      const actual = areaExpenses
        .filter(item => !isInternalBudgetEstimate(item))
        .filter((item) => item?.area === area)
        .reduce((total, item) => total + expenseCost(item), incomingCost(project, area) + sharedBudgetSpent(project, budgetItems, area));
      return { area, total: useAssignedEstimate(area, actual, budgetItems, areaExpenses) ? assigned : actual };
    })
    .filter((item) => item.total > 0);

  const saleValue = Number(project?.budgetTotal) || 0;
  const directCostTotal = categoryTotals.reduce((total, item) => total + item.total, 0);
  const resultIncidences = resolveResultIncidences(project?.resultIncidences);
  const expenseIncidencePercent = Object.entries(resultIncidences)
    .filter(([incidenceId]) => incidenceId !== 'margen')
    .reduce((total, [, value]) => total + (Number(value) || 0), 0);
  const expenseIncidenceTotal = saleValue * (expenseIncidencePercent / 100);
  const marginIncidencePercent = Number(resultIncidences.margen) || 0;
  const marginIncidence = saleValue * (marginIncidencePercent / 100);
  const totalCost = directCostTotal + expenseIncidenceTotal;
  const estimatedMargin = saleValue - totalCost;
  const margin = estimatedMargin + marginIncidence;
  const marginPercent = saleValue > 0 ? (margin / saleValue) * 100 : 0;

  return {
    saleValue,
    categoryTotals,
    directCostTotal,
    expenseIncidencePercent,
    expenseIncidenceTotal,
    marginIncidencePercent,
    marginIncidence,
    totalCost,
    estimatedMargin,
    margin,
    marginPercent,
  };
};
export function operatingBudget(project: any, committedBudget: number) {
  const pendingUsdBudget = project?.controlTotalContractCurrency === 'USD' && Number(project?.budgetTotal) === 0;
  return pendingUsdBudget || Number(project?.crmProjectImportVersion) > 0 ? Number(project?.budgetTotal) || 0 : Number(project?.budgetTotal) || committedBudget;
}
export const calculateProjectFinance = (project: any, budgetItems: any[], areaExpenses: any[]) => {
  const committedBudget = getAssignedBudgetTotal(project, budgetItems);
  const budgetTotal = operatingBudget(project, committedBudget);
  const entries = getProjectExpenseEntries(project, budgetItems, areaExpenses);
  const spent = entries.reduce((total, entry) => total + expenseCost(entry.item), incomingCost(project) + incomingCost(project, undefined, 'budgetItems'));
  const paid = entries.reduce((total, entry) => total + getCompanyPaid(entry.item), 0);
  const debt = entries.reduce((total, entry) => total + getItemDebt(entry.item), 0);
  const reimbursementDebt = entries.reduce((total, entry) => total + getItemReimbursementBalance(entry.item), 0);
  const usagePercent = budgetTotal > 0 ? (spent / budgetTotal) * 100 : 0;
  const margin = budgetTotal - spent;
  const marginPercent = budgetTotal > 0 ? (margin / budgetTotal) * 100 : 0;

  return {
    budgetTotal,
    committedBudget,
    spent,
    paid,
    debt,
    reimbursementDebt,
    usagePercent,
    margin,
    marginPercent,
    overBudget: Math.max(0, spent - budgetTotal),
    unpaidLines: entries.filter((entry) => getItemDebt(entry.item) > 0.01).length,
    entries,
  };
};
