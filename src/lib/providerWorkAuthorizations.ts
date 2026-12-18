export type ProviderWorkScope = { projectId: string; collectionName: string; itemId: string; providerId: string };
export type WorkAuthorization = {
  id: string; status: string; valid: boolean; effectiveRoles: string[]; canDownload?: boolean; signedByEmail?: string; signedAt?: string;
  effectiveWorkKeys?: string[]; supersededWorkKeys?: string[];
  content: { validity?: string; expiresOn?: string; workKeys?: string[]; party: Record<string, string> };
};
export const isCurrentPayoutAuthorization = (a: WorkAuthorization) => a.valid && a.effectiveRoles.includes('invoice') && a.effectiveRoles.includes('payment');
type AuthorizationAllocation = { projectId: string; collectionName: string; itemId: string };
const workKey = (row: AuthorizationAllocation) => `${row.projectId}/${row.collectionName}/${row.itemId}`;
export const authorizationCoversWork = (a: WorkAuthorization, row: AuthorizationAllocation) =>
  (a.effectiveWorkKeys || a.content.workKeys || []).includes(workKey(row));
export const authorizationCoversLine = (a: WorkAuthorization, line: { projectId: string; collectionName: string; expenseId: string }) =>
  authorizationCoversWork(a, { projectId: line.projectId, collectionName: line.collectionName, itemId: line.expenseId });

export const authorizationWorkNames = (a: WorkAuthorization, lines: any[]) => lines.filter(line =>
  (a.valid && a.effectiveWorkKeys ? a.effectiveWorkKeys : a.content.workKeys)?.includes(workKey({ ...line, itemId: line.expenseId })))
  .map(line => `${line.projectName} · ${line.description}`);
