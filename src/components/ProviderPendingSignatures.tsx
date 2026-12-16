import { useState } from 'react';
import { PenLine } from 'lucide-react';
import { needsPortalSignature, pendingPortalSignatureCount, portalDocumentCategory } from '../lib/providerPortalUi';

type ReceiptDocument = {
  id: string; documentId?: string; title?: string; projectName?: string; providerId?: string; cashReceiptId?: string;
  receiptDate?: string; receiptAmountCents?: number; receiptParts?: { arsCents: number; usdCents: number };
  receiptDifferenceReported?: boolean; generalCash?: boolean;
};

function receiptAmount(doc: ReceiptDocument) {
  const parts = doc.receiptParts;
  const format = (cents: number, currency: string) => `${currency} ${(cents / 100).toLocaleString('es-AR', { minimumFractionDigits: 2 })}`;
  if (!parts) return Number.isFinite(doc.receiptAmountCents) ? format(doc.receiptAmountCents!, 'ARS') : '';
  return [parts.arsCents ? format(parts.arsCents, 'ARS') : '', parts.usdCents ? format(parts.usdCents, 'USD') : ''].filter(Boolean).join(' + ');
}

export function ProviderPendingSignatures({ documents, onOpen, onSign, onDifference, hideDocumentShortcut = false }: {
  hideDocumentShortcut?: boolean;
  documents: any[];
  onOpen: (category: string) => void;
  onSign: (document: ReceiptDocument) => void;
  onDifference?: (document: ReceiptDocument, message: string) => Promise<void>;
}) {
  const [reporting, setReporting] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState('');
  const pending = documents.filter(needsPortalSignature);
  const receipts = [...new Map<string, ReceiptDocument>(pending.filter(doc => doc.declarationKind === 'cash_receipt')
    .map(doc => [doc.documentId || doc.id, doc])).values()];
  const other = pending.filter(doc => doc.declarationKind !== 'cash_receipt');
  const total = hideDocumentShortcut ? 0 : pendingPortalSignatureCount(other);
  if (!receipts.length && !total) return null;
  return <section aria-label="Firmas pendientes" className="space-y-2">
    {receipts.map(doc => <article key={doc.id} className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-amber-950 sm:p-3">
      <div className="flex flex-wrap items-center gap-2">
        <PenLine className="h-4 w-4 shrink-0" aria-hidden="true"/>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Tenés un recibo en efectivo para firmar</p>
          <p className="mt-0.5 text-xs text-amber-900">
            {doc.generalCash && <span className="block">{doc.title} · Sin proyecto</span>}
            {['Gran Berta S.R.L.', receiptAmount(doc), doc.receiptDate?.split('-').reverse().join('/')].filter(Boolean).join(' · ')}
          </p>
        </div>
        <button type="button" className="portal-button portal-button-primary" onClick={() => onSign(doc)}>Revisar y firmar</button>
      </div>
      {onDifference && (doc.receiptDifferenceReported || sent === doc.id
        ? <p role="status" className="text-xs">Diferencia informada. El recibo sigue pendiente de firma.</p>
        : reporting === doc.id
          ? <form className="space-y-2" onSubmit={async event => {
              event.preventDefault();
              const message = String(new FormData(event.currentTarget).get('difference') || '').trim();
              if (!message || busy) return;
              setBusy(true); setError('');
              try { await onDifference(doc, message); setSent(doc.id); setReporting(''); }
              catch (error: any) { setError(error.message || 'No pudimos enviar la diferencia.'); }
              finally { setBusy(false); }
            }}>
              <label className="block text-xs font-semibold">¿Qué dato hay que revisar?
                <textarea name="difference" required maxLength={1000} className="mt-1 block w-full rounded-lg border border-amber-300 bg-white p-2"
                  disabled={busy} />
              </label>
              {error && <p role="alert" className="text-xs text-rose-800">{error}</p>}
              <div className="flex gap-2">
                <button type="button" disabled={busy} onClick={() => setReporting('')} className="portal-button">Cancelar</button>
                <button type="submit" disabled={busy} className="portal-button portal-button-primary">Informar a Administración</button>
              </div>
            </form>
          : <button type="button" className="text-xs font-semibold underline" disabled={busy}
              onClick={() => { setReporting(doc.id); setError(''); }}>Informar una diferencia</button>)}
    </article>)}
    {total > 0 && <div className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-amber-950 sm:p-3">
      <PenLine className="h-4 w-4 shrink-0" aria-hidden="true" />
      <p className="flex-1 font-semibold">Tenés {total} {total === 1 ? 'documento para firmar' : 'documentos para firmar'}</p>
      <button type="button" className="portal-button portal-button-primary" onClick={() => onOpen(portalDocumentCategory(other[0]))}>Ir a firmar</button>
    </div>}
  </section>;
}
