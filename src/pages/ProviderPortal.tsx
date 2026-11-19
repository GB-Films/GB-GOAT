import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import {
  downloadPortalFile,
  portalRequest,
  signPortalDocument,
} from "../lib/providerPortal";
import { ProviderInvoiceList } from "../components/ProviderInvoiceList";
import { ProviderReimbursements } from "../components/ProviderReimbursements";
import { ProviderWorkList } from '../components/ProviderWorkList';
import { ProviderInvoiceUpload } from "../components/ProviderInvoiceUpload";
import PortalSignDialog from "../components/PortalSignDialog";
import { ThirdPartyAuthorizationForm } from "../components/ThirdPartyAuthorizationForm";
import { CompanyRepresentationForm } from "../components/CompanyRepresentationForm";
import { thirdPartyFormDefaults } from '../lib/thirdPartyDefaults';
import { ProviderProfileForm } from '../components/ProviderProfileForm';
import { ProviderConfirmationNotice } from '../components/ProviderConfirmationNotice';
import { switchProviderGoogleAccount, verifyProviderGoogleAccount } from '../lib/providerGoogleAccount';
import { declarationCompletionMessage, portalDeclarationCompletionInput, type DeclarationDocument } from '../lib/providerDeclarationUi';
import { ProviderSigningGuide } from '../components/ProviderSigningGuide';
import { ProviderPortalDocuments } from '../components/ProviderPortalDocuments';
import { ProviderPendingSignatures } from '../components/ProviderPendingSignatures';
import { pendingPortalSignatureCount, portalErrorMessage, representsAnotherProvider, providerWorkEmptyMessage } from '../lib/providerPortalUi';
import { BriefcaseBusiness, FileText, Wallet, FolderPen, UserRound, ArrowRight } from 'lucide-react';

const tabs = [
  "Trabajos",
  "Facturas",
  "Pagos y retenciones",
  "Documentos",
  "Mis datos",
];
const labels: Record<string, string> = {
  name: "Nombre",
  lastName: "Apellido",
  businessName: "Razón social",
  dni: "DNI",
  birthDate: "Fecha de nacimiento",
  cuit: "CUIT",
  address: "Domicilio",
  phone: "Teléfono",
  email: "Correo personal de tu cuenta Google",
  bankAccount_cbu: "Tu CBU/CVU propio",
  bankAccount_alias: "Tu alias propio",
  bankAccount_holder: "Titular de la cuenta",
};
const money = (value: number, currency = "ARS") =>
  new Intl.NumberFormat("es-AR", { style: "currency", currency }).format(
    value || 0,
  );
