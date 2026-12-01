import type { ExpenseInvoiceDocument } from './invoices';
import { projectAttachmentRequest } from './portalInvoiceLink';
import { providerFinanceRequest, readProviderFile, type ProjectDocumentScope } from './providerFinance';
import { portalRequest } from './providerPortal';

export type InvoicePreviewSource =
  | { invoice: ExpenseInvoiceDocument; scope?: ProjectDocumentScope | null }
  | { recordId: string; scope: ProjectDocumentScope; fileName?: string };

type EncodedFile = { base64: string; contentType: string; fileName: string };
const previewTypes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

function originalName(invoice: ExpenseInvoiceDocument) {
  return invoice.originalFileName || invoice.fileName;
}

export function invoicePreviewName(source: InvoicePreviewSource) {
  return ('invoice' in source ? originalName(source.invoice) : source.fileName) || 'Factura';
}

export function externalInvoiceUrl(source: InvoicePreviewSource) {
  if (!('invoice' in source) || !source.invoice.url || source.invoice.portalUploadId) return null;
  try {
    const url = new URL(source.invoice.url, window.location.href);
    if (url.protocol !== 'https:' || url.username || url.password || projectAttachmentRequest(url.href)) return null;
    return url.href;
  } catch {
    return null;
  }
}

function decodeFile(file: EncodedFile) {
  if (!file?.base64) throw Error('No encontramos el archivo de la factura.');
  const bytes = Uint8Array.from(atob(file.base64), character => character.charCodeAt(0));
  return new Blob([bytes], { type: file.contentType });
}

export async function readInvoicePreview(source: InvoicePreviewSource, signal: AbortSignal) {
  if ('recordId' in source) {
    const file = await readProviderFile(source.recordId, source.scope);
    return { blob: decodeFile(file), name: file.fileName || invoicePreviewName(source) };
  }

  const { invoice, scope } = source;
  let input = invoice.url ? projectAttachmentRequest(invoice.url) : null;
  if (!input && !invoice.url && scope && invoice.path?.startsWith(`projects/${scope.projectId}/`)) {
    input = { action: 'projectAdminAttachment', projectId: scope.projectId, path: invoice.path };
  }
  if (input || invoice.portalUploadId) {
    const file = (await (input ? providerFinanceRequest(input) : portalRequest({
      action: 'internalInvoice',
      uploadId: invoice.portalUploadId,
    }))) as EncodedFile;
    return { blob: decodeFile(file), name: originalName(invoice) || file.fileName || 'Factura' };
  }

  const external = externalInvoiceUrl(source);
  if (!external) throw Error('No encontramos el archivo de la factura.');
  const response = await fetch(external, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' }).catch(() => {
    throw Error('No pudimos mostrar la factura desde ese enlace.');
  });
  if (!response.ok) throw Error(response.status === 404
    ? 'El archivo ya no está disponible en el enlace original.'
    : 'No pudimos cargar el archivo desde el enlace original.');
  const blob = await response.blob();
  if (!blob.size || blob.type === 'text/html' || blob.type === 'application/xhtml+xml') {
    throw Error('El enlace original no devolvió un archivo de factura.');
  }
  const name = originalName(invoice) || new URL(external).pathname.split('/').pop() || 'Factura';
  return { blob, name };
}

export async function invoicePreviewType(blob: Blob) {
  if (previewTypes.includes(blob.type)) return blob.type;
  // Some historical attachments were stored as generic binary. Identify the
  // formats we can render without treating an HTML response as a document.
  const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  const text = String.fromCharCode(...header);
  if (text.startsWith('%PDF-')) return 'application/pdf';
  if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return 'image/jpeg';
  if (header[0] === 0x89 && text.slice(1, 4) === 'PNG') return 'image/png';
  if (text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP') return 'image/webp';
  return '';
}
