import { useEffect, useState } from 'react';
import { downloadPortalFile, portalAdminRequest } from '../lib/providerPortal';
import { cashReceiptStatus } from '../lib/cashPaymentReceipts';

type Recipient = { providerId:string; name:string; fixed?:boolean; ready?:boolean; blocked?:string };
type Entry = {
  receiptId:string; reference:string; date:string; period:string; kind:string; name:string; concept:string;
  parts:{arsCents:number; usdCents:number; rate:number}; deliveredBy:string; status:string; difference:string;
};
const currencyText = (amount:number, currency:string) => currency + ' ' + amount.toLocaleString('es-AR',{minimumFractionDigits:2,maximumFractionDigits:2});
const field = 'block w-full min-w-0 mt-1 rounded-lg border bg-white p-2 text-sm';
const button = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50';
const today = () => new Intl.DateTimeFormat('en-CA',{timeZone:'America/Argentina/Buenos_Aires',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());

export function GeneralCashBook() {
  const [open,setOpen] = useState(false);
  const [month,setMonth] = useState(today().slice(0,7));
  const [data,setData] = useState<{history:Entry[];people:Recipient[];totals:Pick<Entry['parts'],'arsCents'|'usdCents'>}>();
  const [refresh,setRefresh] = useState(0);
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState('');
  const [problem,setProblem] = useState('');
  const [providerId,setProvider] = useState('');
  const [kind,setKind] = useState('');
  const [currency,setCurrency] = useState('ARS');
  const [formVersion,setVersion] = useState(0);
  const selected = data?.people.find(p=>p.providerId===providerId);
  useEffect(()=>{
    if (!open || !month) return;
    let stale=false;
    setProblem('');
    portalAdminRequest({action:'generalCashBook',month}).then(result=>{
      if (!stale) setData(result);
    }).catch(e=>{if(!stale){setData(undefined);setProblem(e.message || 'No se pudo consultar la caja.');}});
    return ()=>{stale=true;};
  },[open,month,refresh]);
  async function act(task:()=>Promise<void>){
    if (busy) return;
    setBusy(true);setProblem('');setNotice('');
    try { await task(); }
    catch(e:any) { setProblem(['functions/internal','functions/deadline-exceeded','functions/unavailable'].includes(e.code)
      ? 'No se pudo confirmar el resultado. Actualizá el historial y usá siempre la misma referencia al reintentar.'
      : e.message || 'Revisá el historial antes de reintentar.'); }
    finally {setBusy(false);}
  }
  function result(saved:Entry & {warning?:string}) {
    setMonth(saved.date.slice(0,7));
    setRefresh(n=>n+1);
    setNotice(saved.warning || ('Egreso registrado · ' + saved.reference + '. ' + (saved.status === 'waiting_identity'
      ? 'Falta que la persona entre a Mi proveedor. Después, usá «Solicitar firma» en esta fila.'
      : cashReceiptStatus(saved.status))));
  }
  return <section className="rounded-2xl border bg-white p-3 text-sm">
    <button type="button" disabled={busy} className="flex w-full justify-between gap-3 text-left font-semibold" aria-expanded={open} onClick={()=>setOpen(!open)}>
      Caja General · Efectivo sin proyecto <span className="text-blue-700">{open?'Cerrar':'Registrar o consultar'}</span>
    </button>
    {open && <div className="mt-3 space-y-3">
      <p className="text-xs text-slate-600">Registrá sólo efectivo entregado fuera de proyectos. No crea un gasto de proyecto ni actualiza Control Total. Si la salida ya figura en CT, usá su misma referencia.</p>
      {data && <form key={formVersion} onSubmit={event=>{
        event.preventDefault();
        const values=Object.fromEntries(new FormData(event.currentTarget));
        const amount=Number(values.amount);
        if (!selected || !window.confirm('¿Confirmás la entrega de '+currencyText(amount,currency)+' a '+selected.name+' el '+values.date+'?\n'+values.concept+' · '+values.reference+'\nSe guardará el egreso aunque la firma quede pendiente.')) return;
        void act(async()=>{
          const saved=await portalAdminRequest({...values,action:'registerGeneralCash',method:'caja_efectivo',confirmed:true,providerId,kind,currency,amount,rate:Number(values.rate||0)});
          setProvider('');setKind('');setCurrency('ARS');setVersion(n=>n+1);result(saved);
        });
      }}>
        <fieldset disabled={busy} className="grid grid-cols-1 gap-3 rounded-xl bg-slate-50 p-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <label>Quién recibe<select className={field} value={providerId} required onChange={e=>{setProvider(e.target.value);setKind('');}}>
            <option value="">Elegí una persona</option>{data.people.map(p=><option key={p.providerId} value={p.providerId}>{p.name||'Identidad sin verificar'}</option>)}
          </select></label>
          <label>Tipo<select className={field} required value={kind} onChange={e=>setKind(e.target.value)}>
            <option value="">Elegí el motivo</option>{selected && (selected.fixed?<option value="fixed">Fijo mensual</option>:<option value="partner">Pago de deuda a socio</option>)}
            <option value="other">Otro concepto general</option>
          </select></label>
          <label>Período {kind==='fixed'?'(obligatorio)':'(opcional)'}<input className={field} type="month" name="period" required={kind==='fixed'}/></label>
          <label>Fecha de entrega<input className={field} name="date" required type="date" defaultValue={today()} max={today()}/></label>
          <label className="sm:col-span-2">Concepto<input className={field} name="concept" maxLength={160} required/></label>
          <label className="sm:col-span-2">Referencia única de caja o CT<input className={field} name="reference" minLength={3} maxLength={80} required placeholder="Usá el mismo código si reintentás"/></label>
          <label>Moneda<select className={field} value={currency} onChange={e=>setCurrency(e.target.value)}><option>ARS</option><option>USD</option></select></label>
          <label>Importe entregado<input name="amount" className={field} required type="number" inputMode="decimal" min="0.01" step="0.01"/></label>
          {currency==='USD' && <label>Pesos por dólar<input name="rate" className={field} required type="number" min="0.000001" step="0.000001"/></label>}
          {selected && !selected.ready && <p className="col-span-full rounded bg-amber-100 p-2 text-amber-900">{selected.blocked || 'Podés registrar el egreso. Para pedir la firma, primero la persona debe entrar a Mi proveedor con su cuenta Google registrada.'}</p>}
          <button className="col-span-full justify-self-start rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white disabled:opacity-50" disabled={!selected || !!selected.blocked}>{selected?.ready?'Registrar egreso y solicitar firma':'Registrar egreso'}</button>
        </fieldset>
      </form>}
      {notice && <p role="status" className="rounded bg-blue-50 p-2 text-blue-900">{notice}</p>}
      {problem && <p role="alert" className="rounded bg-red-50 p-2 text-red-800">{problem}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <label>Egresos de <input type="month" className={button} value={month} disabled={busy} onChange={e=>{if(e.target.value){setMonth(e.target.value);setData(undefined);}}}/></label>
        <button type="button" className={button} disabled={busy} onClick={()=>setRefresh(n=>n+1)}>Actualizar</button>
      </div>
      {data && data.history.length>0 && <p className="text-sm font-semibold">Salidas sin proyecto del mes · {currencyText(data.totals.arsCents/100,'ARS')} · {currencyText(data.totals.usdCents/100,'USD')}</p>}
      {data && !data.history.length && <p>No hay egresos sin proyecto en este mes.</p>}
      {data?.history.map(row=><article key={row.receiptId} className="space-y-2 rounded-lg border p-3 text-xs break-words">
        <div className="flex flex-wrap items-center justify-between gap-2"><strong>{row.name} · {row.parts.usdCents?currencyText(row.parts.usdCents/100,'USD'):currencyText(row.parts.arsCents/100,'ARS')}</strong>
          <span className={row.status==='signed'?'text-emerald-700':'text-amber-800'}>{row.status==='waiting_identity'?'Falta ingreso a Mi proveedor':cashReceiptStatus(row.status)}</span></div>
        <p>{[row.date.split('-').reverse().join('/'),row.kind,row.period,row.concept].filter(Boolean).join(' · ')}</p>
        <p className="text-slate-600">{row.reference} · Registró {row.deliveredBy}</p>
        {row.difference && <p className="text-amber-800">Diferencia informada por quien recibe · {row.difference}</p>}
        <div className="flex flex-wrap gap-2">
          {['waiting_identity','preparing'].includes(row.status) ? <button className={button} disabled={busy} onClick={()=>void act(async()=>result(await portalAdminRequest({action:'retryGeneralCashReceipt',receiptId:row.receiptId})))}>
            {row.status==='waiting_identity'?'Solicitar firma':'Reintentar solicitud'}</button>
          : [['original','PDF original'],['signed','PDF firmado'],['certificate','Certificado']].filter(([artifact])=>artifact==='original'||row.status==='signed').map(([artifact,label])=>
            <button key={artifact} className={button} disabled={busy} onClick={()=>void act(async()=>{downloadPortalFile(await portalAdminRequest({action:'generalCashFile',receiptId:row.receiptId,artifact}));})}>{label}</button>)}
        </div>
      </article>)}
    </div>}
  </section>;
}