const box = 'portal-panel';
const tabIcons = [BriefcaseBusiness, FileText, Wallet, FolderPen, UserRound];
function openPortalSection(id: string) {
  window.requestAnimationFrame(() => {
    const section = document.getElementById(id) as HTMLDetailsElement | null;
    if (!section) return;
    section.open = true;
    section.scrollIntoView({ behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
    section.querySelector('summary')?.focus({ preventScroll: true });
  });
}
export default function ProviderPortal() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const [hasLoaded, setHasLoaded] = useState(false);
  const loadRevision = useRef(0),
    attempts = useRef(new Map<string, string>());
  const thirdPartyAttempts = useRef(new Map<string, string>());
  const preparationRevision = useRef(0), documentRevision = useRef(0);
  const [documentsLoading, setDocumentsLoading] = useState(false), [documentsLoaded, setDocumentsLoaded] = useState(false);
  const [profileNotice, setProfileNotice] = useState('');
  const [documentNotice, setDocumentNotice] = useState('');
  const [invoiceNotice, setInvoiceNotice] = useState('');
  const [thirdPartyNotice, setThirdPartyNotice] = useState('');
  const [members, setMembers] = useState<any[]>([]),
    [providerId, setProviderId] = useState(() => searchParams.get("provider") || ""),
    [view, setView] = useState<any>(null),
    [docs, setDocs] = useState<any[]>([]),
    [tab, setTab] = useState(tabs[0]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [signing, setSigning] = useState<any>(null),
    [draft, setDraft] = useState<Record<string, string>>({});
  const [party, setParty] = useState<any>(() => thirdPartyFormDefaults(null));
  const selectedProviderRef = useRef(providerId);
  const selected = members.find((m) => m.providerId === providerId);
  const pendingCount = pendingPortalSignatureCount(docs);
  const revocableAuthorizations = (view?.declarations || []).filter((d: any) => d.kind === 'third_party'
    && d.signedAt && d.thirdPartyCurrent !== false && (d.status === 'pending_review' || d.status === 'active' && (d.effectiveWorkKeys?.length ?? 1) > 0)).map((d: any) => {
    const works: { projectName?: string; description?: string }[] = Array.isArray(d.content?.workDetails) ? d.content.workDetails.filter((work: { key: string }) => !d.effectiveWorkKeys || d.effectiveWorkKeys.includes(work.key)) : [];
    const scope = works.length === 1 ? [works[0]?.projectName, works[0]?.description].filter(Boolean).join(' · ')
      : [...new Set(works.map(w => w?.projectName).filter(Boolean))].slice(0, 3).join(', ');
    return { id: d.id, name: d.content?.party?.name || 'Tercero autorizado', workCount: d.effectiveWorkKeys?.length ?? (Array.isArray(d.content?.workKeys) ? d.content.workKeys.length : 0), scope };
  });
  const intakePrefilled = useRef("");
  useEffect(() => {
    const key = `${user?.uid}/${providerId}`;
    if (!view || view.providerId !== providerId || intakePrefilled.current === key) return;
    intakePrefilled.current = key;
    setParty(thirdPartyFormDefaults(view));
    if (view.thirdPartyIntake && !view.declarations.some((d: any) => d.kind === 'third_party')) {
      setTab('Mis datos');
      openPortalSection('provider-third-party');
    }
  }, [view, providerId, user?.uid]);
  const load = useCallback(async () => {
    const revision = ++loadRevision.current;
    try {
      const b = await portalRequest({ action: "bootstrap", includeDocuments: false });
      if (revision !== loadRevision.current) return false;
      setHasLoaded(true);
      setMembers(b.memberships);
      const chosen =
        b.memberships.find((m: any) => m.providerId === selectedProviderRef.current) ||
        b.memberships[0];
      if (chosen?.providerId !== selectedProviderRef.current) {
        selectedProviderRef.current = chosen?.providerId || '';
        setProviderId(selectedProviderRef.current); setView(null); setThirdPartyNotice('');
      }
      if (chosen?.status === "active" && !chosen.needsClassification) {
        const result = await portalRequest({
          action: "overview",
          providerId: chosen.providerId,
        });
        if (revision === loadRevision.current) setView({ ...result, providerId: chosen.providerId }); else return false;
      } else setView(null);
      return true;
    } catch (e: any) {
      if (revision === loadRevision.current) setError(portalErrorMessage(e));
      return false;
    }
  }, []);
  const loadDocuments = useCallback(async () => {
    const revision = ++documentRevision.current;
    setDocumentsLoading(true);
    try { const result = await portalRequest({ action: 'myDocuments' }); if (revision === documentRevision.current) { setDocs(result.documents); setDocumentsLoaded(true); } }
    catch (error: any) { if (revision === documentRevision.current) setError(portalErrorMessage(error)); }
    finally { if (revision === documentRevision.current) setDocumentsLoading(false); }
  }, []);
  useEffect(() => {
    loadRevision.current++; documentRevision.current++; preparationRevision.current++;
    setInvoiceNotice(''); setThirdPartyNotice(''); setProfileNotice(''); setDocumentNotice(''); setHasLoaded(false); setMembers([]); setView(null); setDocs([]); setDocumentsLoaded(false); setDraft({}); setSigning(null); intakePrefilled.current = '';
    attempts.current.clear(); thirdPartyAttempts.current.clear();
    if (!user?.uid) return;
    void load(); void loadDocuments();
    const timer = window.setInterval(() => { if (!document.hidden) { void load(); void loadDocuments(); } }, 30000);
    const refreshDocuments = () => { if (!document.hidden) void loadDocuments(); };
    window.addEventListener('focus', refreshDocuments);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refreshDocuments); loadRevision.current++; };
  }, [load, loadDocuments, user?.uid, user?.email]);
  useEffect(() => { if (tab === 'Documentos' && user?.uid) void loadDocuments(); }, [tab, loadDocuments, user?.uid]);
  async function run(action: () => Promise<void>, reportError = (error: Error) => setError(portalErrorMessage(error))) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e: any) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  }
  async function finish() {
    const completion = portalDeclarationCompletionInput(signing);
    if (completion)
      { const result = await portalRequest(completion);
      if (signing.declarationKind === 'profile') { reviewProfileData(); setProfileNotice(result.confirmation
        ? 'Datos confirmados, firma guardada y cambios aplicados.' : 'Cambios firmados y aplicados.'); }
      if (signing.declarationKind === 'representation') { setTab('Documentos'); setDocumentNotice(result.status === 'applied'
        ? 'Declaración firmada. Tu representación quedó habilitada; los contratos asignados aparecen en Documentos.'
        : 'La firma de esta presentación anterior quedó guardada. Completá la nueva declaración de representación para habilitarte sin esperar una revisión.'); }
      if (signing.declarationKind === 'third_party') {
        if (result.status === 'active') { intakePrefilled.current = ''; setParty((current: any) => ({ ...current, workKeys: [], responsibilityConfirmed: false })); }
        setTab('Documentos'); setDocumentNotice(declarationCompletionMessage('third_party', result.status, result));
        openPortalSection('provider-documents-third-party');
      }
      if (signing.declarationKind === 'cash_receipt') { setTab('Documentos'); setDocumentNotice(result.status === 'signed' ? 'Recibo firmado. Podés descargarlo desde Documentos → Recibos.' : 'Todavía falta completar la firma del recibo.'); } }
    else { setTab('Documentos'); setDocumentNotice('Tu firma quedó guardada. Consultá el estado del contrato y sus constancias aquí. Si faltan otras firmas, se indicará en el documento.'); }
    if (await load()) setDraft({});
    await loadDocuments();
  }
  async function prepare(action: string, input: any) {
    const revision = ++preparationRevision.current;
    const key = JSON.stringify([providerId, action, input]);
    if (!attempts.current.has(key))
      attempts.current.set(key, crypto.randomUUID());
    setSigning({ preparing: true, title: action === 'prepareProfile' ? input.confirmProfile ? 'Confirmación de mis datos' : 'Actualización de mis datos' : 'Preparando declaración' });
    await run(async () => {
      try {
      const request = { action, providerId, attemptId: attempts.current.get(key), ...input };
      let result = await portalRequest(request);
      if (result.replacement) {
        if (revision !== preparationRevision.current) return;
        const work = result.replacement.workCount === 1 ? 'Un trabajo seleccionado ya tiene' : `${result.replacement.workCount} trabajos seleccionados ya tienen`;
        if (!window.confirm(`${work} una autorización vigente. Al firmar la nueva, se reemplazará sólo en esos trabajos. La anterior quedará en el historial. ¿Querés continuar?`)) {
          setSigning(null);
          return;
        }
        result = await portalRequest({ ...request, replacementConfirmation: result.replacement.confirmation });
        if (result.replacement) throw Error('Cambió la autorización vigente. Volvé a revisar los trabajos e iniciá la firma de nuevo.');
      }
      if (action === 'prepareThirdParty' && result.id) thirdPartyAttempts.current.set(result.id, key);
      let d = result.signingDocument;
      if (!d) { const b = await portalRequest({ action: 'myDocuments' }); setDocs(b.documents); d = b.documents.find((d: any) => d.documentId === result.id); }
      if (!d)
        throw Error(
          "La declaración quedó preparada. Actualizá Documentos para firmarla.",
        );
      if (revision !== preparationRevision.current) return;
      setSigning({ ...d, originalFile: result.originalFile });
      setTab("Documentos");
      } catch (error) { if (revision === preparationRevision.current) setSigning(null); throw error; }
    }, action === 'prepareThirdParty' ? error => { throw error; } : undefined);
  }
  async function download(input: any) {
    await run(async () => {
      downloadPortalFile(
        await portalRequest({ action: "download", providerId, ...input }),
      );
    });
  }
  function reviewCompanyRepresentation() {
    setTab('Mis datos');
    window.requestAnimationFrame(() => { const form = document.getElementById('company-representation-form'); form?.closest('details')?.setAttribute('open', ''); form?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  }
  function reviewProfileData() {
    setTab('Mis datos');
    openPortalSection('provider-profile-details');
  }
  function reviewThirdParty() {
    setError('');
    setTab('Mis datos');
    openPortalSection('provider-third-party');
  }
  async function applyDeclaration(id: string, kind: string, doc?: DeclarationDocument, recover = false) {
    setBusy(true);
    try {
      if (recover && doc) await signPortalDocument(doc, { dni: '', typedName: '' });
      const result = await portalRequest({ action: 'completeDeclaration', providerId: doc?.providerId || providerId, declarationId: id });
      const message = declarationCompletionMessage(kind, result.status, result);
      if (kind === 'profile') { setProfileNotice(message); if (result.status === 'applied') setDraft({}); }
      if (kind === 'third_party' && result.status === 'active') intakePrefilled.current = '';
      return message;
    } finally { await Promise.all([load(), loadDocuments()]); setBusy(false); }
  }
  function revokeThirdParty(id: string) {
    const declaration = view?.declarations?.find((entry: any) => entry.id === id);
    const name = declaration?.content?.party?.name || 'el tercero';
    const scope = revocableAuthorizations.find((entry: any) => entry.id === id)?.scope;
    if (!confirm(`¿Revocar la autorización de ${name}?${scope ? `\n${scope}` : ''}\n\nLos pagos y comprobantes ya registrados se conservan.`)) return;
    void run(async () => {
      await portalRequest({ action: 'revokeThirdParty', providerId, declarationId: id });
      const key = thirdPartyAttempts.current.get(id);
      if (key) { attempts.current.delete(key); thirdPartyAttempts.current.delete(id); }
      setThirdPartyNotice('Autorización revocada. Podés reutilizar los datos si más adelante decidís firmar otro permiso.');
      if (tab === 'Documentos') setDocumentNotice('Autorización revocada.');
      await load();
    });
  }
  return (
    <div className="provider-portal mx-auto min-w-0 max-w-6xl space-y-3 p-1 sm:space-y-5 sm:p-5">
      <header className={box}>
        <h1 className="text-2xl font-bold tracking-tight"><span className="lg:hidden">Mi ficha</span><span className="hidden lg:inline">Mi proveedor</span></h1>
        <p className="mt-1 text-sm text-slate-600 sm:mt-2">
          {user?.displayName && <span className="mr-2 font-medium text-slate-800">{user.displayName}</span>}<span className="break-all">{user?.email}</span>
        </p>
        {members.length > 1 ? (
          <label className="mt-3 block text-sm">
            Ficha de proveedor
            <select
              className="mt-1 block w-full rounded-lg border p-2 font-semibold"
              disabled={busy}
              value={providerId}
              onChange={(e) => {
                intakePrefilled.current = "";
                loadRevision.current++;
                setView(null);
                setSigning(null);
                preparationRevision.current++;
                setProfileNotice(''); setDocumentNotice(''); setInvoiceNotice(''); setThirdPartyNotice('');
                setError('');
                setProviderId(e.target.value);
                selectedProviderRef.current = e.target.value;
                setDraft({});
                setParty(thirdPartyFormDefaults(null));
                void load();
              }}
            >
              {members.map((m) => (
                <option key={m.providerId} value={m.providerId}>
                  {m.name} · CUIT {m.cuit || "pendiente"}
                </option>
              ))}
            </select>
          </label>
        ) : !members.length ? (
          <p className="mt-3 text-sm">
            {hasLoaded && !error
              ? "Tu cuenta no tiene una ficha de proveedor asociada. Podés consultar tus documentos asignados. Para vincular una ficha, contactá a administración."
              : error
                ? "No pudimos comprobar tu representación."
                : "Consultando tu cuenta…"}
          </p>
        ) : representsAnotherProvider(selected) ? <p className="mt-3 text-sm text-slate-600">Representás a <strong className="text-slate-900">{selected.name}</strong></p> : null}
        {user?.email && <ProviderSigningGuide email={user.email} needsRepresentation={selected?.status === 'needs_confirmation' && selected?.type === 'empresa'} pendingCount={pendingCount} onDocuments={() => { setError(''); setTab('Documentos'); }} />}
      </header>
      <ProviderPendingSignatures hideDocumentShortcut={tab === 'Documentos'} documents={docs} onSign={setSigning}
        onDifference={async (doc, message) => {
          await portalRequest({ action: 'reportCashReceiptDifference', providerId: doc.providerId, receiptId: doc.cashReceiptId || doc.documentId, message });
          await loadDocuments();
        }}
        onOpen={category => { setTab('Documentos'); openPortalSection(`provider-documents-${category}`); }} />
      {hasLoaded && !members.length && !error && <section className={box + ' space-y-3'}>
        <h2 className="font-semibold">¿Te registraste con otro correo?</h2>
        <p className="text-sm text-slate-600">Ingresá con esa cuenta Google para encontrar tu ficha. Después, en Mis datos, podrás elegir qué correo usar.</p>
        <button type="button" disabled={busy} className="rounded-xl border border-blue-200 bg-white px-4 py-2 text-sm font-semibold text-blue-700 disabled:opacity-40" onClick={() => run(switchProviderGoogleAccount)}>Ingresar con otra cuenta Google</button>
        <p className="text-xs text-slate-500">Si ya no tenés acceso a ese correo, pedí a administración que revise la vinculación de tu ficha.</p>
      </section>}
      {error && (
        <div role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          {error}
          <button
            className="portal-button ml-3"
            onClick={() => {
              setError("");
              void load();
              void loadDocuments();
            }}
          >
            Actualizar
          </button>
        </div>
      )}
      {selected?.status === 'needs_confirmation' && selected?.type === 'empresa' && <div key={`${providerId}/${docs.filter(d => d.providerId === providerId && d.signed).length}`}><CompanyRepresentationForm providerId={providerId} email={user?.email || ''} busy={busy} onPrepare={input => prepare('prepareRepresentation', input)} /></div>}
      {(selected?.needsClassification || selected?.status === 'needs_confirmation' && selected?.type !== 'empresa') && (
        <p role="status" className={box}>Tu cuenta está asociada. Administración debe confirmar que esta ficha corresponde a una persona. No necesitás volver a asignar tu cuenta ni firmar una representación.</p>
      )}
      {view && <ProviderConfirmationNotice status={view.profileConfirmation?.status} review={view.profileReview} onReview={reviewProfileData} />}
      <nav
        aria-label="Secciones del proveedor"
        className="portal-tabs grid grid-cols-5 gap-0.5 rounded-xl border border-slate-200 bg-white p-1 shadow-sm shadow-slate-200/20 lg:flex lg:justify-between lg:rounded-2xl lg:p-1.5"
      >
        {tabs.map((t, index) => { const Icon = tabIcons[index]; const pending = t === 'Documentos' && pendingCount > 0; return (
          <button
            key={t}
            type="button"
            aria-current={tab === t ? 'page' : undefined}
            aria-label={pending ? `Documentos: ${pendingCount} ${pendingCount === 1 ? 'pendiente' : 'pendientes'} de tu firma` : t}
            onClick={() => { setError(''); setTab(t); }}
            className={`flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-lg py-1 text-xs font-medium transition-colors lg:min-h-11 lg:flex-1 lg:flex-row lg:gap-2 lg:text-sm ${tab === t ? 'bg-slate-900 text-white hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'}`}
          >
            <span className="relative">
              <Icon className="h-4 w-4" aria-hidden="true" />
              {pending && <span className="absolute -right-2 -top-1 h-2.5 w-2.5 rounded-full border border-white bg-amber-500" aria-hidden="true" />}
            </span>
            <span className="lg:hidden">{t === 'Pagos y retenciones' ? 'Pagos' : t === 'Documentos' ? 'Docs' : t === 'Mis datos' ? 'Datos' : t}</span>
            <span className="hidden lg:inline">{t}</span>
          </button>
        ); })}
      </nav>
      {tab === "Trabajos" && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h2 className="self-center text-lg font-semibold">Tus trabajos</h2>
            {view?.provider.type === 'persona' && <button type="button" className="portal-button" onClick={reviewThirdParty}>Autorizar a un tercero <ArrowRight className="size-4" aria-hidden="true" /></button>}
          </div>
          <ProviderWorkList key={providerId} works={view?.works || []} emptyMessage={providerWorkEmptyMessage(hasLoaded, selected, !!view)} />
        </section>
      )}
      {tab === "Facturas" && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold">Tus facturas</h2>
              {view?.provider.type === 'persona' && <p className="mt-1 text-sm text-slate-600">Podés subir una factura de un tercero antes o después de autorizarlo.</p>}
            </div>
            {view?.provider.type === 'persona' && <button type="button" className="portal-button" onClick={reviewThirdParty}>Autorizar a un tercero <ArrowRight className="size-4" aria-hidden="true" /></button>}
          </div>
          {invoiceNotice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{invoiceNotice}</p>}
          {!view && <p className={box + ' text-sm text-slate-500'}>{!hasLoaded ? 'Cargando tus facturas…' : 'Tus facturas aparecerán al habilitar la ficha de proveedor.'}</p>}
          {view && <div key={`${user?.uid}/${providerId}`}><ProviderInvoiceUpload providerId={providerId} works={view.works} onUploaded={async () => { setInvoiceNotice(''); return load(); }} /></div>}
          {view?.works.filter((w: any) => w.invoiceCount > 0).map((w: any) => <div key={w.key}>
            <ProviderInvoiceList providerId={providerId} work={w} busy={busy} onChanged={async () => { setInvoiceNotice('Factura eliminada. Ya podés cargar la correcta.'); return load(); }} onDownload={index => void download({ workKey: w.key, kind: 'invoice', index })} />
          </div>)}
          {view?.financial
            .filter((r: any) => r.kind === "invoice")
            .map((r: any) => (
              <div className={box} key={r.id}>
                <p>
                  {r.number || r.title || 'Factura'}{r.issuerName && ` · ${r.issuerName}`}
                  {r.totalCents != null && <> · {money(r.totalCents / 100, r.currency || "ARS")}</>}{" "}
                  {r.status === "cancelled" ? "Anulada" : ""}
                </p>
                {r.hasFile && (
                  <button
                    disabled={busy}
                    className="portal-button mr-2 mt-2"
                    onClick={() => download({ recordId: r.id })}
                  >
                    Descargar original
                  </button>
                )}
              </div>
            ))}
          {view && !view.works.some((w: any) => w.invoiceCount > 0) && !view.financial.some((r: any) => r.kind === 'invoice') && <p className={box + ' text-sm text-slate-500'}>Todavía no hay facturas registradas.</p>}
        </section>
      )}
      {tab === "Pagos y retenciones" && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Pagos y retenciones</h2>
          {!view && <p className={box + ' text-sm text-slate-500'}>{!hasLoaded ? 'Cargando tus pagos…' : 'Tus pagos aparecerán al habilitar la ficha de proveedor.'}</p>}
          {view?.works.filter((w: any) => w.payments.length || w.otherCount || w.markedPaidWithoutDetails).map((w: any) => (
            <div className={box} key={w.key}>
              <h2 className="font-semibold">
                {w.projectName} · {w.description}
              </h2>
              {w.markedPaidWithoutDetails && <p className="mt-2 text-sm text-slate-500">Marcado como pagado. Todavía no hay un comprobante cargado.</p>}
              {w.payments.map((p: any, index: number) => (
                <div
                  key={p.id}
                  className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-sm"
                >
                  <span>
                    <strong className="block text-base tabular-nums">{money(p.amount, w.currency)}</strong>
                    <span className="text-xs text-slate-600">
                      {p.date?.slice(0, 10).split('-').reverse().join('/') || 'Sin fecha'}
                      {p.sharedRecordId && ' · Pago distribuido'}
                    </span>
                  </span>
                  {p.hasReceipt && (
                    <button
                      disabled={busy}
                      className="portal-button mr-2 mt-2"
                      onClick={() =>
                        download({ workKey: w.key, kind: "payment", index })
                      }
                    >
                      Comprobante
                    </button>
                  )}
                </div>
              ))}
              {(w.otherIndices || Array.from({ length: w.otherCount }, (_, index) => index)).map((index: number, position: number) => (
                <button
                  key={index}
                  disabled={busy}
                  className="portal-button mr-2 mt-2"
                  onClick={() =>
                    download({ workKey: w.key, kind: "other", index })
                  }
                >
                  Retención / comprobante {position + 1}
                </button>
              ))}
            </div>
          ))}
          {view?.financial
            .filter((r: any) => r.kind !== "invoice")
            .map((r: any) => (
              <div key={r.id} className={box}>
                <p>
                  {r.date} · {r.title || "Comprobante de operación"} ·{" "}
                  {r.totalCents != null && money(r.totalCents / 100, r.currency || "ARS")}{" "}
                  {r.status === "cancelled" ? "· Anulado" : ""}
                </p>
                {r.hasFile && (
                  <button
                    disabled={busy}
                    className="portal-button mr-2 mt-2"
                    onClick={() => download({ recordId: r.id })}
                  >
                    Descargar original de la operación
                  </button>
                )}
              </div>
            ))}
          {view && !view.works.some((w: any) => w.payments.length || w.otherCount || w.markedPaidWithoutDetails) && !view.financial.some((r: any) => r.kind !== 'invoice') && <p className={box + ' text-sm text-slate-500'}>Todavía no hay pagos ni retenciones registrados.</p>}
          {view && <div key={`${user?.uid}/${providerId}`}><ProviderReimbursements providerId={providerId} busy={busy} onDownload={input => void download(input)} /></div>}
          {view?.works.some((w: any) => w.payments.some((p: any) => p.sharedRecordId)) && <p className="text-xs text-slate-500">Las aplicaciones de un pago distribuido forman parte del mismo pago.</p>}
        </section>
      )}
      {tab === "Documentos" && <ProviderPortalDocuments documents={docs} declarations={view?.declarations || []} providerId={providerId} providerType={selected?.type || ''} provider={view?.provider}
        busy={busy} loading={documentsLoading} loaded={documentsLoaded} notice={documentNotice} labels={labels}
        onRefresh={() => { void load(); void loadDocuments(); }} onSign={setSigning} onReviewData={reviewProfileData} onReviewCompany={reviewCompanyRepresentation}
        onDownload={(doc, artifact) => run(async () => { downloadPortalFile(await portalRequest({ action: 'signingFile', requestId: doc.id, projectId: doc.projectId, documentId: doc.documentId, artifact })); })}
        onRecover={doc => run(async () => { await signPortalDocument(doc, { dni: '', typedName: '' }); const completion = portalDeclarationCompletionInput(doc); if (completion) await portalRequest(completion); await load(); await loadDocuments(); })}
        onApply={applyDeclaration}
        onApplyDocument={doc => run(async () => { if (doc.declarationKind === 'cash_receipt') { const result = await portalRequest(portalDeclarationCompletionInput(doc)!); setDocumentNotice(result.status === 'signed' ? 'Recibo firmado y guardado.' : 'Todavía falta completar la firma.'); await loadDocuments(); } else setDocumentNotice(await applyDeclaration(doc.documentId, doc.declarationKind, doc)); })}
        onRevoke={revokeThirdParty}
        onEditThirdParties={view?.provider.type === 'persona' ? reviewThirdParty : undefined}
      />}
      {tab === "Mis datos" && view && (
        <>
          <h2 className="text-lg font-semibold">Mis datos</h2>
          <div key={providerId}><ProviderProfileForm provider={view.provider} declarations={view.declarations} labels={labels} draft={draft} onChange={setDraft} busy={busy} notice={profileNotice} confirmationRequired={view.profileConfirmation?.status === 'required'} accessEmail={user?.email || ''} onVerifyAccount={email => verifyProviderGoogleAccount(providerId, email)} onPrepare={input => prepare('prepareProfile', input)} onApplySigned={async id => { await applyDeclaration(id, 'profile'); }} /></div>
          {view.provider.type === 'empresa' && <details className="portal-details portal-panel" key={`company/${providerId}`}><summary>Tu representación de la empresa</summary><div className="mt-4"><CompanyRepresentationForm providerId={providerId} email={user?.email || ''} busy={busy} onPrepare={input => prepare('prepareRepresentation', input)} /></div></details>}
          {view.provider.type === 'persona' && <details key={`third-party/${providerId}`} id="provider-third-party" className="portal-details portal-panel scroll-mt-3"><summary className="font-bold">Quién factura y cobra por mí</summary><div className="mt-4"><ThirdPartyAuthorizationForm embedded works={view.works} party={party} onChange={setParty} busy={busy}
            choices={view.thirdPartyChoices} authorizations={revocableAuthorizations}
            onRevoke={revokeThirdParty} revocationNotice={thirdPartyNotice}
            onSave={async input => { await portalRequest({ action: 'saveThirdPartyDetails', providerId, ...input }); await load(); }}
            onPrepare={input => prepare('prepareThirdParty', input)} /></div></details>}

        </>
      )}
      {tab === 'Mis datos' && !view && <p className={box + ' text-sm text-slate-500'}>{!hasLoaded ? 'Cargando tus datos…' : 'Tus datos aparecerán al habilitar la ficha de proveedor.'}</p>}
      {signing && (
        <PortalSignDialog
          document={signing}
          onClose={() => { preparationRevision.current++; setSigning(null); void load(); void loadDocuments(); }}
          onSigned={finish}
        />
      )}
    </div>
  );
}
