import { fullSigningRoute } from "../lib/portalSigning";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { downloadPortalFile, portalRequest, signPortalDocument } from "../lib/providerPortal";
import { PortalSigningRoom } from "./PortalSigningRoom";
import { portalErrorMessage } from '../lib/providerPortalUi';
import './portalSigning.css';

export default function PortalSignDialog({ document: doc, onClose, onSigned }: {
  document: any;
  onClose: () => void;
  onSigned: () => Promise<void>;
}) {
  const { user } = useAuth();
  const route = fullSigningRoute(doc, user?.email || '');
  const external = !!route;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!external || !dialog.current) return;
    const modal = dialog.current;
    modal.showModal();
    return () => modal.close();
  }, [external]);
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [progress, setProgress] = useState('');
  useEffect(() => {
    let active = true, objectUrl = "";
    setUrl(""); setError("");
    if (external || doc.preparing) return;
    if (doc.originalFile) {
      try { objectUrl = downloadPortalFile(doc.originalFile, true); setUrl(objectUrl); }
      catch { setError('No pudimos abrir el documento. Volvé a cargarlo.'); }
      return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
    }
    portalRequest({ action: "signingFile", requestId: doc.id, projectId: doc.projectId, documentId: doc.documentId, artifact: "original" })
      .then(file => {
        if (!active) return;
        objectUrl = downloadPortalFile(file, true);
        setUrl(objectUrl);
      })
      .catch(e => { if (active) setError(portalErrorMessage(e)); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [doc.id, doc.projectId, doc.documentId, doc.preparing, doc.originalFile, user?.uid, attempt, external]);

  if (route) return <dialog ref={dialog} aria-labelledby="full-sign-title" onCancel={onClose}
    className="m-auto w-[min(92vw,28rem)] rounded-2xl bg-white p-5 text-sm text-slate-800 shadow-xl backdrop:bg-slate-950/50">
    <h2 className="mb-3 font-semibold text-base" id="full-sign-title">{doc.title}</h2>
    {route.url ? <>
      <p>Este documento tiene varios campos. Abrilo en GB Sign con <strong>{user?.email}</strong>, completá los datos y revisá cada firma antes de confirmar.</p>
      <a className="my-4 block rounded-lg bg-blue-700 px-4 py-3 text-center font-semibold text-white" href={route.url}
        target="_blank" rel="noopener noreferrer">Revisar y firmar en GB Sign ↗</a>
      <p>Después de firmar, volvé a esta pestaña para consultar el estado.</p>
    </> : <p role="alert">No pudimos verificar la solicitud para esta cuenta. Actualizá Documentos antes de volver a intentar.</p>}
    <button type="button" className="mt-3 w-full rounded-lg border p-3 font-semibold" onClick={onClose}>Volver y actualizar Documentos</button>
  </dialog>;

  return <PortalSigningRoom key={`${doc.projectId}/${doc.documentId}/${doc.id}/${user?.uid}/${attempt}`} document={doc}
    signer={{ email: user?.email || "", name: user?.displayName || "" }} url={url} loadError={error} progress={progress} preparing={!!doc.preparing}
    onRetry={() => setAttempt(value => value + 1)} onClose={onClose}
    onSubmit={async input => {
      try {
        await signPortalDocument(doc, input, setProgress);
        setProgress('Tu firma se guardó. Actualizando tus documentos…');
        try { await onSigned(); }
        catch { throw Object.assign(Error('Tu firma quedó guardada. Volvé a Documentos para consultar el estado.'), { code: 'portal/signature-saved' }); }
        onClose();
      } finally { setProgress(''); }
    }} />;
}
