import { CheckCircle2, ChevronRight, Clock3, Download, FileText, FolderOpen, PenLine, RefreshCw } from 'lucide-react';
import { ProviderDeclarationCard } from './ProviderDeclarationCard';
import { declarationDocument, declarationPresentation, portalDeclarationCompletionInput, type DeclarationDocument } from '../lib/providerDeclarationUi';
import { groupPortalDocumentsByProject, needsPortalSignature, portalDocumentCategory } from '../lib/providerPortalUi';
import { outdatedProfileDeclaration } from '../lib/providerProfileForm';

export function ProviderPortalDocuments({ documents, declarations, providerId, providerType, provider, busy, loading, loaded, notice, onRefresh, onSign, onDownload, onRecover, onApply, onApplyDocument, onReviewData, onReviewCompany, onRevoke, onEditThirdParties, labels }: {
  documents: any[]; declarations: any[]; providerId: string; providerType: string; provider?: Record<string, unknown>; busy: boolean; loading: boolean; loaded: boolean; notice: string; labels: Record<string, string>;
  onRefresh: () => void; onSign: (doc: any) => void; onDownload: (doc: any, artifact: string) => Promise<void>;
  onRecover: (doc: any) => Promise<void>; onApply: (id: string, kind: string, doc?: DeclarationDocument, recover?: boolean) => Promise<string>;
  onApplyDocument: (doc: any) => Promise<void>;
  onReviewData: () => void; onReviewCompany: () => void; onRevoke: (id: string) => void; onEditThirdParties?: () => void;
}) {
  const standalone = documents.filter(doc => !declarations.some(d => declarationDocument(d, [doc], providerId)));
  const declarationCards = declarations.map(d => ({ d, doc: declarationDocument(d, documents, providerId) }));
  const activeDeclarations = declarationCards.filter(({ d, doc }) => !(provider && outdatedProfileDeclaration(d, provider)) && (declarationPresentation(d, providerType, doc).action || d.applicationIssue));
  const currentThirdParty = declarationCards.filter(({ d }) => d.kind === 'third_party' && (d.effectiveWorkKeys?.length ?? (d.status === 'active' && d.thirdPartyCurrent !== false ? 1 : 0)) > 0);
  const history = declarationCards.filter(item => !activeDeclarations.includes(item) && !currentThirdParty.includes(item));
  const card = (doc: any) => {
    const pending = needsPortalSignature(doc);
    return <article key={doc.id} className={`portal-panel space-y-2 sm:space-y-3 ${pending ? 'border-amber-200' : ''}`}>
      <div className="flex items-start gap-2 sm:gap-3">
        <div className={`shrink-0 rounded-lg p-1.5 sm:p-2.5 ${pending ? 'bg-amber-50 text-amber-700' : 'bg-slate-50 text-slate-500'}`}><FileText className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" /></div>
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1 sm:flex-row sm:justify-between sm:gap-3"><h3 className="break-words font-semibold text-slate-900">{doc.title}</h3>
        <span className={`portal-status ${pending ? 'portal-status-pending' : doc.signed ? 'portal-status-signed' : ''}`}>
          {pending ? <Clock3 className="h-3.5 w-3.5" aria-hidden="true" /> : doc.signed ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> : null}
          {pending ? 'Pendiente de tu firma' : ({ cancelled: 'Anulado', revoked: 'Revocado', rejected: 'Rechazado', replaced: 'Pago modificado · antecedente' } as Record<string, string>)[doc.status] || (doc.signed ? 'Firmado por vos' : 'Sin firma pendiente')}
        </span></div>
      </div>
      {doc.signed && (doc.status === 'partially_signed' || !doc.artifactsReady) && <p className="text-sm text-slate-500">{doc.status === 'partially_signed' ? 'Esperando las otras firmas.' : 'El PDF firmado se está preparando.'}</p>}
      <div className="flex flex-wrap gap-1.5 border-t border-slate-100 pt-2 sm:gap-2 sm:pt-3">
        {pending && <button disabled={busy} className="portal-button portal-button-primary max-sm:w-full" onClick={() => onSign(doc)}><PenLine className="h-4 w-4" aria-hidden="true" />Revisar y firmar</button>}
        <button disabled={busy} className="portal-button" onClick={() => void onDownload(doc, 'original')}><FileText className="h-4 w-4" aria-hidden="true" />Descargar original</button>
        {doc.signed && !doc.artifactsReady && <button disabled={busy} className="portal-button" onClick={() => void onRecover(doc)}>Completar PDF firmado</button>}
        {doc.signed && portalDeclarationCompletionInput(doc) && !['applied', 'active', 'signed', 'rejected', 'revoked', 'cancelled', 'replaced'].includes(doc.declarationStatus) && !['cancelled', 'replaced'].includes(doc.status) && !(doc.declarationKind === 'representation' && doc.declarationVersion !== 'company-representation-v4') && <button disabled={busy} className="portal-button" onClick={() => void onApplyDocument(doc)}>{doc.declarationKind === 'cash_receipt' ? 'Confirmar recibo firmado' : 'Aplicar declaración firmada'}</button>}
        {doc.artifactsReady && ['signed', 'certificate'].map(artifact => <button disabled={busy} key={artifact} className="portal-button" onClick={() => void onDownload(doc, artifact)}><Download className="h-4 w-4" aria-hidden="true" />{artifact === 'signed' ? 'PDF firmado' : 'Certificado de evidencia'}</button>)}
        {doc.declarationKind === 'representation' && doc.declarationVersion !== 'company-representation-v4' && providerType === 'empresa' && <button disabled={busy} className="portal-button" onClick={onReviewCompany}>Actualizar representación</button>}
      </div>
    </article>;
  };
  const declarationCard = ({ d, doc }: typeof declarationCards[number]) => <ProviderDeclarationCard key={`${providerId}/${d.id}`} declaration={d} document={doc} providerType={providerType} provider={provider} busy={busy}
    onSign={() => { if (doc) onSign(doc); }} onReviewData={d.kind === 'third_party' && onEditThirdParties ? onEditThirdParties : d.kind === 'representation' && providerType === 'empresa' ? onReviewCompany : onReviewData}
    onDownload={artifact => { if (!doc) return Promise.reject(Error('Este documento no está disponible.')); return onDownload(doc, artifact); }}
    onComplete={recover => onApply(d.id, d.kind, doc, recover)}>
    {d.content.changes && <dl className="divide-y divide-slate-100 rounded-xl bg-slate-50 px-3">
      {Object.entries(d.content.changes).map(([key, change]: [string, any]) => <div key={key} className="grid gap-1 py-2 text-sm sm:grid-cols-[10rem_1fr]">
        <dt className="text-slate-500">{labels[key] || key}</dt><dd className="break-words text-slate-800">{change.after || 'Sin dato'}</dd>
      </div>)}
    </dl>}
    {d.kind === 'third_party' && <div className="space-y-2 break-words text-sm text-slate-600">
      <p><strong className="text-slate-900">{d.content.party.name}</strong> · CUIT {d.content.party.cuit}</p>
      <p>Cuenta para estos trabajos <strong className="text-slate-900">{d.content.party.cbu || d.content.party.alias}</strong></p>
      {d.status === 'active' && <p>{d.content.validity === 'until_revoked' ? 'Vigente hasta que lo revoques' : `Fecha de vencimiento ${d.content.expiresOn}`}</p>}
      {!!d.content.workDetails?.length && <details className="portal-details rounded-lg bg-slate-50 px-2.5 py-1.5">
        <summary>{d.content.workDetails.length} {d.content.workDetails.length === 1 ? 'trabajo incluido' : 'trabajos incluidos'}</summary>
        <ul className="space-y-1 py-1 pl-3">{d.content.workDetails.filter((work: { key: string }) => !d.effectiveWorkKeys?.length || d.effectiveWorkKeys.includes(work.key)).map((work: { key: string; projectName?: string; description?: string }) =>
          <li key={work.key}><strong>{work.projectName || 'Proyecto sin nombre'}</strong> · {work.description || 'Trabajo sin descripción'}</li>)}</ul>
      </details>}
      {d.thirdPartyCurrent !== false && (d.status === 'pending_review' || d.status === 'active' && (d.effectiveWorkKeys?.length ?? 1) > 0) && <button disabled={busy} className="portal-button" onClick={() => onRevoke(d.id)}>Revocar permiso</button>}
    </div>}
  </ProviderDeclarationCard>;
  const projects = (items: any[]) => groupPortalDocumentsByProject(items).map(group => <details key={group.key} aria-label={group.name} open={group.documents.some(needsPortalSignature) || undefined} className="group rounded-xl border border-slate-200 bg-slate-50/70 p-2 sm:rounded-2xl sm:p-4">
    <summary className="flex min-h-11 list-none items-center gap-2 rounded-xl px-1 py-1 transition-colors hover:bg-slate-100 [&::-webkit-details-marker]:hidden"><ChevronRight className="h-4 w-4 shrink-0 text-slate-500 transition-transform group-open:rotate-90" aria-hidden="true" /><FolderOpen className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" /><span className="min-w-0 flex-1 break-words font-semibold text-slate-800">{group.name}</span><span className="portal-status">{group.documents.length} {group.documents.length === 1 ? 'documento' : 'documentos'}</span></summary>
    <div className="mt-3 space-y-3">{group.documents.map(card)}</div>
  </details>);
  return <section className="space-y-5" aria-label="Tus documentos">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Tus documentos</h2>
      <button disabled={busy || loading} className="portal-button shrink-0 whitespace-nowrap" onClick={onRefresh}><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />Actualizar</button></div>
    {notice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    {!loaded && loading && <p role="status" className="portal-panel text-sm text-slate-500">Buscando tus documentos…</p>}
    {[
      { key: 'contracts', title: 'Contratos', docs: standalone.filter(doc => portalDocumentCategory(doc) === 'contracts'), statements: [] as typeof declarationCards },
      { key: 'cash-receipts', title: 'Recibos', docs: standalone.filter(doc => portalDocumentCategory(doc) === 'cash-receipts'), statements: [] as typeof declarationCards },
      { key: 'third-party', title: 'Permisos a terceros', docs: standalone.filter(doc => portalDocumentCategory(doc) === 'third-party'), statements: declarationCards.filter(item => item.d.kind === 'third_party') },
      { key: 'profile', title: 'Datos y representación', docs: standalone.filter(doc => portalDocumentCategory(doc) === 'profile'), statements: declarationCards.filter(item => item.d.kind !== 'third_party') },
    ].map(category => {
      const needs = category.docs.filter(needsPortalSignature), done = category.docs.filter(doc => !needsPortalSignature(doc));
      const active = category.statements.filter(item => activeDeclarations.includes(item)), old = category.statements.filter(item => history.includes(item));
      const current = category.statements.filter(item => currentThirdParty.includes(item));
      const total = category.docs.length + category.statements.length, attention = needs.length + active.length;
      if (!total && category.key === 'profile') return null;
      return <details key={category.key} id={`provider-documents-${category.key}`} aria-label={category.title} open={attention > 0 || undefined} className="portal-details portal-panel scroll-mt-3">
        <summary className="flex flex-wrap items-center gap-2"><span className="flex-1 font-semibold">{category.title}</span><span className="portal-status">{total}</span>{attention > 0 && <span className="portal-status portal-status-pending">{attention} {attention === 1 ? 'pendiente' : 'pendientes'}</span>}</summary>
        <div className="mt-4 space-y-4">
          {category.key === 'third-party' && onEditThirdParties && <button type="button" className="portal-button" onClick={onEditThirdParties}>Autorizar a un tercero</button>}
          {!!attention && <section className="space-y-3" aria-label="Documentos pendientes"><h3 className="text-sm font-semibold text-amber-900">Necesitan tu atención</h3>{projects(needs)}{active.map(declarationCard)}</section>}
          {!!done.length && <div className="space-y-3">{projects(done)}</div>}
          {!!current.length && <section className="space-y-2"><h3 className="text-sm font-semibold text-slate-800">Permisos vigentes</h3>{current.map(declarationCard)}</section>}
          {!!old.length && <details className="portal-details"><summary>{category.key === 'third-party' ? 'Permisos anteriores' : 'Historial de declaraciones'} <span className="ml-2 text-slate-400">{old.length}</span></summary><div className="mt-3 space-y-3">{old.map(declarationCard)}</div></details>}
          {!total && <p className="text-sm text-slate-500">Todavía no hay {category.title.toLowerCase()}.</p>}
        </div>
      </details>;
    })}
    {loaded && !documents.length && !declarations.length && <div className="portal-panel py-12 text-center"><FileText className="mx-auto mb-3 h-8 w-8 text-slate-300" aria-hidden="true" /><h3 className="font-medium">Todavía no tenés documentos</h3><p className="mt-1 text-sm text-slate-500">Los documentos que te asignen aparecerán acá.</p></div>}
  </section>;
}
