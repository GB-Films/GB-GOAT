import { useEffect, useMemo, useRef, useState } from 'react';
import { downloadPortalFile, portalAdminRequest } from '../lib/providerPortal';
import { ArcaPaymentNotice } from './ArcaPaymentNotice';
import { expensePayees } from '../lib/expensePayees';
import { getRecordedReimbursedCents, isThirdPartyPayment } from '../lib/reimbursements';
import { cashReceiptStatus } from '../lib/cashPaymentReceipts';

type Collection = 'budgetItems' | 'areaExpenses';
type Project = { id: string; name: string };
type Target = {
  projectId: string; projectName: string; collectionName: Collection; itemId: string;
  kind: 'payment' | 'reimbursement'; paymentId?: string; concept: string; expectedBalance: number;
};
type Application = Target & { applicationId: string; amountCents: number; remainingCents: number };
type Delivery = {
  id: string; date: string; amountCents: number; sourceProjectName: string; boxLabel: string; status: string;
  applications: Application[]; receiptId: string; receiptStatus: string; fileAvailable: boolean; signed: boolean;
  reportedDifference?: string; receiptError?: string;
  receiptsOnly?: boolean; linkedToCT?: boolean;
};
type Input = {
  action: 'registerGroupedCashDelivery'; deliveryId: string; providerId: string; sourceProjectId: string; date: string; amount: number;
  cashAccount: 'personal' | 'general'; parts: { ars: number; usd: number; rate: number }; detail: string;
  applications: Array<Target & { amount: number }>;
};

const keyFor = (target: Target) => `${target.projectId}/${target.collectionName}/${target.itemId}/${target.kind}/${target.paymentId || ''}`;
const cents = (value: number) => Math.round(value * 100);
const ars = (centAmount: number) => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(centAmount / 100);
const category = (kind: Target['kind']) => kind === 'payment' ? 'Pago directo' : 'Reintegro';
const status = (value: string) => value === 'waiting_identity' ? 'Pendiente de habilitar firma' : cashReceiptStatus(value);
const field = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900';
const secondary = 'rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold hover:bg-slate-50 disabled:opacity-40';
const primary = 'rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-40';

function collectTargets(lines: any[], providerId: string) {
  const targets: Target[] = [];
  for (const line of lines) {
    const common = { projectId: line.projectId, projectName: line.projectName, concept: line.description };
    if (line.reimbursementTarget && line.debt > 0) {
      targets.push({ ...common, ...line.reimbursementTarget, kind: 'reimbursement', expectedBalance: line.debt });
      continue;
    }
    const item = line.item;
    if (!item || item.providerId !== providerId) continue;
    const row = { ...common, itemId: line.expenseId, collectionName: line.collectionName };
    const net = expensePayees(item).settlement.debt;
    if (net > 0 && !item.thirdPartyPayoutRequired) targets.push({ ...row, kind: 'payment', expectedBalance: net });
    for (const payment of Array.isArray(item.paymentHistory) ? item.paymentHistory : []) {
      if (!payment?.id || !isThirdPartyPayment(payment) || payment.thirdPartyPayerId !== providerId) continue;
      const pending = cents(payment.amount) - getRecordedReimbursedCents(payment);
      if (pending > 0) targets.push({ ...row, kind: 'reimbursement', paymentId: payment.id, expectedBalance: pending / 100 });
    }
  }
  return [...new Map(targets.map(target => [keyFor(target), target])).values()];
}

