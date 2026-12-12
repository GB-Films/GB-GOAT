import { canViewProjectSubcategory, hasFullProjectAreaAccess, asStringArray, areaFromSubcategoryKey, toggleProjectAreaAccess, toggleProjectSubcategoryAccess, type ProjectAccess } from '../lib/projectAccess';

export function ProjectScopePermissions({ access, areas, subcategories, onChange }: { access: ProjectAccess; areas: string[];
  subcategories: { key: string; area: string; subcategory: string; budget: number }[];
  onChange: (update: { allowedCategories: string[]; allowedSubcategories: string[]; excludedSubcategories: string[] }) => void }) {
  const admin = access.role === 'admin';
  const chip = 'min-h-11 max-w-full rounded-lg border px-3 py-2 text-sm font-medium [overflow-wrap:anywhere] transition-colors disabled:cursor-default';
  return <>
    <div><div className="mb-2 text-sm font-semibold text-slate-900">Áreas</div><div className="flex flex-wrap gap-1.5">
      {areas.map(area => { const enabled = admin || asStringArray(access.allowedCategories).includes(area), partial = enabled
          ? !hasFullProjectAreaAccess(admin, access, area)
          : subcategories.some(item => item.area === area && canViewProjectSubcategory(false, access, area, item.subcategory));
        return <button type="button" key={area} disabled={admin} title={enabled ? "Quitar toda el área" : "Incluir toda el área"} aria-pressed={partial ? 'mixed' : enabled} onClick={() => onChange(toggleProjectAreaAccess(access, area))}
          className={`${chip} ${partial ? 'border-amber-400 bg-amber-100 text-amber-950' : enabled ? 'border-blue-700 bg-blue-700 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-blue-700'}`}>
          {area}{partial ? ' · Parcial' : ''}
        </button>;
      })}
    </div></div>
    {!!subcategories.length && <details><summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-slate-900">Subcategorías ({subcategories.length})</summary>
      <p className="mb-2 text-xs text-slate-500">Elegí subcategorías individuales o quitá las que quieras excluir de un área.</p>
      <div className="flex flex-wrap gap-1.5">{subcategories.map(option => {
        const enabled = canViewProjectSubcategory(admin, access, option.area, option.subcategory);
        const excluded = !admin && asStringArray(access.excludedSubcategories).includes(option.key)
          && asStringArray(access.allowedCategories).includes(areaFromSubcategoryKey(option.key));
        return <button type="button" key={option.key} disabled={admin} aria-pressed={enabled}
          aria-label={`${option.area} / ${option.subcategory}: ${excluded ? 'excluida' : enabled ? 'incluida' : 'sin acceso'}`}
          onClick={() => onChange(toggleProjectSubcategoryAccess(access, option.area, option.subcategory))}
          className={`${chip} ${excluded ? 'border-amber-400 bg-amber-100 text-amber-950' : enabled ? 'border-blue-700 bg-blue-700 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-blue-700'}`}>
          {option.area} / {option.subcategory}{excluded ? ' · Excluida' : ''}{option.budget > 0 ? ` · $${option.budget.toLocaleString()}` : ''}
        </button>;
      })}</div>
    </details>}
    {admin && <p className="text-xs text-slate-500 lg:col-span-2">Un administrador de proyecto tiene acceso completo.</p>}
  </>;
}
