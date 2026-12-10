import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Download, Loader2 } from 'lucide-react';
import { PortalDocumentViewer } from '../../components/PortalDocumentViewer';
import { externalInvoiceUrl, invoicePreviewName, invoicePreviewType, readInvoicePreview, type InvoicePreviewSource } from '../../lib/invoicePreview';
import { ProjectDialog } from './ProjectDialog';

const ignore = () => {};
const noFields: [] = [];

function InvoicePreview({ source, onClose, relatedActions, review }: {
  source: InvoicePreviewSource;
  onClose: () => void;
  relatedActions?: ReactNode;
  review?: ReactNode;
}) {
  const [file, setFile] = useState<{ name: string; url: string; type: string } | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const reload = () => {
    setError('');
    setFile(null);
    setRevision(value => value + 1);
  };

  useEffect(() => {
    const abort = new AbortController();
    let objectUrl = '';
    void (async () => {
      try {
        const { blob, name } = await readInvoicePreview(source, abort.signal);
        const type = await invoicePreviewType(blob);
        if (abort.signal.aborted) return;
        objectUrl = URL.createObjectURL(type && blob.type !== type ? new Blob([blob], { type }) : blob);
        setFile({ name, url: objectUrl, type });
      } catch (error) {
        if (abort.signal.aborted) return;
        const failure = error as { code?: string; message?: string };
        setError(failure.code === 'functions/permission-denied'
          ? 'Tu cuenta no tiene acceso a esta factura.'
          : failure.message || 'No pudimos abrir la factura.');
      }
    })();
    return () => {
      abort.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [source, revision]);

  const external = error ? externalInvoiceUrl(source) : null;
  const name = file?.name || invoicePreviewName(source);
  return <ProjectDialog title="Vista previa de factura" onClose={onClose} wide actions={file &&
    <a href={file.url} download={file.name}
      className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-700 px-3 text-sm font-semibold text-white hover:bg-blue-800">
      <Download className="h-4 w-4" aria-hidden="true" />Descargar
    </a>}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <p title={name} className="min-w-0 flex-1 truncate text-xs text-slate-600">{name}</p>
      {relatedActions}
    </div>
    {review}
    {error ? <div className="space-y-3 rounded-lg bg-slate-50 p-4 text-sm">
      <p role="alert" className="text-rose-800">{error}</p>
      <div className="flex flex-wrap gap-3">
        <button type="button" className="font-semibold text-blue-700 hover:underline" onClick={reload}>Reintentar</button>
        {external && <a href={external} target="_blank" rel="noreferrer" className="font-semibold text-blue-700 hover:underline">Abrir enlace original</a>}
      </div>
    </div> : !file ? <div role="status" className="flex min-h-40 items-center justify-center gap-2 text-sm text-slate-600">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Cargando factura…
    </div> : file.type === 'application/pdf' ? <div className="flex h-[66dvh] min-h-40 flex-col">
      <PortalDocumentViewer url={file.url} preview fields={noFields} selectedFieldId="" signatureImage="" signatureName=""
        onSelectField={ignore} onPageCount={ignore} onReady={ignore} onRetry={reload} />
    </div> : file.type.startsWith('image/') ? <div className="max-h-[66dvh] overflow-auto rounded-lg bg-slate-100 p-2">
      <img src={file.url} alt={name} className="mx-auto max-w-full object-contain" onError={() => setError('No pudimos mostrar la imagen. Podés descargar el archivo para revisarlo.')} />
    </div> : <p role="status" className="rounded-lg bg-slate-50 p-4 text-sm text-slate-700">Este formato no tiene vista previa. Podés descargar el archivo.</p>}
  </ProjectDialog>;
}

export function InvoicePreviewButton({ source, label, title, className, children, relatedActions, review }: {
  source: InvoicePreviewSource;
  label: string;
  title?: string;
  className: string;
  children: ReactNode;
  relatedActions?: ReactNode;
  review?: ReactNode;
}) {
  const [opened, setOpened] = useState<InvoicePreviewSource | null>(null);
  return <>
    <button type="button" aria-label={label} aria-haspopup="dialog" title={title || label} className={className}
      onClick={event => { event.stopPropagation(); setOpened(source); }}>
      {children}
    </button>
    {opened && createPortal(<InvoicePreview source={opened} onClose={() => setOpened(null)} relatedActions={relatedActions} review={review} />, document.body)}
  </>;
}
