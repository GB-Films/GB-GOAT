export type ShootCost = {
  id: string; collectionName?: 'budgetItems' | 'areaExpenses'; area: string; subcategory: string; amount: number;
  description?: string; sourceItemId?: string; source?: { id: string; name: string }; total?: number;
};

export const expenseCost = (row: any) => row?.shootShare ? row.shootShare.cents / 100 : Number(row?.total) || 0;

// Legacy shares are area expenses. Never add a budget allocation to area actuals.
export function shootCosts(project: any, collectionName: 'budgetItems' | 'areaExpenses' = 'areaExpenses'): ShootCost[] {
  if (!project?.shootRevision || !Array.isArray(project.shootCosts)) return [];
  return project.shootCosts.filter((row: ShootCost) => (row.collectionName ?? 'areaExpenses') === collectionName);
}
export function incomingCost(project: any, area?: string, collectionName: 'budgetItems' | 'areaExpenses' = 'areaExpenses') {
  return shootCosts(project, collectionName).reduce((sum, row) => !area || row.area === area ? sum + row.amount : sum, 0);
}
