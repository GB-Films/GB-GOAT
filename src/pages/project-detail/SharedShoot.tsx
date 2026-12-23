import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { providerFinanceRequest } from '../../lib/providerFinance';
import { parsePaymentAmount } from '../../lib/paymentAmounts';
import { hasOnlyLocalDestination, localPostArea } from '../../lib/shootEntry';
import { expenseCost, type ShootCost } from '../../lib/projectFinance';
import { ProjectDialog } from './ProjectDialog';
import type { AreaExpense } from './types';

type Video = { id: string; name: string };
export type ShootDialogState = { scope: string; editDescription?: boolean; area?: string; subcategory?: string; collectionName?: 'budgetItems' | 'areaExpenses'; existing?: AreaExpense; correction?: AreaExpense };
const money = (value: number) => value.toLocaleString('es-AR', { style: 'currency', currency: 'ARS' });
const field = 'mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'No se pudo verificar el rodaje. Volvé a intentar.';

export function localChoices(videos: Video[], all: boolean) {
  const choices = videos.map(video => ({ id: video.id, name: 'Solo ' + video.name + ' · 100 %' }));
  if (all) choices.unshift({ id: 'all', name: videos.length === 2 ? 'Ambos · 50/50' : 'Todos · Partes iguales' });
  return choices;
}

export function LocalShare({ item, correct, modify, edit }: { item: AreaExpense; edit?: () => void; correct?: () => void; modify?: () => void }) {
  if (!item.shootShare) return null;
  return <div className="mt-1 flex flex-wrap gap-2 text-xs text-indigo-800">
    <span>Rodaje · Parte local <b>{money(expenseCost(item))}</b> de {money(item.total)}</span>
    {edit && <button type="button" className="rounded border border-indigo-200 bg-white px-2 py-1 font-semibold hover:bg-indigo-50"
      onClick={edit}>Editar descripción</button>}
    {modify && <button type="button" className="rounded border border-indigo-200 bg-indigo-50 px-2 py-1 font-semibold hover:bg-indigo-100"
      onClick={modify}>Modificar reparto</button>}
    {correct && item.shootShare.cents > 0 && item.shootShare.cents < Math.round(item.total * 100) && !item.shootShare.distributed && !item.paymentHistory?.length && !item.paid && !item.invoice && !item.invoices?.length &&
      <button type="button" className="underline" onClick={correct}>Corregir importe</button>}
  </div>;
}

