import type { PaymentExpenseTarget } from '../lib/providerPaymentSelection';
import { useAuth } from '../context/AuthContext';
import { canAccessGeneralCash } from '../lib/generalCashAccess';
import { portalAdminRequest } from '../lib/providerPortal';
import { useEffect, useMemo, useRef, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { Plus } from 'lucide-react';
import { ProviderFinancialRecordList } from './ProviderFinancialRecordList';
import { ProviderDocumentUploadForm } from './ProviderDocumentUploadForm';
import { allocateProviderDocument } from '../lib/providerDocumentSelection';
import { db } from '../lib/firebase';
import { ProviderPaymentForm } from './ProviderPaymentForm';
import { GroupedCashForm, GroupedCashHistory, type Delivery } from './ProviderGroupedCash';
import { SettledCashReceiptForm } from './SettledCashReceiptForm';
import { providerDisplayName } from '../lib/providerConstants';
import { authorizationCoversLine, authorizationCoversWork, isCurrentPayoutAuthorization, type WorkAuthorization } from '../lib/providerWorkAuthorizations';
import { discardStagedProviderFile, expenseAllocationKey, moneyCents, openProviderFile, providerFileHash, providerFinanceRequest, uploadProviderFile, validateProviderFile } from '../lib/providerFinance';

const localToday = () => { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };
type Kind = 'invoice' | 'payment' | 'other' | 'cash' | 'settled-receipt';
const financeActions: { kind: Kind; label: string }[] = [
  { kind: 'invoice', label: 'Factura' }, { kind: 'payment', label: 'Pago' },
  { kind: 'cash', label: 'Registrar efectivo' }, { kind: 'settled-receipt', label: 'Solicitar recibo' },
  { kind: 'other', label: 'Comprobante' },
];

export function ProviderFinancePanel({ provider, lines, cashProjects = [], onChanged, paymentTarget }: { provider: any; lines: any[]; cashProjects?: { id: string; name: string }[]; onChanged?: () => void; paymentTarget?: PaymentExpenseTarget }) {
  const { user } = useAuth();
  const canUseGeneralCash = canAccessGeneralCash(user?.email);
  const [authorizations, setAuthorizations] = useState<WorkAuthorization[]>([]);
  const [records, setRecords] = useState<any[]>([]);
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [kind, setKind] = useState<Kind | null>(paymentTarget ? 'payment' : null);
  const [invoiceScope, setInvoiceScope] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const paymentReceipt = useRef<File | null>(null);
  const attempt = useRef<{ id: string; payload?: Record<string, unknown>; file?: { path: string } }>({ id: crypto.randomUUID() });
  const [uncertain, setUncertain] = useState(false);
  const [formVersion, setFormVersion] = useState(0);
  useEffect(() => {
    let active = true;
    setAuthorizations([]);
    portalAdminRequest({ action: 'authorizations', providerId: provider.id })
      .then(result => { if (active) setAuthorizations(result.authorizations); })
      .catch(() => { if (active) setAuthorizations([]); });
    return () => { active = false; };
  }, [provider.id, formVersion]);
  useEffect(() => onSnapshot(query(collection(db, 'providerFinancialRecords'), where('providerId', '==', provider.id)), snapshot => {
    setRecords(snapshot.docs.map(row => ({ id: row.id, ...row.data() })).sort((a: any, b: any) => b.date.localeCompare(a.date)));
  }, () => setError('No se pudo consultar la documentación compartida.')), [provider.id]);
  const expenses = useMemo(() => lines.filter(line => line.expenseId && line.collectionName), [lines]);
  const currentAuthorizations = provider.type === 'persona' ? authorizations.filter(isCurrentPayoutAuthorization) : [];
  const invoiceAuthorizations = currentAuthorizations.filter(a => expenses.some(line => authorizationCoversLine(a, line)));
  const invoiceAuthority = invoiceAuthorizations.find(a => a.id === invoiceScope);
  const invoiceLines = invoiceAuthority ? expenses.filter(line => authorizationCoversLine(invoiceAuthority, line))
    : invoiceScope === 'own' ? expenses.filter(line => !line.item?.thirdPartyPayoutRequired) : expenses;
  const [target, setTarget] = useState(paymentTarget);
  const start = (value: Kind) => {
    setTarget(undefined);
    setKind(value); setInvoiceScope(''); setError(''); setUncertain(false);
    attempt.current = { id: crypto.randomUUID() };
    paymentReceipt.current = null;
    setFormVersion(value => value + 1);
  };
  const saveDocument = async (file: File | null, projectIds: string[]) => {
    if (!kind || (kind !== 'invoice' && kind !== 'other') || busy) return;
    setError(''); setBusy(true);
    try {
      if (!attempt.current.payload) {
        if (!file) throw Error('Adjuntá el documento.');
        validateProviderFile(file);
        if (kind === 'invoice' && invoiceScope && invoiceScope !== 'own' && !invoiceAuthority)
          throw Error('Volvé a elegir la autorización vigente para esta factura.');
        const allocations = allocateProviderDocument(kind === 'invoice' ? invoiceLines : expenses, kind, projectIds, records);
        const candidates = kind === 'invoice' && provider.type === 'persona' && invoiceScope !== 'own' ? currentAuthorizations.filter(a =>
          (!invoiceAuthority || a.id === invoiceAuthority.id) && allocations.every(row => authorizationCoversWork(a, row))) : [];
        const required = kind === 'invoice' && expenses.some(line => line.item?.thirdPartyPayoutRequired
          && allocations.some(row => expenseAllocationKey(row) === expenseAllocationKey(line)));
        if (candidates.length > 1) throw Error('Estos trabajos tienen más de un emisor autorizado. Revisá su autorización antes de cargar la factura.');
        if (required && !candidates.length) throw Error('Elegí trabajos cubiertos por la misma autorización vigente del tercero.');
        const net = allocations.reduce((sum, row) => sum + moneyCents(row.amount), 0) / 100;
        attempt.current.payload = { action: 'create', id: attempt.current.id, kind, providerId: provider.id, documentOnly: true,
          date: localToday(), net, allocations, ...(candidates.length === 1 ? { thirdPartyAuthorizationId: candidates[0].id } : {}) };
      }
      if (file && !attempt.current.file) attempt.current.file = await uploadProviderFile(provider.id, attempt.current.id, file);
      await providerFinanceRequest({ ...attempt.current.payload, file: attempt.current.file || null });
      setKind(null); setUncertain(false); onChanged?.();
    } catch (error: any) {
      const isNetwork = ['functions/unavailable', 'functions/deadline-exceeded', 'functions/internal', 'storage/retry-limit-exceeded'].includes(error.code);
      if (isNetwork || uncertain) setUncertain(true);
      else { await discardStagedProviderFile(attempt.current.file); attempt.current = { id: crypto.randomUUID() }; setUncertain(false); }
      throw new Error(error.message || 'No se pudo guardar el documento.');
    } finally { setBusy(false); }
  };
  const cancel = async (record: any) => {
    const reason = window.prompt('Motivo de anulación. Se retirarán las aplicaciones de todos los proyectos y se conservará el original.');
    if (!reason?.trim()) return;
    setBusy(true); setError('');
    try { await providerFinanceRequest({ action: 'cancel', id: record.id, reason }); onChanged?.(); }
    catch (error: any) { setError(error.message || 'No se pudo anular.'); }
    finally { setBusy(false); }
  };
  const savePayment = async (payload: Record<string, unknown> | null, receipt: File | null) => {
    if (busy) return;
    setError(''); setBusy(true);
    try {
      if (!attempt.current.payload) {
        if (!payload) throw Error('Volvé a abrir la carga del pago.');
        if (!receipt) throw Error('Adjuntá el comprobante de pago.');
        const reference = `comprobante-${await providerFileHash(receipt)}`;
        attempt.current.payload = { ...payload, action: 'create', id: attempt.current.id, kind: 'payment', providerId: provider.id,
          reference };
        paymentReceipt.current = receipt;
      }
      if (paymentReceipt.current && !attempt.current.file) attempt.current.file = await uploadProviderFile(provider.id, attempt.current.id, paymentReceipt.current);
      await providerFinanceRequest({ ...attempt.current.payload, file: attempt.current.file || null });
      setKind(null); setUncertain(false); onChanged?.();
    } catch (error: any) {
      const isNetwork = ['functions/unavailable', 'functions/deadline-exceeded', 'functions/internal', 'storage/retry-limit-exceeded'].includes(error.code);
      if (isNetwork || uncertain) setUncertain(true);
      else { await discardStagedProviderFile(attempt.current.file); attempt.current = { id: crypto.randomUUID() }; setUncertain(false); }
      setError(error.message || 'No se pudo registrar el pago.');
    } finally { setBusy(false); }
  };
  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="text-sm font-medium text-slate-500">{providerDisplayName(provider)}</h3>
      <div className="flex flex-wrap gap-2">{financeActions.map(({ kind: value, label }) => <button key={value} type="button" disabled={busy || uncertain || kind === 'cash' || kind === 'settled-receipt'} onClick={() => start(value)} className={`flex items-center gap-1 rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-40 ${value === 'invoice' ? 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}><Plus size={14}/>{label}</button>)}</div>
    </div>
    {error && <p role="alert" className="rounded bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {kind === 'payment' && <div key={formVersion}><ProviderPaymentForm authorizations={currentAuthorizations} provider={provider} lines={expenses} target={target} invoices={records} busy={busy} uncertain={uncertain} onClose={() => setKind(null)} onCash={() => start('cash')} onSave={savePayment}/></div>}
    {kind === 'cash' && <GroupedCashForm providerId={provider.id} projects={cashProjects} lines={lines} canUseGeneral={canUseGeneralCash}
      today={localToday()} onClose={() => setKind(null)} onRecorded={saved => { setDelivery(saved); setKind(null); onChanged?.(); }} />}
    {kind === 'settled-receipt' && <SettledCashReceiptForm providerId={provider.id} lines={lines} onClose={() => setKind(null)}
      onRequested={saved => { setDelivery(saved); setKind(null); }} />}
    {kind === 'invoice' && invoiceAuthorizations.length > 0 && <label className="block text-sm">
      Trabajos para facturar
      <select className="mt-1 block w-full rounded-lg border border-slate-200 p-2 text-sm" value={invoiceScope} disabled={busy || uncertain} onChange={event => setInvoiceScope(event.target.value)}>
        <option value="">Todos los trabajos</option>
        <option value="own">Facturación propia</option>
        {invoiceAuthorizations.map(a => <option key={a.id} value={a.id}>{a.content.party.name} · {a.effectiveWorkKeys?.length ?? a.content.workKeys?.length} trabajos</option>)}
      </select>
    </label>}
    {(kind === 'invoice' || kind === 'other') && <div key={`${formVersion}/${invoiceScope}`}><ProviderDocumentUploadForm kind={kind} lines={kind === 'invoice' ? invoiceLines : expenses} records={records} busy={busy} uncertain={uncertain} onClose={() => setKind(null)} onSave={saveDocument} /></div>}
    <GroupedCashHistory providerId={provider.id} recorded={delivery} onChanged={onChanged} />
    <ProviderFinancialRecordList canCancelGeneralCash={canUseGeneralCash} records={records} busy={busy || uncertain} onOpen={openProviderFile} onCancel={cancel} />
  </section>;
}
