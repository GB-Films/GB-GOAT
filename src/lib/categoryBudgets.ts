import { expenseCost, shootCosts } from './shootCosts';
import { effectiveBudgetEstimates } from './internalBudgetEstimate';

export function categoryBudgetMap(project: any): Record<string, number> {
  const entries = project?.categoryBudgets;
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) return {};
  return Object.fromEntries(Object.entries(entries).filter((entry): entry is [string, number] => Boolean(entry[0]) && validCategoryBudget(entry[1])));
}

export function validCategoryBudget(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    && Number.isSafeInteger(Math.round(value * 100));
}

export function directCategoryBudget(project: any, area: string): number | null {
  const entries = categoryBudgetMap(project);
  return Object.hasOwn(entries, area) ? entries[area] : null;
}

// An explicit allocation replaces the estimate for that category, never its expenses.
export function resolveCategoryBudget(project: any, area: string, detailedTotal: number): number {
  return directCategoryBudget(project, area) ?? detailedTotal;
}

function localBudget(project: any, items: any[]) {
  return effectiveBudgetEstimates([...items, ...shootCosts(project, 'budgetItems')
    .map(row => ({ area: row.area, total: row.amount }))]);
}

export function getCategoryBudget(project: any, items: any[], area: string): number {
  return resolveCategoryBudget(project, area, localBudget(project, items)
    .filter(item => item.area === area).reduce((sum, item) => sum + expenseCost(item), 0));
}

export function getAssignedBudgetTotal(project: any, items: any[], areas?: string[]): number {
  const direct = categoryBudgetMap(project);
  const totals = new Map<string, number>();
  for (const item of localBudget(project, items)) {
    if (item.area) totals.set(item.area, (totals.get(item.area) || 0) + expenseCost(item));
  }
  const categories = areas || [...new Set([...totals.keys(), ...Object.keys(direct)])];
  return categories.reduce((sum, area) => sum + (Object.hasOwn(direct, area) ? direct[area] : totals.get(area) || 0), 0);
}

export function renamedCategoryBudgets(project: any, from: string, to: string) {
  const entries = categoryBudgetMap(project);
  return Object.fromEntries(Object.entries(entries).map(([area, amount]) => [area === from ? to : area, amount]));
}

export function removedCategoryBudgets(project: any, area: string) {
  const entries = categoryBudgetMap(project); delete entries[area]; return entries;
}

export function categoryBudgetExportRows(project: any) {
  return Object.entries(categoryBudgetMap(project)).map(([area, amount]) => ({
    Tipo: 'Asignación global', Area: area, 'Presupuesto asignado': amount,
  }));
}
