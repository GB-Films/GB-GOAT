
import { useEffect, useMemo, useRef, useState } from 'react';
import { portalAdminRequest } from '../lib/providerPortal';
import type { Delivery } from './ProviderGroupedCash';

type Reference = { projectId: string; collectionName: string; itemId: string; paymentId: string; reimbursementId: string };
type Candidate = Reference & { projectName: string; concept: string; date: string; amountCents: number; cashAccount: 'general' | 'personal'; snapshot: string };
type Refund = { id?: string | number; cashDeliveryId?: string; cashAccount?: string };
type Advance = { id?: string; method?: string; thirdPartyPayerId?: string; reimbursements?: Refund[] };
type Line = { projectId: string; collectionName?: string; expenseId?: string; reimbursementTarget?: Pick<Reference, 'collectionName' | 'itemId' | 'paymentId'>;
  payments?: (Refund & { kind?: string })[]; item?: { paymentHistory?: Advance[] } };

const key = (row: Reference) => `${row.projectId}/${row.reimbursementId}`;
const ars = (cents: number) => (cents / 100).toLocaleString('es-AR', { style: 'currency', currency: 'ARS' });
const box = (row: Candidate) => row.cashAccount === 'general' ? 'Caja General' : 'Caja del proyecto';
const formattedDate = (date: string) => date.split('-').reverse().join('/');
const secondary = 'rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold hover:bg-slate-50 disabled:opacity-40';

export function settledCashReceiptReferences(lines: Line[], providerId: string) {
  const refs: Reference[] = [];
  for (const line of lines) {
    const { projectId, reimbursementTarget, collectionName, expenseId, item, payments } = line;
    if (reimbursementTarget) {
      for (const entry of payments || []) if (entry.kind === 'reimbursement' && typeof entry.id === 'string' && !entry.cashDeliveryId) {
        refs.push({ projectId, ...reimbursementTarget, reimbursementId: entry.id });
      }
    }
    if (!collectionName || !expenseId) continue;
    for (const advance of item?.paymentHistory || []) {
      if (!advance?.id || advance.method !== 'tercero' || advance.thirdPartyPayerId !== providerId) continue;
      for (const entry of advance.reimbursements || []) if (typeof entry?.id === 'string' && entry.cashAccount && !entry.cashDeliveryId) {
        refs.push({ projectId, collectionName, itemId: expenseId, paymentId: advance.id, reimbursementId: entry.id });
      }
    }
  }
  return [...new Map(refs.map(row => [key(row), row])).values()];
}

export function SettledCashReceiptForm({ providerId, lines, onClose, onRequested }: {
  providerId: string; lines: Line[]; onClose: () => void; onRequested: (receipt: Delivery) => void;
}) {
  const refs = useMemo(() => settledCashReceiptReferences(lines, providerId), [lines, providerId]);
  const [loading, setLoading] = useState(true);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [error, setError] = useState('');
  const [date, setDate] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError('');
      try {
        const result: Candidate[] = [];
        for (let index = 0; index < refs.length; index += 30) {
          const reply = await portalAdminRequest({ action: 'settledCashReceiptCandidates', providerId, applications: refs.slice(index, index + 30) });
          if (!active) return;
          result.push(...reply.candidates);
        }
        result.sort((a, b) => b.date.localeCompare(a.date) || a.projectName.localeCompare(b.projectName, 'es'));
        if (active) { setCandidates(result); setDate(result[0]?.date || ''); }
      } catch (error) {
        if (active) setError(error instanceof Error ? error.message : 'No pudimos consultar los reintegros.');
      } finally { if (active) setLoading(false); }
    }
    void load();
    return () => { active = false; };
  }, [refs, providerId]);
  const dates = [...new Set<string>(candidates.map(row => row.date))];
  const selection = candidates.filter(row => selected.includes(key(row)));
  const amount = selection.reduce((sum, row) => sum + row.amountCents, 0);
  const save = async () => {
    if (saving.current || !confirmed || !selection.length) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      onRequested(await portalAdminRequest({ action: 'requestSettledCashReceipt', providerId, confirmed, currency: 'ARS', applications: selection }));
    } catch (error: any) {
      if (['functions/unavailable', 'functions/deadline-exceeded', 'functions/internal', 'functions/unknown'].includes(error.code)) setUncertain(true);
      setError(error.message || 'No pudimos confirmar la solicitud. Reintentá con la misma selección.');
    } finally { setBusy(false); saving.current = false; }
  };
  return <section className="space-y-3 rounded-xl border border-slate-200 p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="text-sm font-bold">Solicitar recibo de reintegros</h4>
      <button type="button" className={secondary} disabled={busy} onClick={onClose}>Cerrar</button>
    </div>
    {error && <p role="alert" className="rounded bg-rose-50 p-2 text-sm text-rose-800">{error}</p>}
    {loading && <p className="text-sm text-slate-600">Verificando los reintegros de efectivo…</p>}
    {!loading && !error && !dates.length && <p className="text-sm text-slate-600">No hay reintegros de efectivo disponibles para solicitar recibo.</p>}
    {!!dates.length && <>
      <fieldset disabled={busy || uncertain} className="space-y-3 disabled:opacity-70">
        <label className="flex flex-wrap items-center gap-2 text-sm">Fecha de entrega
          <select className="rounded-lg border border-slate-200 px-2 py-1.5" value={date} onChange={event => {
            setDate(event.target.value); setSelected([]); setConfirmed(false);
          }}>{dates.map(value => <option key={value} value={value}>{formattedDate(value)}</option>)}</select>
        </label>
        <div className="divide-y divide-slate-100 rounded-lg border border-slate-100">
          {candidates.filter(row => row.date === date).map(row => {
            const rowKey = key(row), checked = selected.includes(rowKey);
            const incompatibleBox = selection.length > 0 && (selection[0].cashAccount !== row.cashAccount
              || row.cashAccount === 'personal' && selection[0].projectId !== row.projectId);
            return <label key={rowKey} className="flex items-start gap-2 p-2 text-sm">
              <input type="checkbox" className="mt-1" checked={checked} disabled={incompatibleBox || (!checked && selected.length >= 30)}
                onChange={event => { setConfirmed(false); setSelected(previous => event.target.checked ? [...previous, rowKey] : previous.filter(value => value !== rowKey)); }} />
              <span className="min-w-0 flex-1 break-words"><strong>{row.projectName}</strong> · {row.concept}<small className="block text-slate-500">{box(row)}</small></span>
              <strong className="shrink-0 tabular-nums">{ars(row.amountCents)}</strong>
            </label>;
          })}
        </div>
        {selection.length > 0 && <div className="space-y-2 rounded-lg bg-slate-50 p-2 text-sm">
          <p><strong>{selected.length} {selected.length === 1 ? 'reintegro' : 'reintegros'} · {ars(amount)}</strong></p>
          <label className="flex items-start gap-2"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} className="mt-1" />
            Confirmo que los reintegros seleccionados corresponden a una sola entrega en pesos.</label>
        </div>}
      </fieldset>
      <button type="button" disabled={!confirmed || !selection.length || busy} onClick={() => void save()}
        className="rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-40">
        {busy ? 'Preparando el recibo…' : uncertain ? 'Verificar o reintentar' : 'Solicitar firma'}
      </button>
    </>}
  </section>;
}
