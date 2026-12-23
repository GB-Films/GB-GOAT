import { useMemo, useState, type FormEvent } from 'react';
import { authorizationCoversLine, authorizationCoversWork, type WorkAuthorization } from '../lib/providerWorkAuthorizations';
import { ArcaPaymentNotice } from './ArcaPaymentNotice';
import { X } from 'lucide-react';
import { allocateProviderPayment, paymentProjectChoices, type PayableProviderLine, type PaymentExpenseTarget } from '../lib/providerPaymentSelection';
import { moneyCents } from '../lib/sharedAllocations';
import { validateProviderFile } from '../lib/providerFinance';
import { providerDisplayName } from '../lib/providerConstants';

const inputClass = 'w-full rounded border border-slate-200 px-3 py-2 text-sm focus:border-slate-600 outline-none';
const money = (value: number) => (value / 100).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const today = () => { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };

export function ProviderPaymentForm({ authorizations=[], provider, lines, invoices, busy, uncertain, onClose, onCash, onSave, target }: {
  target?: PaymentExpenseTarget; authorizations?: WorkAuthorization[]; provider: any; lines: PayableProviderLine[]; invoices: any[]; busy: boolean; uncertain: boolean;
  onClose: () => void; onCash: () => void; onSave: (payload: Record<string, unknown> | null, file: File | null) => Promise<void>;
}) {
  const eligibleLines = useMemo(() => target ? lines.filter(line => line.projectId === target.projectId
    && line.collectionName === target.collectionName && line.expenseId === target.expenseId) : lines, [lines, target]);
  const activeAuthorizations = authorizations.filter(a => eligibleLines.some(line => line.debt > 0 && authorizationCoversLine(a, line)));
  const [chosenAuthorization, setAuthorizationId] = useState<string | null>(null);
  const authorizationId = chosenAuthorization ?? (target && activeAuthorizations.length === 1 ? activeAuthorizations[0].id : '');
  const authority = activeAuthorizations.find(a => a.id === authorizationId);
  const scopedLines = useMemo(() => authority ? eligibleLines.filter(line => authorizationCoversLine(authority, line)) : eligibleLines, [authority, eligibleLines]);
  const projects = useMemo(() => paymentProjectChoices(scopedLines), [scopedLines]);
  const [selectedIds, setSelectedIds] = useState(() => projects.map(project => project.id));
  const [amountOverride, setAmountOverride] = useState<string | null>(null);
  const selectedBalance = projects.filter(project => selectedIds.includes(project.id)).reduce((sum, project) => sum + project.balanceCents, 0);
  const amount = amountOverride ?? String(selectedBalance / 100);
  const [date, setDate] = useState(today);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [preparing, setPreparing] = useState(false);
  const disabled = busy || uncertain || preparing;
  const chooseProjects = (ids: string[]) => { setSelectedIds(ids); setAmountOverride(null); setError(''); };
  const chooseAuthority = (id: string) => {
    const selected = activeAuthorizations.find(a => a.id === id);
    setAuthorizationId(id);
    chooseProjects(paymentProjectChoices(selected ? eligibleLines.filter(line => authorizationCoversLine(selected, line)) : eligibleLines).map(project => project.id));
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || preparing) return;
    if (uncertain) { await onSave(null, null); return; }
    setError(''); setPreparing(true);
    try {
      if (target && !authority) throw Error('Elegí la autorización vigente de esta fila.');
      const allocations = allocateProviderPayment(scopedLines, selectedIds, Number(amount),
        authority ? invoices.filter(invoice => invoice.issuerCuit === authority.content.party.cuit) : invoices);
      if (!file) throw Error('Adjuntá el comprobante de pago.');
      validateProviderFile(file);
      const beneficiaries = allocations.map(row => invoices.find(invoice => invoice.id === row.invoiceId)?.payeeName).filter(Boolean);
      const payeeName = beneficiaries.length === allocations.length && new Set(beneficiaries).size === 1 ? beneficiaries[0] : providerDisplayName(provider);
      if(authorizationId&&(!authority||allocations.some(a=>!authorizationCoversWork(authority, a))))throw Error('La autorización no incluye todos los trabajos seleccionados.');
      if (authority && allocations.length > 1 && allocations.some(a => !a.invoiceId)) throw Error('Para usar una factura adjunta, registrá el pago de esa fila por separado desde Pagos.');
      await onSave({ ...(authority?{thirdPartyAuthorizationId:authority.id}:{}), date, method: 'transfer', currency: 'ARS', exchangeRate: 1, net: Number(amount), total: Number(amount),
        withheld: 0, fee: 0, payeeName:authority?.content.party.name||payeeName,
        payeeCuit: authority?.content.party.cuit || '',
        account: authority ? (authority.content.party.cbu || authority.content.party.alias) : 'Comprobante bancario',
        cashProjectId: '', allocations,
        notes: 'Pago aplicado al saldo del proveedor en pesos. Comprobante adjunto; el importe aplicado corresponde al costo de GOAT, sin presumir el débito bancario ni el IVA.',
      }, file);
    } catch (error: any) { setError(error.message || 'No se pudo preparar el pago.'); }
    finally { setPreparing(false); }
  };
  return <form onSubmit={submit} className="rounded-lg border border-slate-200 p-4 space-y-4">
    <ArcaPaymentNotice targets={projects.filter(project => selectedIds.includes(project.id)).flatMap(project =>
      project.lines.map(line => ({ projectId: line.projectId, collectionName: line.collectionName, itemId: line.expenseId })))} />
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="text-sm font-bold">Registrar transferencia</h4>
      <div className="flex items-center gap-3">
        {!target && <button type="button" disabled={disabled} onClick={onCash} className="text-xs font-semibold text-blue-700 hover:underline disabled:opacity-50">Registrar efectivo</button>}
        <button type="button" disabled={disabled} onClick={onClose} aria-label="Cerrar carga"><X size={18}/></button>
      </div>
    </div>
    {error && <p role="alert" className="rounded bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    <fieldset disabled={disabled} className="space-y-4 disabled:opacity-60">
      {activeAuthorizations.length>0&&<label className="block text-xs">Beneficiario del pago<select className={inputClass} value={authorizationId} onChange={e=>chooseAuthority(e.target.value)}><option value="">{target ? 'Elegí el beneficiario autorizado' : 'El proveedor / beneficiario habitual'}</option>{activeAuthorizations.map(a=><option key={a.id} value={a.id}>{a.content.party.name} · Autorización firmada</option>)}</select></label>}
      {authorizationId && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">{activeAuthorizations.filter(a => a.id === authorizationId).map(a => <p key={a.id}><strong>Destino aprobado: {a.content.party.name}</strong><br />CUIT {a.content.party.cuit} · Cuenta {a.content.party.cbu || a.content.party.alias}<br />GOAT verifica la factura de esta fila al guardar.</p>)}</div>}
      {!projects.length ? <p className="rounded bg-emerald-50 p-3 text-sm text-emerald-800">Este proveedor no tiene saldos pendientes.</p> : <>
        {!target && <div className="space-y-2">
          <div className="flex items-center justify-between text-xs"><span className="font-bold">Proyectos a pagar</span><button type="button" className="text-blue-700 hover:underline" onClick={() => chooseProjects(selectedIds.length === projects.length ? [] : projects.map(project => project.id))}>{selectedIds.length === projects.length ? 'Limpiar' : 'Seleccionar todos'}</button></div>
          {projects.map(project => <label key={project.id} className={`flex items-center gap-3 rounded border p-3 text-sm ${selectedIds.includes(project.id) ? 'border-indigo-200 bg-indigo-50/30' : 'border-slate-100'}`}>
            <input type="checkbox" checked={selectedIds.includes(project.id)} onChange={event => chooseProjects(event.target.checked ? [...selectedIds, project.id] : selectedIds.filter(id => id !== project.id))}/>
            <span className="min-w-0 flex-1"><strong>{project.name}</strong><span className="block text-xs text-slate-500">{project.lines.map(line => line.description).join(' · ')}</span></span>
            <span className="shrink-0 font-mono">${money(project.balanceCents)}</span>
          </label>)}
          <p className="text-right text-sm font-bold">Saldo seleccionado: ${money(selectedBalance)}</p>
        </div>}
        <div className="grid gap-3 md:grid-cols-2">
          <label className="block space-y-1"><span className="block text-xs text-slate-500">Importe a aplicar (pesos)</span><input type="number" min="0.01" max={selectedBalance / 100} step="0.01" required value={amount} onChange={event => setAmountOverride(event.target.value)} className={inputClass}/></label>
          <label className="block space-y-1"><span className="block text-xs text-slate-500">Fecha de pago</span><input type="date" required value={date} onChange={event => setDate(event.target.value)} className={inputClass}/></label>
        </div>
        <label className="block space-y-1"><span className="block text-xs text-slate-500">Comprobante de pago · PDF o imagen · hasta 2 MB</span><input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" required onChange={event => setFile(event.target.files?.[0] || null)} className="block w-full text-sm"/></label>
        {moneyCents(amount) > 0 && moneyCents(amount) < selectedBalance && <p className="text-xs text-slate-500">Pago parcial: se aplicará a los proyectos seleccionados en el orden mostrado. El resto conservará su saldo.</p>}
      </>}
    </fieldset>
    {uncertain && <p className="text-sm text-amber-800">No se confirmó la respuesta. Reintentá para recuperar el mismo pago sin duplicarlo.</p>}
    <button type="submit" disabled={busy || preparing || ((!projects.length || Boolean(target && !authorizationId)) && !uncertain)} className="rounded bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{busy || preparing ? 'Guardando…' : uncertain ? 'Verificar / reintentar' : 'Registrar pago'}</button>
  </form>;
}