export function GroupedCashForm({ providerId, projects, lines, canUseGeneral, today, onClose, onRecorded }: {
  providerId: string; projects: Project[]; lines: any[]; canUseGeneral: boolean; today: string;
  onClose: () => void; onRecorded: (delivery: Delivery) => void;
}) {
  const targets = useMemo(() => collectTargets(lines, providerId), [lines, providerId]);
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [sourceProjectId, setSourceProjectId] = useState('');
  const [cashAccount, setCashAccount] = useState<Input['cashAccount']>('personal');
  const [available, setAvailable] = useState<number | null>(null);
  const [balanceError, setBalanceError] = useState('');
  const [stage, setStage] = useState<Input | null>(null);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState('');
  const attempt = useRef(false);
  const groups = new Map<string, Target[]>();
  targets.forEach(target => groups.set(target.projectId, [...(groups.get(target.projectId) || []), target]));
  const applications = targets.flatMap(target => selected[keyFor(target)] === undefined ? []
    : [{ ...target, amount: Number(selected[keyFor(target)]) }]);
  const allocated = applications.reduce((sum, app) => sum + cents(app.amount), 0);

  useEffect(() => {
    setAvailable(null);
    setBalanceError('');
    if (!sourceProjectId || cashAccount === 'general') return;
    let active = true;
    void portalAdminRequest({ action: 'groupedCashBalance', sourceProjectId, cashAccount })
      .then(value => { if (active) setAvailable(value.availableCents); })
      .catch(error => { if (active) setBalanceError(error.message || 'No se pudo consultar la caja.'); });
    return () => { active = false; };
  }, [sourceProjectId, cashAccount]);

  function prepare(form: FormData) {
    setError('');
    const parts = cashPartsFromForm(form);
    const cash = cents(parts.ars) + Math.round(cents(parts.usd) * parts.rate);
    if (!sourceProjectId) { setError('Elegí dónde se registra la salida de efectivo.'); return; }
    if (cash <= 0 || cash !== allocated || applications.some(app => !app.amount || app.amount > app.expectedBalance)) {
      setError(`Las aplicaciones deben sumar el efectivo entregado. Aplicado ${ars(allocated)} · Entregado ${ars(cash)}.`);
      return;
    }
    if (cashAccount === 'personal' && (available === null || cash > available)) {
      setError('La caja personal no tiene saldo disponible para confirmar la entrega.');
      return;
    }
    setStage({ action: 'registerGroupedCashDelivery', deliveryId: crypto.randomUUID(), providerId, sourceProjectId, cashAccount,
      date: String(form.get('date')), detail: String(form.get('detail') || ''), amount: cash / 100, parts, applications });
  }

  async function confirm() {
    if (!stage || attempt.current) return;
    attempt.current = true;
    setBusy(true); setError('');
    try {
      const result = await portalAdminRequest(stage) as Delivery;
      onRecorded(result);
    } catch (error: any) {
      if (uncertain || ['functions/unavailable', 'functions/deadline-exceeded', 'functions/internal', 'functions/unknown'].includes(error.code)) {
        setUncertain(true);
        setError('No pudimos confirmar la respuesta. Reintentá con esta misma entrega.');
      } else setError(error.message || 'No se pudo registrar la entrega.');
    } finally { attempt.current = false; setBusy(false); }
  }

  return <div className="space-y-3 rounded-xl border border-slate-200 p-3 sm:p-4">
    <ArcaPaymentNotice targets={applications.filter(a => a.kind === 'payment')} />
    <h4 className="text-sm font-bold">{stage ? 'Revisá la entrega' : 'Registrar efectivo'}</h4>
    <form hidden={Boolean(stage)} onSubmit={event => { event.preventDefault(); prepare(new FormData(event.currentTarget)); }} className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="text-xs font-semibold">Proyecto de la caja<select required value={sourceProjectId} onChange={event => setSourceProjectId(event.target.value)} className={field}>
          <option value="">Elegí un proyecto</option>
          {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
        </select></label>
        <label className="text-xs font-semibold">Caja<select value={cashAccount} onChange={event => setCashAccount(event.target.value as Input['cashAccount'])} className={field}>
          <option value="personal">Mi caja del proyecto</option>{canUseGeneral && <option value="general">Caja General</option>}
        </select></label>
        <label className="text-xs font-semibold">Fecha de entrega<input required type="date" name="date" defaultValue={today} className={field}/></label>
      </div>
      {sourceProjectId && cashAccount === 'personal' && <p className="text-xs text-slate-600">{balanceError || (available === null ? 'Consultando saldo…' : `Disponible ${ars(available)}`)}</p>}
      <CashDeliveryParts />
      <label className="block text-xs font-semibold">Detalle opcional<input name="detail" maxLength={500} className={field}/></label>
      <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
        {!targets.length && <p className="p-3 text-sm text-slate-500">Este proveedor no tiene pagos o reintegros pendientes elegibles.</p>}
        {[...groups.values()].map(group => <section key={group[0].projectId} className="p-3">
          <h5 className="mb-2 text-xs font-bold text-slate-700">{group[0].projectName}</h5>
          {group.map(target => {
            const key = keyFor(target), checked = selected[key] !== undefined;
            return <div key={key} className="grid grid-cols-[1fr_auto] items-center gap-2 border-t border-slate-100 py-2">
              <label className="flex min-w-0 items-start gap-2 text-xs"><input type="checkbox" checked={checked}
                onChange={event => setSelected(previous => {
                  const next = { ...previous };
                  if (event.target.checked) next[key] = String(target.expectedBalance);
                  else delete next[key];
                  return next;
                })} />
                <span><span className={target.kind === 'reimbursement' ? 'font-bold text-amber-800' : 'font-bold text-blue-800'}>{category(target.kind)}</span>
                  <span className="block break-words">{target.concept}</span><span className="text-slate-500">Pendiente {ars(cents(target.expectedBalance))}</span></span>
              </label>
              {checked && <label className="text-[11px] font-semibold">Aplicar (ARS)
                <input required aria-label={`Importe para ${target.concept}`} type="number" min=".01" max={target.expectedBalance} step=".01"
                  value={selected[key]} onChange={event => setSelected(previous => ({ ...previous, [key]: event.target.value }))}
                  className={`${field} block w-28 tabular-nums`} />
              </label>}
            </div>;
          })}
        </section>)}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-sm">Aplicado {ars(allocated)}</strong>
        <div className="flex gap-2"><button type="button" className={secondary} onClick={onClose}>Cerrar</button>
          <button type="submit" className={primary} disabled={!applications.length}>Revisar entrega</button></div>
      </div>
    </form>
    {stage && <div className="space-y-3">
      <p className="text-sm"><strong>{ars(cents(stage.amount))}</strong> · {stage.date.split('-').reverse().join('/')} · {stage.cashAccount === 'general' ? 'Caja General' : 'Mi caja'} · {projects.find(project => project.id === stage.sourceProjectId)?.name}</p>
      <p className="text-xs text-slate-600">{stage.parts.ars > 0 && `Efectivo ARS ${ars(cents(stage.parts.ars))}`}{stage.parts.usd > 0 && ` · USD ${stage.parts.usd.toLocaleString('es-AR')} a ${stage.parts.rate.toLocaleString('es-AR')} ARS por dólar`}</p>
      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-xs">
        {stage.applications.map(app => <li key={keyFor(app)} className="flex flex-wrap justify-between gap-2 p-2">
          <span>{app.projectName} · <strong>{category(app.kind)}</strong> · {app.concept}</span>
          <span className="tabular-nums">{ars(cents(app.amount))} · Saldo {ars(cents(app.expectedBalance) - cents(app.amount))}</span>
        </li>)}
      </ul>
      <p className="text-xs text-slate-600">Se registrará una salida de caja y un recibo para el proveedor.</p>
      <div className="flex justify-end gap-2">
        {!uncertain && <button type="button" className={secondary} disabled={busy} onClick={() => { setStage(null); setError(''); }}>Editar distribución</button>}
        <button type="button" className={primary} disabled={busy} onClick={() => void confirm()}>{busy ? 'Registrando…' : uncertain ? 'Reintentar confirmación' : 'Confirmar entrega'}</button>
      </div>
    </div>}
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-2 text-sm text-rose-800">{error}</p>}
  </div>;
}

export function cashPartsFromForm(form: FormData, paymentAmount?: number) {
  const currency = form.get('currency') || 'ARS';
  return { ars: currency === 'ARS' && paymentAmount !== undefined ? paymentAmount : Number(form.get('ars') || 0),
    usd: Number(form.get('usd') || 0), rate: currency === 'ARS' ? 0 : Number(form.get('rate')) };
}

export function CashDeliveryParts({ usePaymentAmount = false }: { usePaymentAmount?: boolean }) {
  const [currency, setCurrency] = useState('ARS');
  return <div className="grid gap-2 sm:grid-cols-4">
    <label className="text-xs font-semibold">Efectivo entregado<select name="currency" value={currency} onChange={e => setCurrency(e.target.value)} className={field}>
      <option value="ARS">Pesos (ARS)</option><option value="USD">Dólares (USD)</option><option value="mixed">Pesos y dólares</option>
    </select></label>
    {currency !== 'USD' && !(currency === 'ARS' && usePaymentAmount)
      && <label className="text-xs font-semibold">Pesos (ARS)<input name="ars" type="number" min=".01" step=".01" required className={field}/></label>}
    {currency !== 'ARS' && <>
      <label className="text-xs font-semibold">Dólares (USD)<input name="usd" type="number" min=".01" step=".01" required className={field}/></label>
      <label className="text-xs font-semibold">ARS por dólar<input name="rate" type="number" min=".000001" step=".000001" required className={field}/></label>
    </>}
  </div>;
}

export function GroupedCashHistory({ providerId, deliveryId, recorded, onChanged }: {
  providerId?: string; deliveryId?: string; recorded?: Delivery | null; onChanged?: () => void;
}) {
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const refresh = () => deliveryId
    ? portalAdminRequest({ action: 'groupedCashDelivery', deliveryId }).then(result => setDeliveries([result]))
    : portalAdminRequest({ action: 'groupedCashDeliveries', providerId }).then(result => setDeliveries(result.deliveries));
  useEffect(() => { void refresh().catch(error => setError(error.message || 'No pudimos cargar las entregas.')); }, [providerId, deliveryId, recorded?.id]);
  const act = async (id: string, action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(id); setError('');
    try { await action(); await refresh(); }
    catch (error: any) { setError(error.message || 'No pudimos completar la acción.'); }
    finally { setBusy(''); }
  };
  return <div className="space-y-2">
    {recorded?.receiptError && <p role="status" className="rounded bg-amber-50 p-2 text-xs text-amber-900">{recorded.receiptError}</p>}
    {error && <p role="alert" className="text-xs text-rose-800">{error}</p>}
    {deliveries.map(delivery => <article key={delivery.id} className="space-y-2 rounded-lg border border-slate-200 p-3 text-xs">
      <div className="flex flex-wrap justify-between gap-2">
        <strong>{delivery.date.split('-').reverse().join('/')} · {ars(delivery.amountCents)} · {delivery.boxLabel} · {delivery.sourceProjectName}</strong>
        <span className={`rounded px-2 py-1 ${delivery.status !== 'cancelled' && delivery.receiptStatus === 'signed'
          ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}>
          {delivery.status === 'cancelled' ? 'Entrega anulada' : status(delivery.receiptStatus)}
        </span>
      </div>
      {delivery.receiptsOnly && <p className="text-slate-600">Recibo de reintegros registrados</p>}
      <details><summary className="cursor-pointer text-slate-600">{delivery.applications.length} {delivery.applications.length === 1 ? 'aplicación' : 'aplicaciones'}</summary>
        <ul className="mt-1 space-y-1">{delivery.applications.map(app => <li key={app.applicationId}>{app.projectName} · {category(app.kind)} · {app.concept} · {ars(app.amountCents)}</li>)}</ul>
      </details>
      {delivery.reportedDifference && <p className="rounded bg-amber-50 p-2 text-amber-900">Diferencia informada · {delivery.reportedDifference}</p>}
      <div className="flex flex-wrap gap-2">
        {delivery.fileAvailable && (delivery.signed ? ['original', 'signed', 'certificate'] : ['original']).map(artifact =>
          <button key={artifact} type="button" className={secondary} disabled={Boolean(busy)}
            onClick={() => void act(delivery.id, async () => downloadPortalFile(await portalAdminRequest({ action: 'cashReceiptFile', receiptId: delivery.receiptId, artifact })))}>
            {artifact === 'signed' ? 'PDF firmado' : artifact === 'certificate' ? 'Constancia de firma' : 'Ver recibo'}
          </button>)}
        {delivery.status !== 'cancelled' && ['preparing', 'waiting_identity', 'cancelled', 'replaced'].includes(delivery.receiptStatus) &&
          <button type="button" className={secondary} disabled={Boolean(busy)} onClick={() => void act(delivery.id, async () => {
            const result = await portalAdminRequest({ action: 'requestGroupedCashReceipt', deliveryId: delivery.id });
            if (result.receiptError) throw Error(result.receiptError);
          })}>Reintentar solicitud de firma</button>}
        {delivery.status !== 'cancelled' && delivery.receiptId && !delivery.signed && ['requested', 'preparing'].includes(delivery.receiptStatus) &&
          <button type="button" className={secondary} disabled={Boolean(busy)} onClick={() => {
            const reason = window.prompt('Motivo para anular la solicitud de firma');
            if (reason?.trim()) void act(delivery.id, () => portalAdminRequest({ action: 'cancelCashReceipt', receiptId: delivery.receiptId, reason }));
          }}>Anular solicitud</button>}
        {delivery.linkedToCT && <p className="text-slate-600">Salida vinculada a CT. La anulación requiere conciliación.</p>}
        {!delivery.linkedToCT && !delivery.receiptsOnly && delivery.status !== 'cancelled' && !delivery.signed && (!delivery.receiptId || ['cancelled', 'replaced'].includes(delivery.receiptStatus)) &&
          <button type="button" className={`${secondary} text-rose-700`} disabled={Boolean(busy)} onClick={() => {
            const reason = window.prompt('Motivo para anular la entrega y revertir sus aplicaciones y salida de caja');
            if (reason?.trim()) void act(delivery.id, async () => {
              await portalAdminRequest({ action: 'cancelGroupedCashDelivery', deliveryId: delivery.id, reason });
              onChanged?.();
            });
          }}>Anular entrega</button>}
      </div>
    </article>)}
  </div>;
}

export type { Delivery };
