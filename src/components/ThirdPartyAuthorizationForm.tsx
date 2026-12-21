import { PermissionSummary } from './PermissionSummary';
import { maskedAccount, samePayee, type Permission } from '../lib/thirdPartyPermissions';
import { useEffect, useId, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { groupPortalWorks, type PortalWork } from './ProviderWorkList';
import { portalErrorMessage } from '../lib/providerPortalUi';
import { thirdPartyPartyFields, type ThirdPartyChoice } from '../lib/thirdPartyDefaults';
import { validateThirdPartyCbu } from '../../functions/thirdPartyCbu.mjs';

type FormParty = ReturnType<typeof thirdPartyPartyFields> & { workKeys: string[]; responsibilityConfirmed: boolean };
const maxWorks = 50;
const fields = [
  { key: 'name', label: 'Nombre o razón social', maxLength: 160 },
  { key: 'cuit', label: 'CUIT', maxLength: 30, inputMode: 'numeric' },
  { key: 'cbu', label: 'CBU/CVU', maxLength: 64, inputMode: 'numeric' },
  { key: 'alias', label: 'Alias (opcional)', maxLength: 100 },
] as const;

export function ThirdPartyAuthorizationForm({ works, party, onChange, onPrepare, onSave, busy, embedded = false,
  choices = [], authorizations = [], onDocuments, onRevoke, revocationNotice }: {
  works: PortalWork[]; party: FormParty; onChange: (party: FormParty) => void; onPrepare: (input: any) => Promise<void>;
  onSave?: (input: any) => Promise<void>; busy: boolean; embedded?: boolean;
  choices?: ThirdPartyChoice[]; authorizations?: Permission[]; onDocuments?: () => void;
  onRevoke?: (id: string) => void; revocationNotice?: string;
}) {
  const form = useRef<HTMLFormElement>(null);
  const cbuInput = useRef<HTMLInputElement>(null);
  const cbuMessageId = useId();
  const feedbackId = useId();
  const [saving, setSaving] = useState(false), [notice, setNotice] = useState(''), [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [cbuError, setCbuError] = useState('');
  const [editing, setEditing] = useState<'new' | 'change' | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (editing) heading.current?.focus(); }, [editing]);
  const label = !embedded && <h2 className="font-bold">Quién factura y cobra por mí</h2>;
  if (!editing) return <div className="space-y-3">{label}
    {revocationNotice && <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{revocationNotice}</p>}
    <PermissionSummary permissions={authorizations} onDocuments={onDocuments} onRevoke={onRevoke} busy={busy} onEdit={permission => {
      const keys = permission?.works.filter(w => !w.locked && works.some(work => work.key === w.key)).map(w => w.key) || [];
      onChange({ ...party, ...(permission ? thirdPartyPartyFields(permission.party) : {}), workKeys: keys, responsibilityConfirmed: false });
      setError(''); setSaveError(''); setNotice(''); setCbuError('');
      setEditing(permission ? 'change' : 'new');
    }} />
  </div>;
  const already = new Map<string, string>();
  for (const permission of authorizations) {
    if (permission.issue || !samePayee(permission.party, party)) continue;
    for (const work of permission.works) already.set(work.key, permission.status === 'active' ? 'Ya autorizado para esta cuenta' : 'Permiso pendiente en Documentos');
  }
  const projects = groupPortalWorks(works);
  const visible = new Set(works.filter(work => !work.thirdPartyAuthorizationLocked && !already.has(work.key)).map(work => work.key));
  const selected = new Set(party.workKeys.filter(key => visible.has(key)));
  const unchanged = editing === 'change' && party.workKeys.length > 0 && party.workKeys.every(key => already.has(key));
  const selectionChanged = selected.size !== party.workKeys.length;
  const choiceIndex = choices.findIndex(choice => {
    const fields = thirdPartyPartyFields(choice.party);
    return fields.name === party.name && fields.cuit === party.cuit && fields.cbu === party.cbu && fields.alias === party.alias;
  });
  const validatedDetails = () => {
    const { cbu, error } = validateThirdPartyCbu(party.cbu);
    setCbuError(error);
    if (error) { cbuInput.current?.focus(); return null; }
    if (!form.current?.reportValidity()) return null;
    return { name: party.name.trim(), cuit: party.cuit.trim(), holder: party.name.trim(), holderCuit: party.cuit.trim(),
      cbu, alias: party.alias.trim() };
  };
  const selectWorks = (keys: string[], checked: boolean) => {
    const next = new Set(selected);
    for (const key of keys) {
      if (checked) next.add(key);
      else next.delete(key);
    }
    if (next.size > maxWorks) { setError('Podés incluir hasta 50 trabajos por permiso. Elegí menos trabajos y prepará otro permiso para los demás.'); return; }
    setError('');
    onChange({ ...party, workKeys: [...next], responsibilityConfirmed: false });
  };
  const workLabel = `${selected.size} ${selected.size === 1 ? 'trabajo seleccionado' : 'trabajos seleccionados'}`;
  return <form ref={form} noValidate className="space-y-3 sm:space-y-4" onSubmit={async event => {
    event.preventDefault();
    if (busy || saving || selectionChanged || !selected.size || !party.responsibilityConfirmed) return;
    setError(''); setNotice('');
    const details = validatedDetails();
    if (!details) return;
    try { await onPrepare({ ...details, responsibilityConfirmed: true, roles: ['invoice', 'payment'], workKeys: [...selected].sort() }); }
    catch (error) { setError(portalErrorMessage(error as Error)); }
  }}>
    {label}
    <div className="flex items-center justify-between gap-2">
      <h3 ref={heading} tabIndex={-1} className="font-semibold">{editing === 'new' ? 'Nueva autorización' : 'Cambiar permiso'}</h3>
      <button type="button" className="portal-button" disabled={saving || busy} onClick={() => {
        onChange({ ...thirdPartyPartyFields(choices[0]?.party), workKeys: [], responsibilityConfirmed: false });
        setEditing(null);
      }}>Cancelar</button>
    </div>
    <p className="text-sm text-slate-600">{editing === 'change' ? 'Elegí otro tercero o actualizá la cuenta.' : 'Podés reutilizar los datos de un tercero. El permiso se aplica al firmar y solo a los trabajos que elijas.'}</p>
    <fieldset disabled={busy || saving} className="min-w-0 space-y-2 rounded-xl border border-slate-200 p-3 sm:p-4">
      <legend className="px-1.5 text-sm font-semibold">Elegí el tercero</legend>
      {!!choices.length && <label className="grid min-w-0 gap-1 text-sm">
        Terceros que ya cargaste
        <select className="h-10 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 text-base sm:text-sm" value={choiceIndex === -1 ? '' : String(choiceIndex)}
          onChange={event => {
            const choice = event.target.value === '' ? undefined : choices[Number(event.target.value)];
            setError(''); setSaveError(''); setNotice(''); setCbuError('');
            onChange({ ...party, ...thirdPartyPartyFields(choice?.party), responsibilityConfirmed: false });
          }}>
          <option value="">Cargar otro tercero</option>
          {choices.map(({ party }, index) => <option key={index} value={index}>{party.name} · {maskedAccount(party).replace('CBU/CVU ', '')}</option>)}
        </select>
        {choiceIndex >= 0 && <span aria-live="polite" className="break-words text-xs text-slate-600">
          <strong>{maskedAccount(party)}</strong> · {choices[choiceIndex].source === 'signed' ? 'Usado en un permiso firmado' : 'Datos cargados'}
        </span>}
      </label>}
      <div className="grid gap-2 sm:grid-cols-2">
        {fields.map(field => <label key={field.key} className="grid min-w-0 content-start gap-1 text-sm">
          <span>{field.label}</span>
          <input required={field.key !== 'alias'} type="text" maxLength={field.maxLength} inputMode={'inputMode' in field ? field.inputMode : undefined}
            ref={field.key === 'cbu' ? cbuInput : undefined} aria-invalid={field.key === 'cbu' && !!cbuError || undefined}
            aria-describedby={field.key === 'cbu' ? cbuMessageId : undefined}
            className="h-10 w-full rounded-lg border border-slate-300 px-2.5 text-base sm:text-sm" value={party[field.key] || ''}
            onChange={event => {
              setNotice(''); setError(''); setSaveError('');
              if (field.key === 'cbu') setCbuError('');
              onChange({ ...party, [field.key]: event.target.value, responsibilityConfirmed: false });
            }} />
          {field.key === 'cbu' && <span id={cbuMessageId} role={cbuError ? 'alert' : undefined} className={cbuError ? 'text-xs text-rose-800' : 'text-xs text-slate-600'}>
            {cbuError || (!party.cbu && party.alias ? 'Este tercero tiene un alias guardado. Completá su CBU/CVU para seguir.' : 'Ingresá los 22 números de la cuenta del tercero.')}
          </span>}
        </label>)}
      </div>
      <p className="text-xs text-slate-600">La cuenta debe corresponder al titular de la factura. Tu cuenta propia se conserva en Mis datos.</p>
      {onSave && <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy || saving} className="portal-button"
          onClick={async () => {
            const details = validatedDetails();
            if (!details) return;
            setSaveError(''); setNotice(''); setSaving(true);
            try { await onSave(details); setNotice('Datos guardados. Podés elegir este tercero en un próximo permiso.'); }
            catch (error) { setSaveError(portalErrorMessage(error as Error)); }
            finally { setSaving(false); }
          }}>{saving ? 'Guardando…' : 'Guardar datos del tercero'}</button>
        <span className="text-xs text-slate-600">Para reutilizarlos más adelante. El permiso se otorga con la firma.</span>
      </div>}
      {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
      {saveError && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{saveError}</p>}
    </fieldset>
    <fieldset disabled={busy || saving} className="min-w-0 space-y-2 rounded-xl border border-slate-200 p-3 sm:p-4">
      <legend className="px-1.5 text-sm font-semibold">Elegí los trabajos</legend>
      {unchanged ? <p role="status" className="text-sm text-slate-600">Esta cuenta ya está autorizada. Al cambiarla vas a poder elegir los trabajos.</p> : selectionChanged && <div role="status" className="space-y-1 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">
        <p>{party.workKeys.some(key => already.has(key)) ? 'Ese permiso ya existe. Cambiá el tercero o la cuenta para reemplazarlo.' : 'Algún trabajo seleccionado ya no está disponible.'}</p>
        <button type="button" className="portal-button" onClick={() => selectWorks([], false)}>Actualizar selección</button>
      </div>}
      {unchanged ? null : projects.length ? <>
        <p className="text-xs text-slate-600">Abrí un proyecto y marcá los trabajos. Los trabajos que ya tienen un pago conservan su autorización.</p>
        <div className="divide-y divide-slate-200 rounded-lg border border-slate-200">
          {projects.map(project => {
            const keys = project.works.filter(work => visible.has(work.key)).map(work => work.key);
            const count = keys.filter(key => selected.has(key)).length;
            return <details key={project.id} open={projects.length === 1 || (editing === 'change' && count > 0) || undefined} className="group/work">
              <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 px-2.5 py-2 text-sm hover:bg-slate-50 [&::-webkit-details-marker]:hidden">
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-slate-500 group-open/work:rotate-90" />
                <span className="min-w-0 flex-1 break-words font-medium">{project.name}</span>
                <span className="shrink-0 text-xs tabular-nums text-slate-600">{keys.length ? `${count} de ${keys.length}` : 'Sin cambios disponibles'}</span>
              </summary>
              <ul className="divide-y divide-slate-100 border-t border-slate-200 px-2.5">
                {keys.length > 1 && <li><label className="flex min-h-10 cursor-pointer items-center gap-2 py-2 text-xs font-medium text-slate-700">
                  <input type="checkbox" className="size-4 shrink-0" checked={count === keys.length}
                    ref={input => { if (input) input.indeterminate = count > 0 && count < keys.length; }}
                    onChange={event => selectWorks(keys, event.target.checked)} />
                  Todos los trabajos de {project.name}
                </label></li>}
                {project.works.map(work => <li key={work.key}><label className="flex min-h-10 cursor-pointer items-center gap-2 py-2 text-sm">
                  <input type="checkbox" className="size-4 shrink-0" checked={selected.has(work.key) || (editing === 'change' && !work.thirdPartyAuthorizationLocked && party.workKeys.includes(work.key))} disabled={!visible.has(work.key)}
                    onChange={event => selectWorks([work.key], event.target.checked)} />
                  <span className="min-w-0 break-words">{work.description || 'Trabajo sin descripción'}{work.area && <span className="block text-xs text-slate-600">{work.area}</span>}{!visible.has(work.key) && <span className="block text-xs text-slate-600">{work.thirdPartyAuthorizationLocked ? 'Ya tiene un pago registrado' : already.get(work.key)}</span>}</span>
                </label></li>)}
              </ul>
            </details>;
          })}
        </div>
        <p aria-live="polite" className="text-sm font-medium">{workLabel}</p>
      </> : <p className="text-sm text-slate-600">Cuando producción cargue un trabajo a tu nombre, va a aparecer en Trabajos y vas a poder elegirlo acá. Ya podés guardar los datos del tercero.</p>}
    </fieldset>
    {!unchanged && !!projects.length && <fieldset disabled={busy || saving} className="min-w-0 space-y-2 rounded-xl border border-slate-200 p-3 sm:p-4">
      <legend className="px-1.5 text-sm font-semibold">Revisá y firmá</legend>
      {authorizations.some(a => a.status === 'active' && a.works.some(w => selected.has(w.key))) && <p role="status" className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">Al firmar, reemplazás el permiso vigente de los trabajos marcados. Los demás no cambian.</p>}
      <label className="flex min-h-10 items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 shrink-0" disabled={!selected.size} checked={!!party.responsibilityConfirmed && !!selected.size}
          onChange={event => onChange({ ...party, responsibilityConfirmed: event.target.checked })} />
        <span>Autorizo, bajo mi responsabilidad, que este tercero facture y cobre los trabajos seleccionados en su cuenta.</span>
      </label>
      <button type="submit" aria-describedby={feedbackId} disabled={selectionChanged || !party.responsibilityConfirmed || !selected.size} className="portal-button portal-button-primary max-sm:w-full">Revisar y firmar</button>
      <p id={feedbackId} className="text-xs text-slate-600">{!selected.size ? 'Elegí al menos un trabajo.' : !party.responsibilityConfirmed ? 'Marcá la casilla para seguir.' : 'Se abrirá la declaración con los datos y los trabajos elegidos.'}</p>
    </fieldset>}
    {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
  </form>;
}
