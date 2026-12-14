import { getFunctions, httpsCallable } from "firebase/functions";
import { initializeApp, getApps } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  reauthenticateWithPopup,
  inMemoryPersistence,
  setPersistence,
  signInWithCustomToken,
} from "firebase/auth";
import { auth } from "./firebase";
import { fullSigningRoute, personalSignatureFields } from "./portalSigning";
import { registrationNeedsVerification, registrationProblem } from './providerRegistrationFlow';

export async function portalRequest(
  input: Record<string, unknown>,
): Promise<any> {
  if (
    [
      "prepareRepresentation",
      "uploadEvidence",
      "prepareProfile",
      "prepareThirdParty",
      "saveThirdPartyDetails",
      "registerThirdPartyIntake",
      "registerProvider",
      "revokeThirdParty",
      "uploadInvoice",
      "removeInvoice",
    ].includes(String(input.action))
  ) {
    const user = auth.currentUser;
    if (!user) throw Error("Iniciá sesión.");
    const session = await user.getIdTokenResult();
    if (registrationNeedsVerification(session.claims)) {
      // Intake and file uploads recover through an explicit click. A popup opened after
      // token/network awaits can be blocked, especially on mobile browsers.
      if (['registerProvider', 'uploadInvoice', 'removeInvoice', 'uploadEvidence'].includes(String(input.action))) throw registrationProblem('auth/requires-recent-login');
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account', login_hint: user.email || '' });
      await reauthenticateWithPopup(user, provider);
    }
  }
  return (
    await httpsCallable(
      getFunctions(auth.app, "us-central1"),
      "providerPortal",
    )(input)
  ).data;
}
export async function portalAdminRequest(
  input: Record<string, unknown>,
): Promise<any> {
  return (
    await httpsCallable(
      getFunctions(auth.app, "us-central1"),
      "manageProviderPortal",
    )(input)
  ).data;
}
export function downloadPortalFile(
  file: { base64: string; contentType: string; fileName: string },
  preview = false,
) {
  const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(
    new Blob([bytes], { type: file.contentType }),
  );
  if (!preview) {
    const a = document.createElement("a");
    a.href = url;
    a.download = file.fileName;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  return url;
}
export async function signPortalDocument(
  doc: any,
  input: {
    dni: string;
    typedName: string;
    signatureType?: "typed" | "drawn";
    signatureImage?: string;
    fieldId?: string;
  },
  onProgress?: (message: string) => void,
) {
  const actor = auth.currentUser;
  if (!actor) throw Error("Iniciá sesión.");
  if (fullSigningRoute(doc, actor.email || '')) throw Error('Revisá todos los campos en GB Sign para confirmar la firma.');
  const fields = personalSignatureFields(doc.signatureFields, actor.email || "");
  const field = fields.find(f => f.id === input.fieldId);
  if (!doc.signed && !field)
    throw Error("Seleccioná un recuadro de firma asignado a tu cuenta.");
  onProgress?.('Conectando con el servicio de firma…');
  const { config } = await portalRequest({ action: "signingSession" });
  const app =
    getApps().find((a) => a.name === "provider-portal-sign") ||
    initializeApp(config, "provider-portal-sign");
  const remoteAuth = getAuth(app);
  await setPersistence(remoteAuth, inMemoryPersistence);
  const remote = getFunctions(app, "us-central1");
  const session = (
    await httpsCallable(
      remote,
      "exchangeGoatSession",
    )({ goatIdToken: await actor.getIdToken(true) })
  ).data as { customToken: string };
  // A second app retains the GOAT session. The short-lived exchange never appears in a URL or storage.
  await signInWithCustomToken(remoteAuth, session.customToken);
  try {
    if (doc.signed) {
      onProgress?.('Completando el PDF firmado…');
      return (
        await httpsCallable(
          remote,
          "generateDocumentArtifacts",
          { timeout: 150000 },
        )({ projectId: doc.projectId, docId: doc.documentId })
      ).data;
    }
    onProgress?.('Registrando tu firma y preparando el PDF…');
    return (
      await httpsCallable(
        remote,
        "signDocument",
        { timeout: 150000 },
      )({
        projectId: doc.projectId,
        docId: doc.documentId,
        requestId: doc.id,
        fieldId: field.id,
        documentSha256: doc.sha256,
        signatureType: input.signatureType || "typed",
        signatureImage: input.signatureImage || "",
        dni: input.dni,
        typedName: input.typedName,
        clientEvidence: {
          userAgent: navigator.userAgent,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          language: navigator.language,
        },
        acceptedText:
          "Declaro que revisé este documento y acepto firmarlo electrónicamente con mi cuenta verificada, dejando constancia de mi identidad declarada, fecha y evidencia asociada al documento.",
      })
    ).data;
  } catch (error: any) {
    // A previous attempt may have recorded the signature but failed generating its artifacts.
    if (error.code !== "functions/already-exists") throw error;
    onProgress?.('Tu firma ya está guardada. Completando el PDF…');
    return (
      await httpsCallable(
        remote,
        "generateDocumentArtifacts",
        { timeout: 150000 },
      )({ projectId: doc.projectId, docId: doc.documentId })
    ).data;
  } finally {
    await remoteAuth.signOut();
  }
}
