import { normalizeSearchText } from './identity';

export function localPostArea(area: string) {
  return /^(?:post|pos)[\s-]*produccion\b|^post$/i.test(normalizeSearchText(area));
}

// Match the shared-shoot lifecycle. Leave unknown states to the server.
export function canStartLocalPost(project: { status?: string; archived?: boolean; archivedAt?: unknown; closed?: boolean; closedAt?: unknown }, area: string) {
  return localPostArea(area) && !project.archived && !project.archivedAt && !project.closed && !project.closedAt
    && ['presupuesto', 'aprobado', 'pre produccion', 'rodaje', 'post'].includes(normalizeSearchText(project.status));
}

export function hasOnlyLocalDestination(projectId: string, videos: { id: string }[] | undefined, all: boolean) {
  return !all && videos?.length === 1 && videos[0].id === projectId;
}

// A listener can publish the canonical document before the write promise resolves.
export function appendCreatedExpense<T extends { id: string }>(rows: T[], created: T): T[] {
  return rows.some(row => row.id === created.id) ? rows : [...rows, created];
}

export function shouldRefreshAfterShootSave(isAdmin: boolean, area?: string) {
  return !isAdmin || !area;
}

export function newerShootRevision(last: number, next: unknown) {
  return typeof next === 'number' && next > last;
}
