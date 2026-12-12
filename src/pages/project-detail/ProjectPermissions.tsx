import { useState, type ComponentProps } from 'react';
import { ChevronDown } from 'lucide-react';
import { PersonAvatar } from '../../components/PersonAvatar';
import { ProjectScopePermissions } from '../../components/ProjectScopePermissions';
import { asStringArray, canViewProjectSubcategory, hasFullProjectAreaAccess } from '../../lib/projectAccess';
import type { Collaborator } from './types';

type Scope = Pick<ComponentProps<typeof ProjectScopePermissions>, 'areas' | 'subcategories'>;
type Props = Scope & {
  people: Collaborator[];
  activeAreas: string[];
  tabs: { id: string; label: string }[];
  roles: Collaborator['role'][];
  labels: Record<Collaborator['role'], string>;
  manageRoles: boolean;
  canAssign: boolean;
  onUpdate: (person: Collaborator, changes: Partial<Collaborator>) => Promise<void>;
  onRole: (person: Collaborator, role: Collaborator['role']) => Promise<void>;
  onRemove: (person: Collaborator) => Promise<void>;
};

function describeAccess(person: Collaborator, activeAreas: string[], options: Scope['subcategories']) {
  if (person.role === 'admin') return 'Acceso completo al proyecto';
  if (!asStringArray(person.allowedTabs).includes('areas')) return 'Sin pestaña de áreas';
  const assigned = new Set(asStringArray(person.allowedCategories));
  const visible = new Set(activeAreas.filter(area => assigned.has(area)));
  for (const option of options) {
    if (canViewProjectSubcategory(false, person, option.area, option.subcategory)) visible.add(option.area);
  }
  if (!visible.size) return 'Sin áreas activas asignadas';
  const areas = [...visible].map(area => hasFullProjectAreaAccess(false, person, area) ? area : area + ' (parcial)');
  const mode = person.canEditBudgetAreas ? 'Edición' : 'Solo lectura';
  return mode + ' · ' + areas.slice(0, 2).join(', ') + (areas.length > 2 ? ' +' + (areas.length - 2) : '');
}

export function ProjectPermissions({ people, activeAreas, areas, subcategories, tabs, roles, labels, manageRoles, canAssign, onUpdate, onRole, onRemove }: Props) {
  const [expanded, setExpanded] = useState('');
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const term = people.length > 5 ? query.trim().toLowerCase() : '';
  const matches = people.filter(person => [person.displayName, person.email].some(value => value?.toLowerCase().includes(term)));
  const run = async (action: () => Promise<void>) => {
    if (saving) return;
    setSaving(true);
    try { await action(); } finally { setSaving(false); }
  };

  return <div className="space-y-2 text-sm text-slate-900">
    {people.length > 5 && <input type="search" aria-label="Buscar por nombre o correo" placeholder="Buscar por nombre o correo"
      value={query} onChange={event => setQuery(event.target.value)} className="min-h-11 w-full rounded-lg border border-slate-200 px-3 text-base sm:text-sm" />}
    {!matches.length && <p className="py-4 text-center text-slate-600">{term ? 'Sin coincidencias.' : 'No hay personas con permisos para mostrar.'}</p>}
    {matches.map(person => {
      const open = expanded === person.email;
      const allowedTabs = asStringArray(person.allowedTabs);
      const editable = manageRoles || (canAssign && person.scopeEditable);
      const update = (changes: Partial<Collaborator>) => run(() => onUpdate(person, changes));
      return <section key={person.email} className="rounded-xl border border-slate-200">
        <button type="button" aria-expanded={open} onClick={() => setExpanded(open ? '' : person.email)}
          className="flex w-full min-w-0 items-center gap-3 rounded-xl p-3 text-left hover:bg-slate-50">
          <PersonAvatar name={person.displayName || person.email} photo={person.photoURL} />
          <span className="grid min-w-0 flex-1 gap-1 sm:grid-cols-2 sm:items-center">
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <b className="block">{person.displayName || person.email}</b>
              {person.displayName && <span className="block text-xs text-slate-600">{person.email}</span>}
            </span>
            <span className="text-xs text-slate-600 [overflow-wrap:anywhere]">
              <span className="block font-semibold text-slate-900">{labels[person.role]}</span>
              {describeAccess(person, activeAreas, subcategories)}
            </span>
          </span>
          <ChevronDown className={open ? 'h-5 w-5 rotate-180' : 'h-5 w-5'} />
        </button>
        {open && <fieldset disabled={saving} aria-busy={saving} className="min-w-0 space-y-4 rounded-b-xl border-t border-slate-200 bg-slate-50 p-3">
          {manageRoles && <div className="flex flex-wrap items-center gap-2">
            <label className="flex flex-wrap items-center gap-2 font-semibold">Rol en el proyecto
              <select value={person.role} className="min-h-11 max-w-full rounded-lg border border-slate-200 bg-white px-2 text-base sm:text-sm"
                onChange={event => { const role = event.target.value as Collaborator['role']; if (role !== person.role) void run(() => onRole(person, role)); }}>
                {roles.map(role => <option key={role} value={role}>{labels[role]}</option>)}
              </select>
            </label>
            <p className="text-xs text-slate-600">Cambiar el rol restablece los permisos predeterminados del rol.</p>
          </div>}
          {person.role !== 'admin' && <>
            {manageRoles && <div>
              <h3 className="mb-2 font-semibold">Pestañas visibles</h3>
              <div className="flex flex-wrap gap-2">{tabs.map(tab => {
                const enabled = allowedTabs.includes(tab.id);
                return <button type="button" key={tab.id} aria-pressed={enabled}
                  onClick={() => update({ allowedTabs: enabled ? allowedTabs.filter(id => id !== tab.id) : [...allowedTabs, tab.id] })}
                  className="min-h-11 rounded-lg border border-slate-200 bg-white px-3 font-medium aria-pressed:border-blue-700 aria-pressed:bg-blue-700 aria-pressed:text-white">
                  {tab.label}
                </button>;
              })}</div>
              <div className="mt-2 flex flex-wrap gap-x-5">
                <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={!!person.canEditBudgetAreas}
                  onChange={event => update({ canEditBudgetAreas: event.target.checked })} />Editar áreas asignadas</label>
                <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={!!person.canViewBudgetTotals}
                  onChange={event => update({ canViewBudgetTotals: event.target.checked })} />Ver totales del presupuesto</label>
              </div>
            </div>}
            {!allowedTabs.includes('areas') && <p className="text-sm text-amber-900">El acceso a las áreas asignadas requiere la pestaña Áreas.</p>}
            <fieldset disabled={!editable} className="min-w-0 space-y-3">
              <ProjectScopePermissions access={person} areas={areas} subcategories={subcategories} onChange={update} />
            </fieldset>
          </>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span role="status" className="text-xs text-slate-600">{saving ? 'Guardando…' : editable ? 'Los cambios se guardan al elegirlos.' : 'Solo consulta'}</span>
            {manageRoles && <button type="button" className="min-h-11 px-2 font-semibold text-rose-700 hover:underline" onClick={() => run(() => onRemove(person))}>Quitar acceso</button>}
          </div>
        </fieldset>}
      </section>;
    })}
  </div>;
}
