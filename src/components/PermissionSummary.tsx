import { CheckCircle2, Clock3, Landmark, PencilLine, Plus } from 'lucide-react';
import { maskedAccount, type Permission } from '../lib/thirdPartyPermissions';

export function PermissionSummary({ permissions, onEdit, onRevoke, onDocuments, busy }: {
  permissions: Permission[]; onEdit: (permission?: Permission) => void; busy: boolean;
  onRevoke?: (id: string) => void; onDocuments?: () => void;
}) {
  return <section aria-label="Autorizaciones a terceros" className="space-y-3">
    {!permissions.length && <p className="text-sm text-slate-600">No tenés permisos vigentes. Si otra persona va a facturar y cobrar por vos, elegí los trabajos y firmá la autorización.</p>}
    {permissions.map(p => {
      const active = p.status === 'active';
      const signed = p.status === 'pending_review';
      const name = p.party.name || 'Tercero';
      return <article key={p.id} className="overflow-hidden rounded-xl border border-slate-200 bg-white text-sm">
        <div className={active ? 'bg-emerald-50 px-3 py-2.5 text-emerald-900' : 'bg-amber-50 px-3 py-2.5 text-amber-950'}>
          <h3 className="flex items-center gap-1.5 font-semibold">
            {active ? <CheckCircle2 size={17} aria-hidden /> : <Clock3 size={17} aria-hidden />}
            {active ? 'Autorización vigente' : p.issue ? 'Requiere atención' : signed ? 'Firmada · falta aplicar' : p.status === 'preparing' ? 'En preparación' : 'Falta tu firma'}
          </h3>
          <p className="mt-0.5 text-xs">{active ? 'No tenés que volver a firmar por estos trabajos.' : p.issue || (signed ? 'Tu firma está guardada. Completá el trámite en Documentos.' : 'Este permiso todavía no está vigente.')}</p>
        </div>
        <div className="space-y-2 px-3 py-3">
          <p className="break-words text-slate-600">{active ? 'Factura y cobra' : 'Tercero propuesto'}<strong className="block text-base text-slate-950">{name}</strong></p>
          <p className="flex items-center gap-1.5 text-xs tabular-nums text-slate-600"><Landmark size={14} aria-hidden />{maskedAccount(p.party)}</p>
          <ul className="divide-y divide-slate-100 border-t border-slate-100">
            {p.works.map(w => <li key={w.key} className="grid gap-0.5 break-words py-2 last:pb-0 sm:grid-cols-[1fr_2fr] sm:gap-3">
              <strong className="font-semibold text-slate-900">{w.project}</strong>
              <span className="text-slate-600">{w.description}{w.locked && <span className="block text-xs font-medium text-slate-500">Pago registrado · sin cambios</span>}</span>
            </li>)}
          </ul>
        </div>
        <div className="flex flex-wrap items-center gap-1 border-t border-slate-100 bg-slate-50 px-2 py-1.5 sm:gap-3">
          {active && p.works.some(w => !w.locked) && <button type="button" disabled={busy} className="portal-button" onClick={() => onEdit(p)}><PencilLine size={14} aria-hidden />Cambiar permiso</button>}
          {!active && onDocuments && <button type="button" disabled={busy} className="portal-button" onClick={onDocuments}>Ver en Documentos</button>}
          {(active || signed) && onRevoke && <button type="button" disabled={busy} className="min-h-11 rounded-lg px-2 text-sm font-medium text-rose-700" onClick={() => onRevoke(p.id)}>Revocar permiso</button>}
        </div>
      </article>;
    })}
    <button type="button" className="portal-button max-sm:w-full" disabled={busy} onClick={() => onEdit()}><Plus size={16} aria-hidden />Nueva autorización</button>
  </section>;
}