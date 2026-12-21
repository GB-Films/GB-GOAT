import type { PortalDeclaration } from './providerDeclarationUi';
import type { ThirdPartyDetails } from './thirdPartyDefaults';

type Work = { key: string; projectName?: string; description?: string; thirdPartyAuthorizationLocked?: boolean };
export function isCurrentPermission(d: PortalDeclaration) {
  return d.kind === 'third_party' && d.status === 'active' && d.thirdPartyCurrent !== false
    && (d.effectiveWorkKeys === undefined || d.effectiveWorkKeys.length > 0);
}

export function permissionWorks(d: PortalDeclaration, works: Work[] = []) {
  const details: Work[] = d.content?.workDetails || [];
  const keys: string[] = isCurrentPermission(d) && d.effectiveWorkKeys
    ? d.effectiveWorkKeys : d.content?.workKeys ?? details.map(w => w.key);
  return [...new Set(keys)].map(key => {
    const saved = details.find(w => w.key === key);
    const current = works.find(w => w.key === key);
    return { key, project: current?.projectName || saved?.projectName || 'Proyecto sin nombre',
      description: current?.description || saved?.description || 'Trabajo sin descripción',
      locked: !!current?.thirdPartyAuthorizationLocked };
  });
}

export function portalPermissions(declarations: PortalDeclaration[], works: Work[]) {
  return declarations.filter(d => d.kind === 'third_party' && (isCurrentPermission(d)
    || ['pending_review', 'pending_signature', 'preparing'].includes(d.status))).map(d => ({
      id: d.id, status: d.status, party: (d.content?.party || {}) as ThirdPartyDetails,
      works: permissionWorks(d, works), issue: d.applicationIssue,
    })).sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active'));
}

export type Permission = ReturnType<typeof portalPermissions>[number];
const digits = (s?: string) => (s || '').replace(/\D/g, '');
export function samePayee(a: ThirdPartyDetails, b: ThirdPartyDetails) {
  if (!digits(a.cuit) || digits(a.cuit) !== digits(b.cuit)) return false;
  if (digits(a.cbu) || digits(b.cbu)) return digits(a.cbu) === digits(b.cbu);
  return !!a.alias && a.alias.trim().toLowerCase() === b.alias?.trim().toLowerCase();
}

export function maskedAccount(party: ThirdPartyDetails) {
  const cbu = digits(party.cbu);
  if (cbu.length >= 4) return 'CBU/CVU •••• ' + cbu.slice(-4);
  return party.alias ? 'Alias ••••' + (party.alias.length > 4 ? party.alias.slice(-3) : '') : 'Cuenta sin datos';
}
