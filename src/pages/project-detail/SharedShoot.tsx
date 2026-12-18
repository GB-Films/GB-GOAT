import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { providerFinanceRequest } from '../../lib/providerFinance';
import { parsePaymentAmount } from '../../lib/paymentAmounts';
import { normalizeSearchText } from '../../lib/identity';
import { expenseCost, type ShootCost } from '../../lib/projectFinance';
import { ProjectDialog } from './ProjectDialog';
import type { AreaExpense } from './types';

type Video = { id: string; name: string };
export type ShootDialogState = { scope: string; area?: string; subcategory?: string; correction?: AreaExpense };
const money = (value: number) => value.toLocaleString('es-AR', { style: 'currency', currency: 'ARS' });
const field = 'mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'No se pudo verificar el rodaje. Volvé a intentar.';

export function localChoices(videos: Video[], all: boolean) {
  const choices = videos.map(video => ({ id: video.id, name: 'Solo ' + video.name + ' · 100 %' }));
  if (all) choices.unshift({ id: 'all', name: videos.length === 2 ? 'Ambos · 50/50' : 'Todos · Partes iguales' });
  return choices;
}

export function LocalShare({ item, correct }: { item: AreaExpense; correct?: () => void }) {
  if (!item.shootShare) return null;
  return <div className="mt-1 flex flex-wrap gap-2 text-xs text-indigo-800">
    <span>Rodaje · Parte local <b>{money(expenseCost(item))}</b> de {money(item.total)}</span>
    {correct && !item.paymentHistory?.length && !item.paid && !item.invoice && !item.invoices?.length &&
      <button type="button" className="underline" onClick={correct}>Corregir importe</button>}
  </div>;
}

export function IncomingShares({ costs }: { costs: ShootCost[] }) {
  return costs.map(cost => <div key={cost.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-100 bg-indigo-50 p-3 text-xs">
    <span><b>{cost.description || 'Rodaje compartido'}</b> {cost.subcategory}</span>
    <span>Parte local <b>{money(cost.amount)}</b>{cost.total !== undefined && <> de {money(cost.total)}</>}</span>
    {cost.source && <Link className="font-semibold text-indigo-800 underline" to={'/proyectos/' + cost.source.id + '?tab=areas'}>
      Ver gasto y pago en {cost.source.name}
    </Link>}
  </div>);
}

export function ShootDialog({ projectId, projectName, state, close, saved }: {
  projectId: string; projectName: string; state: ShootDialogState; close: () => void; saved: (source: string) => void;
}) {
  const { area, subcategory = '', correction } = state;
  const [videos, setVideos] = useState<Video[]>();
  const [selected, setSelected] = useState<string[]>([]);
  const [all, setAll] = useState(false);
  const [destination, setDestination] = useState('');
  const [concept, setConcept] = useState(correction?.description || '');
  const [amount, setAmount] = useState(correction ? String(correction.total) : '');
  const [operationId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    providerFinanceRequest({ action: area ? 'shootOptions' : 'shootCandidates', projectId, area, subcategory })
      .then(result => {
        if (!active) return;
        const options = result as { all: boolean; projects: Video[]; candidates: Video[] };
        setVideos(area ? options.projects : options.candidates);
        setAll(options.all);
        if (area) {
          const post = /^(post|posprodu)/.test(normalizeSearchText(area));
          if (correction || options.all && !post) setDestination('all');
          else if (post) setDestination(projectId);
        }
      }).catch(reason => { if (active) setError(errorMessage(reason)); });
    return () => { active = false; };
  }, [projectId, area, subcategory, correction]);
  const cents = Math.round(parsePaymentAmount(amount) * 100);
  const validAmount = /^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$|^\d+\.\d{1,2}$/.test(amount) && cents > 0 && cents <= 1e12;
  const shared = destination === 'all';
  const valid = videos && (area ? (!correction || all) && !!destination && !!concept.trim()
    && validAmount && cents >= (shared ? videos.length : 1)
    && (!correction || cents !== Math.round(correction.total * 100)) : selected.length > 0 && selected.length <= 7);
  async function submit() {
    if (busy || !valid) return;
    setBusy(true);
    setError('');
    try {
      const response = await providerFinanceRequest(area ? {
        action: correction ? 'correctShootExpense' : 'addShootExpense', projectId, area, subcategory,
        destination, description: concept.trim(), amountCents: cents, operationId,
        ...(correction ? { itemId: correction.id, previousCents: Math.round(correction.total * 100) } : {}),
      } : { action: 'configureShoot', projectId, projectIds: [projectId, ...selected] }) as { source?: string };
      saved(response.source || projectId);
    } catch (reason) { setError(errorMessage(reason)); setBusy(false); }
  }
  const title = !area ? 'Configurar rodaje compartido' : correction ? 'Corregir el total del rodaje' : 'Nuevo gasto · ' + area;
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
        {!all && <p className="rounded-lg bg-amber-50 p-3">{correction ? 'Para corregir el total necesitás edición en todos los destinos activos.' :
          'Reparto no disponible. Revisá permisos, estado y área o subcategoría activa en cada video. El proyecto elegido recibe el 100 %.'}</p>}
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
        <label className="block">Concepto<input className={field} value={concept} maxLength={300} disabled={busy || !!correction} onChange={e => setConcept(e.target.value)} /></label>
        <label className="block">Total del gasto en pesos<input className={field} inputMode="decimal" disabled={busy} placeholder="Ej. 600.000,50" value={amount} onChange={e => setAmount(e.target.value.trim())} /></label>
        {amount && !validAmount && <p role="alert">Ingresá un importe positivo, por ejemplo 600.000,50.</p>}
        {shared && all && validAmount && cents < videos.length && <p role="alert">El total debe cubrir al menos un centavo por video.</p>}
        {shared && all && <div className="rounded-lg bg-indigo-50 p-3">
          {videos.map((video, index) => <div key={video.id} className="flex justify-between gap-3"><span>{video.name}</span>
            <b>{validAmount && money((Math.floor(cents / videos.length) + Number(index < cents % videos.length)) / 100)}</b></div>)}
          <p className="mt-2">El proveedor, la factura y el pago se gestionan una sola vez en {projectName}. El concepto y el reparto quedan fijos.</p>
        </div>}
      </>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <button type="button" className="rounded-lg bg-slate-900 px-4 py-2 text-white disabled:opacity-50" disabled={busy || !valid} onClick={submit}>
        {busy ? 'Guardando…' : !area ? 'Vincular proyectos' : correction ? 'Actualizar reparto' : shared ? 'Registrar y repartir' : 'Registrar en un solo proyecto'}
      </button>
    </div>
  </ProjectDialog>;
}