export function IncomingShares({ costs }: { costs: ShootCost[] }) {
  return costs.map(cost => <div key={cost.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-100 bg-indigo-50 p-3 text-xs">
    <span><b>{cost.description || 'Rodaje compartido'}</b> {cost.subcategory}</span>
    <span>Parte local <b>{money(cost.amount)}</b>{cost.total !== undefined && <> de {money(cost.total)}</>}</span>
    {cost.source && <Link className="font-semibold text-indigo-800 underline" to={'/proyectos/' + cost.source.id + '?tab=' + (cost.collectionName === 'budgetItems' ? 'presupuesto' : 'areas') + '&gasto=' + encodeURIComponent(cost.sourceItemId || cost.id)}>
      Ver gasto y pago en {cost.source.name}
    </Link>}
  </div>);
}

export function ShootDialog({ projectId, projectName, state, close, saved, addLocal }: {
  addLocal: () => void;
  projectId: string; projectName: string; state: ShootDialogState; close: () => void; saved: (source: string) => void;
}) {
  const { editDescription, area, subcategory = '', collectionName = 'areaExpenses', correction, existing } = state;
  const modifying = !!existing?.shootShare;
  const [current, setCurrent] = useState('');
  const [version, setVersion] = useState('');
  const [videos, setVideos] = useState<Video[]>();
  const [selected, setSelected] = useState<string[]>([]);
  const [all, setAll] = useState(false);
  const [destination, setDestination] = useState('');
  const [concept, setConcept] = useState(existing?.description || correction?.description || '');
  const [amount, setAmount] = useState(existing ? Number(existing.total).toFixed(2) : correction ? String(correction.total) : '');
  const [operationId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    providerFinanceRequest({ action: area ? 'shootOptions' : 'shootCandidates', projectId, area, subcategory, collectionName,
      ...(existing ? { itemId: existing.id, modify: modifying } : {}) })
      .then(result => {
        if (!active) return;
        const options = result as { all: boolean; projects: Video[]; currentDestination?: string; candidates: Video[]; version: string; amountCents: number; description: string };
        if (existing) {
          if (!options.version || Math.round(existing.total * 100) !== options.amountCents
            || (existing.description || '') !== options.description) throw Error('Cambió la fila. Actualizá el proyecto para continuar.');
          if (modifying) {
            if (!options.currentDestination) throw Error('Actualizá GOAT para revisar el reparto vigente.');
            setCurrent(options.currentDestination);
            setDestination(options.currentDestination);
          }
          setVersion(options.version);
        }
        setVideos(area ? options.projects : options.candidates);
        setAll(options.all);
        if (area && !modifying) {
          const post = localPostArea(area);
          if (correction || options.all && (!post || existing)) setDestination('all');
          else if (post && !existing) setDestination(projectId);
        }
      }).catch(reason => {
        if (active) setError(modifying && String(reason?.code).includes('permission-denied')
          ? 'Para editar un gasto compartido necesitás permiso de edición en el origen y en cada destino actual. Revisá también que estén abiertos y la categoría esté habilitada.'
          : errorMessage(reason));
      });
    return () => { active = false; };
  }, [projectId, area, subcategory, collectionName, existing, correction, modifying]);
  const cents = Math.round(parsePaymentAmount(amount) * 100);
  const validAmount = /^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$|^\d+\.\d{1,2}$/.test(amount) && cents > 0 && cents <= 1e12;
  const shared = destination === 'all';
  const valid = editDescription ? modifying && !!version && !!concept.trim() && concept.trim() !== existing?.description && concept.trim().length <= 4000 : videos && (area ? (!correction || all) && !!destination && (existing ? !!version && destination !== (modifying ? current : projectId) : !!concept.trim())
    && validAmount && cents >= (shared ? videos.length : 1)
    && (!correction || cents !== Math.round(correction.total * 100)) : selected.length > 0 && selected.length <= 7);
  async function submit() {
    if (busy || !valid) return;
    setBusy(true);
    setError('');
    try {
      const response = await providerFinanceRequest(editDescription && existing ? {
        action: 'editShootDescription', projectId, area, subcategory, collectionName,
        itemId: existing.id, version, operationId, description: concept.trim(),
      } : area ? {
        action: modifying ? 'redistributeShootExpense' : existing ? 'distributeShootExpense' : correction ? 'correctShootExpense' : 'addShootExpense',
        projectId, area, subcategory, collectionName, ...(existing ? { itemId: existing.id, version } : {}),
        destination, description: concept.trim(), amountCents: cents, operationId,
        ...(correction ? { itemId: correction.id, previousCents: Math.round(correction.total * 100) } : {}),
      } : { action: 'configureShoot', projectId, projectIds: [projectId, ...selected] }) as { source?: string };
      saved(response.source || projectId);
    } catch (reason) { setError(errorMessage(reason)); setBusy(false); }
  }
  if (editDescription) return <ProjectDialog title="Editar descripción del gasto compartido" onClose={close}>
    <p className="text-sm text-slate-600">La descripción se actualiza en todos los proyectos del reparto. El importe, los pagos y el reparto se mantienen.</p>
    <label className="mt-3 block text-sm font-semibold">Descripción
      <textarea autoFocus className={field} rows={3} maxLength={4000} value={concept} disabled={busy}
        onChange={event => setConcept(event.target.value)} />
    </label>
    {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    <div className="mt-4 flex justify-end gap-2">
      <button type="button" disabled={busy} onClick={close} className="rounded-lg border px-3 py-2 text-sm">Cancelar</button>
      <button type="button" disabled={busy || !valid} onClick={submit} className="rounded-lg bg-indigo-700 px-3 py-2 text-sm text-white disabled:opacity-50">
        {busy ? 'Guardando…' : 'Guardar descripción'}
      </button>
    </div>
  </ProjectDialog>;
  const title = !area ? 'Configurar rodaje compartido' : modifying ? 'Modificar reparto · ' + area : existing ? 'Distribuir gasto · ' + area : correction ? 'Corregir el total del rodaje' : 'Nuevo gasto · ' + area;
  function part(target: string, video: Video, index: number) {
    if (target !== 'all') return target === video.id ? cents : 0;
    const count = videos!.length;
    return Math.floor(cents / count) + Number(index < cents % count);
  }
  if (area && existing && !modifying && hasOnlyLocalDestination(projectId, videos, all)) {
    return <ProjectDialog title={title} onClose={close}>
      <p className="text-sm">El gasto sigue completo en {projectName}. Para repartirlo, la categoría debe estar en {collectionName === 'budgetItems' ? 'Presu Ppal' : 'Áreas'} en los proyectos vinculados y tenés que poder editarla en cada uno. Si hay subcategoría, también necesitás acceso a ella.</p>
      <button type="button" className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-sm text-white" onClick={close}>Entendido</button>
    </ProjectDialog>;
  }
  if (area && !existing && !correction && hasOnlyLocalDestination(projectId, videos, all)) {
    return <ProjectDialog title={title} onClose={close}>
      <p className="mb-4 text-sm">En esta categoría solo podés cargar el gasto en {projectName}. Después de ingresar el importe, elegí «Distribuir» si querés repartirlo.</p>
      <button type="button" className="rounded-lg bg-slate-900 px-4 py-2 text-sm text-white" onClick={addLocal}>Agregar solo en {projectName}</button>
    </ProjectDialog>;
  }
  return <ProjectDialog title={title} onClose={() => { if (!busy) close(); }} dismissOnBackdrop={false}>
    <div className="space-y-3 text-sm">
      {!videos && !error && <p>Consultando proyectos…</p>}
      {videos && !area && <>
        <p>Vinculá <b>{projectName}</b> con hasta siete videos. El grupo queda fijo. Los gastos anteriores conservan su imputación.</p>
        {!videos.length && <p>No hay otros proyectos activos disponibles de la misma empresa y unidad.</p>}
        {videos.map(video => <label key={video.id} className="flex gap-2"><input type="checkbox" checked={selected.includes(video.id)}
          disabled={busy || selected.length >= 7 && !selected.includes(video.id)}
          onChange={event => setSelected(event.target.checked ? [...selected, video.id] : selected.filter(id => id !== video.id))} />{video.name}</label>)}
      </>}
      {videos && area && <>
        {existing && videos.length === 1 && <p className="rounded-lg bg-amber-50 p-3">No hay otro video habilitado. Revisá permisos, categorías y estado del rodaje.</p>}
        {!all && !existing && <p className="rounded-lg bg-amber-50 p-3">{correction ? 'Para corregir el total necesitás edición en todos los destinos activos.' :
          'Elegí un video para asignarle el importe completo.'}</p>}
        {!correction && <fieldset disabled={busy}>
          <legend className="mb-2">¿A qué video corresponde?</legend>
          <div className="flex flex-wrap gap-2">
            {localChoices(videos, all).map(choice => <button key={choice.id} type="button" aria-pressed={destination === choice.id}
              onClick={() => setDestination(choice.id)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-left text-xs font-semibold aria-pressed:border-indigo-700 aria-pressed:bg-indigo-700 aria-pressed:text-white">
              {choice.name}
            </button>)}
          </div>
        </fieldset>}
        {existing ? <div className="rounded-lg bg-slate-50 p-3">
          <strong>{concept || existing.providerName || 'Gasto sin descripción'} · {money(existing.total)}</strong>
          <p>Solo cambia cómo se distribuye el costo. La factura, los pagos y el saldo quedan en {projectName}.</p>
          {!modifying && destination === projectId && <p>El 100 % ya está en este video. Cerrá para conservarlo.</p>}
          {!modifying && destination && destination !== projectId && !shared && <p>En {projectName} quedarán {money(0)} de costo. El video elegido recibe el total.</p>}
        </div> : <>
        <label className="block">Concepto<input className={field} value={concept} maxLength={300} disabled={busy || !!correction} onChange={e => setConcept(e.target.value)} /></label>
        <label className="block">Total del gasto en pesos<input className={field} inputMode="decimal" disabled={busy} placeholder="Ej. 600.000,50" value={amount} onChange={e => setAmount(e.target.value.trim())} /></label>
        </>}
        {amount && !validAmount && <p role="alert">Ingresá un importe positivo, por ejemplo 600.000,50.</p>}
        {shared && all && validAmount && cents < videos.length && <p role="alert">El total debe cubrir al menos un centavo por video.</p>}
        {modifying && <div aria-live="polite" className="rounded-lg bg-indigo-50 p-3">
          <p className="mb-2 text-xs font-semibold text-indigo-900">Reparto actual → Nuevo reparto</p>
          {videos.map((video, index) => <div key={video.id} className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-1">
            <span className="break-words">{video.name}</span>
            <span className="flex flex-wrap gap-1 text-xs tabular-nums">
              <span>{money(part(current, video, index) / 100)}</span> → <b>{money(part(destination, video, index) / 100)}</b>
            </span>
          </div>)}
          {current === destination && videos.length > 1 && <p className="mt-2 text-xs">Elegí otro destino para habilitar la confirmación.</p>}
        </div>}
        {!modifying && shared && all && <div className="rounded-lg bg-indigo-50 p-3">
          {videos.map((video, index) => <div key={video.id} className="flex justify-between gap-3"><span>{video.name}</span>
            <b>{validAmount && money(part(destination, video, index) / 100)}</b></div>)}
          {!existing && <p className="mt-2">El proveedor, la factura y el pago se gestionan una sola vez en {projectName}.</p>}
        </div>}
      </>}
      {(shared || existing) && <p className="text-xs text-slate-600">Podés volver a modificar el reparto desde el gasto original si tenés permisos en los proyectos afectados.</p>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <button type="button" className="rounded-lg bg-slate-900 px-4 py-2 text-white disabled:opacity-50" disabled={busy || !valid} onClick={submit}>
        {busy ? 'Guardando…' : !area ? 'Vincular proyectos' : modifying ? 'Confirmar nuevo reparto' : existing ? 'Confirmar distribución' : correction ? 'Actualizar reparto' : shared ? 'Registrar y repartir' : 'Registrar en un solo proyecto'}
      </button>
    </div>
  </ProjectDialog>;
}
