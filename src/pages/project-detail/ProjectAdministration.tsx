import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { doc, getDoc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { getDownloadURL, ref } from 'firebase/storage';
import { db, storage } from '../../lib/firebase';
import { useAuth } from '../../context/AuthContext';
import { useAdministrativeDocuments } from '../../hooks/useAdministrativeDocuments';
import { AdministrativeDocumentList, AdministrativeDocumentUpload } from '../../components/AdministrativeDocumentControls';
import {
  administrationAction, administrationActionLabel, emptyProjectAdministration, invoiceBalance, localDateKey,
  normalizeProjectAdministration, resolvedInvoiceDueDate, unbilledAmount, validateAdministration,
  type CustomerCollection, type CustomerInvoice, type ProjectAdministrationRecord,
} from '../../lib/projectAdministration';
import { ProjectDialog } from './ProjectDialog';

const displayDate = (date: string) => date.split('-').reverse().join('/');
const button = 'min-h-11 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50';
const primary = 'min-h-11 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50';
const panel = 'rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5';

function upsert<T extends { id: string }>(rows: T[], draft: T) {
  return rows.some(item => item.id === draft.id)
    ? rows.map(item => item.id === draft.id ? draft : item)
    : [...rows, draft];
}

const today = () => localDateKey();
const money = (amount: number, currency: string) => new Intl.NumberFormat('es-AR', { style: 'currency', currency }).format(amount || 0);
const documentLink = (reference: string) => /^https:\/\//i.test(reference) ? <a href={reference} target="_blank" rel="noopener noreferrer" className="font-semibold text-blue-700 underline">Abrir respaldo</a> : reference || 'Sin respaldo';
const fileLink = (path?: string) => path ? <button type="button" className="font-semibold text-blue-700 underline" onClick={async () => {
  const tab = window.open('', '_blank');
  try {
    const url = await getDownloadURL(ref(storage, path));
    if (tab) tab.location.href = url;
    else window.location.href = url;
  } catch { tab?.close(); alert('No se pudo abrir el archivo.'); }
}}>Abrir archivo</button> : null;
const inputClass = 'min-w-0 w-full min-h-11 rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-blue-400 focus:outline-none';
const labelClass = 'block min-w-0 space-y-1 text-xs font-semibold text-slate-600';

type Props = { projectId: string; projectName: string; clientName?: string; isAdmin: boolean };

export function ProjectAdministration({ projectId, projectName, clientName, isAdmin }: Props) {
  const { user } = useAuth();
  const [record, setRecord] = useState<ProjectAdministrationRecord | null>(null);
  const [exists, setExists] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [settings, setSettings] = useState<ProjectAdministrationRecord | null>(null);
  const [invoiceDraft, setInvoiceDraft] = useState<CustomerInvoice | null>(null);
  const [collectionDraft, setCollectionDraft] = useState<CustomerCollection | null>(null);
  const projectDocuments = useAdministrativeDocuments('project', projectId);

  useEffect(() => {
    if (!isAdmin || !projectId) return;
    let active = true;
    setLoading(true);
    setRecord(null);
    setSettings(null);
    setInvoiceDraft(null);
    setCollectionDraft(null);
    setMessage('');
    setError('');
    getDoc(doc(db, 'projectAdministration', projectId)).then(snapshot => {
      if (!active) return;
      setExists(snapshot.exists());
      setRecord(normalizeProjectAdministration(projectId, snapshot.exists() ? snapshot.data() : emptyProjectAdministration(projectId)));
    }).catch(() => {
      if (active) setError('No pudimos leer la administración del proyecto. Reintentá antes de cargar datos.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [projectId, isAdmin]);

  if (!isAdmin) return null;
  if (loading) return <div className="rounded-xl border border-slate-200 bg-white p-6">Cargando administración…</div>;
  if (!record) return <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-rose-800">{error}</div>;

  const busy = saving || projectDocuments.uploading;
  const resetDraft = () => {
    setSettings(null);
    setInvoiceDraft(null);
    setCollectionDraft(null);
    setError('');
  };
  const close = () => {
    if (!busy) resetDraft();
  };

  const change = <K extends keyof ProjectAdministrationRecord>(key: K, value: ProjectAdministrationRecord[K]) => {
    setSettings(current => current ? { ...current, [key]: value } : current);
    setMessage('');
  };

  const save = async (source: ProjectAdministrationRecord, confirmation: string) => {
    if (busy) return;
    const candidate = { ...source, clientLegalName: clientName?.trim() || '' };
    const validation = validateAdministration(candidate);
    if (validation) { setError(validation); return; }
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const ref = doc(db, 'projectAdministration', projectId);
      const nextRevision = await runTransaction(db, async transaction => {
        const current = await transaction.get(ref);
        const revision = Number(current.data()?.revision || 0);
        if ((current.exists() && revision !== record.revision) || (!current.exists() && record.revision !== 0)) throw new Error('CONFLICT');
        transaction.set(ref, { ...candidate, revision: revision + 1, updatedBy: user?.email || '', updatedAt: serverTimestamp() });
        return revision + 1;
      });
      setRecord({ ...candidate, revision: nextRevision, updatedBy: user?.email || '' });
      setExists(true);
      setMessage(confirmation);
      resetDraft();
    } catch (cause) {
      setError(cause instanceof Error && cause.message === 'CONFLICT'
        ? 'Alguien actualizó este proyecto. Recargá la página para revisar los cambios antes de guardar.'
        : 'No se pudo guardar. Los datos siguen en pantalla para que puedas reintentar.');
    } finally { setSaving(false); }
  };

  const addInvoice = () => setInvoiceDraft({ id: crypto.randomUUID(), number: '', issueDate: today(), sentDate: '', portalDate: '', amount: 0, netAmount: null, currency: record.agreedCurrency || 'ARS', dueDate: '', documentRef: '', documentPath: '', ctRef: '' });
  const addCollection = (invoiceId: string) => setCollectionDraft({ id: crypto.randomUUID(), invoiceId, date: today(), appliedAmount: 0, netReceived: 0, withholding: 0, reference: '', documentRef: '' });
  const action = administrationAction(exists ? { ...record, clientLegalName: clientName?.trim() || '' } : null, today());
  const openInvoices = record.invoices.filter(invoice => invoiceBalance(record, invoice) > 0.009);
  const currencies = new Set<string>(record.invoices.map(invoice => invoice.currency));
  if (record.agreedAmount !== null && record.agreedCurrency) currencies.add(record.agreedCurrency);
  const totals = Array.from(currencies).map(currency => ({
    currency,
    billed: record.invoices.filter(invoice => invoice.currency === currency).reduce((sum, invoice) => sum + Number(invoice.amount || 0), 0),
    pending: openInvoices.filter(invoice => invoice.currency === currency).reduce((sum, invoice) => sum + invoiceBalance(record, invoice), 0),
  }));
  const remaining = unbilledAmount(record);
  const canInvoice = !!record.issuerEntity && record.issuerEntity !== 'Sin factura';
  const selectedInvoice = record.invoices.find(item => item.id === collectionDraft?.invoiceId);
  const originalCollection = record.collections.find(item => item.id === collectionDraft?.id);
  const availableInvoices = originalCollection
    ? record.invoices.filter(invoice => invoice.id === originalCollection.invoiceId || openInvoices.includes(invoice))
    : openInvoices;
  const footer = (label: string, onSave: () => void) => (
    <div className="sticky -bottom-4 mt-4 border-t border-slate-200 bg-white pt-3 pb-1 sm:-bottom-6">
      {error && <p role="alert" className="mb-2 text-sm font-semibold text-rose-700">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={button} disabled={busy} onClick={close}>Cancelar</button>
        <button type="button" className={primary} disabled={busy} onClick={onSave}>
          {saving ? 'Guardando…' : projectDocuments.uploading ? 'Subiendo…' : label}
        </button>
      </div>
    </div>
  );

  return <div className="space-y-4 text-sm text-slate-900 [overflow-wrap:anywhere]">
    <header className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">{clientName?.trim() || 'Cliente sin asignar'}</h2>
          <p className="text-slate-600">{record.issuerEntity || 'Falta elegir quién factura'} · <Link to="/clientes" className="font-semibold text-blue-700 hover:underline">Ver clientes</Link></p>
        </div>
        <button type="button" className={record.issuerEntity ? button : primary} onClick={() => setSettings(record)}>Datos de facturación</button>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-bold">{administrationActionLabel[action]}</span>
        {record.agreedAmount !== null && record.agreedCurrency && <span className="text-slate-600">
          {record.agreedAmountTaxBasis === 'net' ? 'Acordado sin IVA ' : 'Histórico con impuestos '}<b>{money(record.agreedAmount, record.agreedCurrency)}</b>
        </span>}
      </div>
      {totals.map(total => <dl key={total.currency} className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 tabular-nums sm:grid-cols-3">
        <div><dt className="text-xs text-slate-600">Por cobrar · {total.currency}</dt><dd className="text-base font-bold">{money(total.pending, total.currency)}</dd></div>
        <div><dt className="text-xs text-slate-600">Facturado · {total.currency}</dt><dd className="text-base font-semibold">{money(total.billed, total.currency)}</dd></div>
        {record.agreedCurrency === total.currency && record.agreedAmount !== null && <div className="col-span-2 sm:col-span-1">
          <dt className="text-xs text-slate-600">Por facturar sin IVA</dt><dd className="text-base font-semibold">{remaining === null ? 'A conciliar' : money(remaining, total.currency)}</dd>
        </div>}
      </dl>)}
    </header>
    {message && <p role="status" className="rounded-lg bg-emerald-50 px-4 py-2 font-medium text-emerald-800">{message}</p>}
    <section className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-bold">Facturas</h3>
        {canInvoice && <button type="button" onClick={addInvoice} className={primary}>Agregar factura</button>}
      </div>
      {!record.invoices.length && <p className="mt-2 text-slate-600">{!record.issuerEntity ? 'Elegí la empresa en Datos de facturación para cargar la primera factura.' : canInvoice ? 'Todavía no hay facturas.' : 'Este proyecto se configuró sin factura.'}</p>}
      {record.invoices.map(invoice => {
        const due = resolvedInvoiceDueDate(record, invoice);
        const balance = invoiceBalance(record, invoice);
        return <article key={invoice.id} className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <div className="min-w-0 space-y-1">
            <b>{invoice.number}</b>
            <p className="text-xs text-slate-600">Emitida {displayDate(invoice.issueDate)}
              {invoice.sentDate && <> · Enviada {displayDate(invoice.sentDate)}</>}
              {invoice.portalDate && <> · Portal {displayDate(invoice.portalDate)}</>}
              {!invoice.sentDate && !invoice.portalDate && ' · Sin presentar'}</p>
            <p className="text-xs text-slate-600">{invoice.documentRef && documentLink(invoice.documentRef)} {fileLink(invoice.documentPath)} {invoice.ctRef && 'CT ' + invoice.ctRef}</p>
          </div>
          <div className="sm:ml-auto sm:text-right">
            <p className="text-xs text-slate-600">Total {money(invoice.amount, invoice.currency)}</p>
            {balance > 0.009 ? <><b>Saldo {money(balance, invoice.currency)}</b>
              <p className={due && due < today() ? 'text-xs text-rose-700' : 'text-xs text-slate-600'}>
                {due ? 'Vencimiento ' + displayDate(due) + (invoice.dueDate ? '' : ' (calculado)') : 'Plazo sin confirmar'}
              </p></> : <b className="text-emerald-700">Cobrada</b>}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} aria-label={'Editar factura ' + invoice.number} onClick={() => setInvoiceDraft({ ...invoice })}>Editar</button>
            {balance > 0.009 && <button type="button" className={button + ' text-blue-700'} aria-label={'Registrar cobro de ' + invoice.number} onClick={() => addCollection(invoice.id)}>Registrar cobro</button>}
          </div>
        </article>;
      })}
    </section>
    {(record.invoices.length > 0 || record.collections.length > 0) && <section className={panel}>
      <h3 className="text-base font-bold">Cobros y retenciones</h3>
      {!record.collections.length && <p className="mt-2 text-slate-600">Registrá los cobros desde cada factura.</p>}
      {record.collections.map(item => {
        const invoice = record.invoices.find(candidate => candidate.id === item.invoiceId);
        const currency = invoice?.currency || 'ARS';
        return <article key={item.id} className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
          <div><b>{invoice?.number || 'Factura no encontrada'} · {displayDate(item.date)}</b>
            <p className="text-xs text-slate-600">{item.reference || 'Sin referencia'} · {documentLink(item.documentRef)}</p></div>
          <div className="sm:ml-auto sm:text-right"><b>Aplicado {money(item.appliedAmount, currency)}</b>
            <p className="text-xs text-slate-600">Neto {money(item.netReceived, currency)} · Retención {money(item.withholding, currency)}</p></div>
          <button type="button" className={button} aria-label={'Editar cobro de ' + invoice?.number} onClick={() => setCollectionDraft({ ...item })}>Editar</button>
        </article>;
      })}
    </section>}
    <details className={panel}>
      <summary className="cursor-pointer font-semibold">Archivos administrativos</summary>
      <div className="mt-3"><AdministrativeDocumentList {...projectDocuments} /></div>
    </details>

    {settings && <ProjectDialog title="Datos de facturación" onClose={close} dismissOnBackdrop={false}>
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className={labelClass}><span>Cliente del proyecto</span><div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900">{clientName?.trim() || 'Completá el cliente en los datos del proyecto'}</div></div>
          <label className={labelClass}>Empresa que factura<select className={inputClass} value={['Gran Berta SRL', 'BANI VFX LLC', 'Sin factura'].includes(settings.issuerEntity) ? settings.issuerEntity : ''} onChange={event => change('issuerEntity', event.target.value)}><option value="">Seleccionar</option><option value="Gran Berta SRL">Gran Berta SRL</option><option value="BANI VFX LLC">BANI VFX LLC</option><option value="Sin factura">Sin factura</option></select></label>
          <label className={labelClass}>Total a facturar · sin IVA<input className={inputClass} type="number" min="0" step="0.01" value={settings.agreedAmountTaxBasis === 'net' ? settings.agreedAmount ?? '' : ''} onChange={event => setSettings(current => current ? { ...current, agreedAmount: event.target.value === '' ? null : Number(event.target.value), agreedAmountTaxBasis: 'net' } : current)} placeholder="Importe neto aprobado" /></label>
          <label className={labelClass}>Moneda<select className={inputClass} value={settings.agreedCurrency} onChange={event => change('agreedCurrency', event.target.value as ProjectAdministrationRecord['agreedCurrency'])}><option value="">Sin confirmar</option><option value="ARS">ARS</option><option value="USD">USD</option></select></label>
          <label className={labelClass}>Días de pago<input className={inputClass} type="number" min="0" step="1" value={settings.paymentTermDays ?? ''} onChange={event => change('paymentTermDays', event.target.value === '' ? null : Number(event.target.value))} placeholder="Sin confirmar" /></label>
        </div>
        <p className="text-xs text-slate-500">Cargá el acuerdo sin IVA y cada factura por su importe final.</p>
        {settings.agreedAmountTaxBasis === 'gross' && settings.agreedAmount !== null && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">El importe histórico de {money(settings.agreedAmount, settings.agreedCurrency || 'ARS')} incluía impuestos. Verificá el neto antes de completarlo; no se convierte automáticamente.</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1"><p className="text-xs font-semibold text-slate-600">Propuesta aprobada</p><AdministrativeDocumentUpload kind="agreement" title={`${projectName} · Propuesta aprobada`} upload={projectDocuments.upload} uploading={projectDocuments.uploading} onUploaded={document => change('agreementFilePath', document.path)} />{fileLink(settings.agreementFilePath)}</div>
          <div className="space-y-1"><p className="text-xs font-semibold text-slate-600">Orden de compra</p><AdministrativeDocumentUpload kind="purchase_order" title={`${projectName} · Orden de compra`} upload={projectDocuments.upload} uploading={projectDocuments.uploading} onUploaded={document => setSettings(current => current ? { ...current, orderFilePath: document.path, orderStatus: 'confirmed' } : current)} />{fileLink(settings.orderFilePath)}</div>
        </div>
        <label className={labelClass}>Nota sobre la orden de compra<input className={inputClass} value={settings.orderRef} onChange={event => change('orderRef', event.target.value)} placeholder="Aclaración opcional" /></label>
        <label className={labelClass}>Requisitos para facturar<textarea className={inputClass} rows={2} value={settings.billingRequirement} onChange={event => change('billingRequirement', event.target.value)} placeholder="OC, recepción, portal u otro requisito" /></label>
        <label className={labelClass}>Notas administrativas<textarea className={inputClass} rows={3} value={settings.notes} onChange={event => change('notes', event.target.value)} /></label>
      </fieldset>
      {footer('Guardar datos', () => save(settings, 'Datos de facturación guardados.'))}
    </ProjectDialog>}
    {invoiceDraft && <ProjectDialog title="Factura del cliente" onClose={close} dismissOnBackdrop={false}>
      <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
        <label className={labelClass}>Número<input className={inputClass} value={invoiceDraft.number} onChange={event => setInvoiceDraft({ ...invoiceDraft, number: event.target.value })} /></label>
        <label className={labelClass}>Fecha de emisión<input className={inputClass} type="date" value={invoiceDraft.issueDate} onChange={event => setInvoiceDraft({ ...invoiceDraft, issueDate: event.target.value })} /></label>
        <label className={labelClass}>Importe final<input className={inputClass} type="number" min="0" step="0.01" value={invoiceDraft.amount || ''} onChange={event => setInvoiceDraft({ ...invoiceDraft, amount: Number(event.target.value) })} /></label>
        <label className={labelClass}>Neto sin IVA<input className={inputClass} type="number" min="0" step="0.01" value={invoiceDraft.netAmount ?? ''} onChange={event => setInvoiceDraft({ ...invoiceDraft, netAmount: event.target.value === '' ? null : Number(event.target.value) })} placeholder="Para comparar con el total aprobado" /></label>
        <label className={labelClass}>Moneda<select className={inputClass} value={invoiceDraft.currency} onChange={event => setInvoiceDraft({ ...invoiceDraft, currency: event.target.value as CustomerInvoice['currency'] })}><option value="ARS">ARS</option><option value="USD">USD</option></select></label>
        <label className={labelClass}>Enviada por correo<input className={inputClass} type="date" value={invoiceDraft.sentDate} onChange={event => setInvoiceDraft({ ...invoiceDraft, sentDate: event.target.value })} /></label>
        <label className={labelClass}>Cargada al portal<input className={inputClass} type="date" value={invoiceDraft.portalDate} onChange={event => setInvoiceDraft({ ...invoiceDraft, portalDate: event.target.value })} /></label>
        <label className={labelClass}>Vencimiento verificado<input className={inputClass} type="date" value={invoiceDraft.dueDate} onChange={event => setInvoiceDraft({ ...invoiceDraft, dueDate: event.target.value })} /></label>
        <label className={labelClass}>Referencia del PDF<input className={inputClass} value={invoiceDraft.documentRef} onChange={event => setInvoiceDraft({ ...invoiceDraft, documentRef: event.target.value })} /></label>
        <div className="space-y-1"><p className="text-xs font-semibold text-slate-600">PDF de nuestra factura</p><AdministrativeDocumentUpload kind="invoice" title={`${projectName} · Factura ${invoiceDraft.number || 'sin número'}`} upload={projectDocuments.upload} uploading={projectDocuments.uploading} onUploaded={document => setInvoiceDraft(current => current ? { ...current, documentPath: document.path } : current)} />{fileLink(invoiceDraft.documentPath)}</div>
        <label className={labelClass}>Referencia en Control Total<input className={inputClass} value={invoiceDraft.ctRef} onChange={event => setInvoiceDraft({ ...invoiceDraft, ctRef: event.target.value })} /></label>
      </fieldset>
      <p className="mt-3 text-xs text-slate-600">Indicá una referencia o adjuntá el PDF. Dejá el vencimiento vacío si todavía no está confirmado.</p>
      {footer('Guardar factura', () => save({ ...record, invoices: upsert(record.invoices, invoiceDraft) }, 'Factura ' + invoiceDraft.number + ' guardada.'))}
    </ProjectDialog>}
    {collectionDraft && <ProjectDialog title="Cobro del cliente" onClose={close} dismissOnBackdrop={false}>
      <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
        <label className={labelClass}>Factura<select className={inputClass} value={collectionDraft.invoiceId} onChange={event => setCollectionDraft({ ...collectionDraft, invoiceId: event.target.value })}>{availableInvoices.map(invoice => <option key={invoice.id} value={invoice.id}>{invoice.number} · {invoice.currency}</option>)}</select></label>
        <label className={labelClass}>Fecha de cobro<input className={inputClass} type="date" value={collectionDraft.date} onChange={event => setCollectionDraft({ ...collectionDraft, date: event.target.value })} /></label>
        <label className={labelClass}>Neto recibido<input className={inputClass} type="number" min="0" step="0.01" value={collectionDraft.netReceived || ''} onChange={event => { const netReceived = Number(event.target.value); setCollectionDraft({ ...collectionDraft, netReceived, appliedAmount: Math.round((netReceived + collectionDraft.withholding) * 100) / 100 }); }} /></label>
        <label className={labelClass}>Retención<input className={inputClass} type="number" min="0" step="0.01" value={collectionDraft.withholding || ''} onChange={event => { const withholding = Number(event.target.value); setCollectionDraft({ ...collectionDraft, withholding, appliedAmount: Math.round((collectionDraft.netReceived + withholding) * 100) / 100 }); }} /></label>
        <label className={labelClass}>Referencia bancaria / CT<input className={inputClass} value={collectionDraft.reference} onChange={event => setCollectionDraft({ ...collectionDraft, reference: event.target.value })} /></label>
        <label className={labelClass}>Comprobante / certificado<input className={inputClass} value={collectionDraft.documentRef} onChange={event => setCollectionDraft({ ...collectionDraft, documentRef: event.target.value })} /></label>
      </fieldset>
      {selectedInvoice && <div className="mt-4 rounded-lg bg-slate-50 p-3 tabular-nums">
        <p>Neto + retención · <b>{money(collectionDraft.appliedAmount, selectedInvoice.currency)}</b></p>
        <p className="mt-1 text-xs text-slate-600">Saldo actual de la factura · {money(invoiceBalance(record, selectedInvoice), selectedInvoice.currency)}</p>
      </div>}
      {footer('Guardar cobro', () => save({ ...record, collections: upsert(record.collections, collectionDraft) }, 'Cobro guardado.'))}
    </ProjectDialog>}
  </div>;
}
