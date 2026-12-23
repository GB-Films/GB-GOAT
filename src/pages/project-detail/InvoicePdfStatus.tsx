import { Check, CircleAlert, TriangleAlert } from 'lucide-react';
import { arcaStatus, type ArcaReview } from '../../lib/arcaReview';
import { cn } from '../../lib/utils';
import { moneyCents } from '../../lib/sharedAllocations';
import type { ExpenseInvoiceDocument } from '../../lib/invoices';

const messages: Record<string, string> = {
  no_text: 'El PDF parece escaneado. Subí el PDF original con texto seleccionable para leerlo.',
  not_pdf: 'El archivo está adjunto. Para leerlo, subí la factura en PDF original.',
  invalid_pdf: 'No pudimos abrir el PDF. Volvé a descargarlo del emisor y adjuntalo.',
  too_many_pages: 'El PDF tiene más de 8 páginas. Adjuntá la factura por separado.',
  unrecognized: 'No pudimos identificar los datos fiscales con seguridad. Revisá el PDF original.',
  foreign_currency: 'La factura está en moneda extranjera. Revisá el costo en pesos.',
  ambiguous_amount: 'No pudimos separar el IVA del total con seguridad. Revisá los importes del PDF.',
  unavailable: 'No pudimos leer el archivo asociado a esta fila. Revisá el adjunto.',
  no_provider: 'Asigná un proveedor a la fila para verificar el emisor.',
  provider_cuit_missing: 'Falta un CUIT válido en la ficha del proveedor. Pedí que completen sus datos.',
  issuer_unreadable: 'No encontramos un CUIT emisor válido en el PDF. Revisá el campo del emisor.',
  recipient_unreadable: 'No encontramos un CUIT receptor válido. Revisá si la factura está a nombre de Gran Berta S.R.L.',
  issuer_mismatch: 'El CUIT emisor no coincide con el proveedor ni con un tercero autorizado para este trabajo.',
  recipient_mismatch: 'El CUIT receptor no corresponde a Gran Berta S.R.L. Pedí la factura con los datos correctos.',
  duplicate: 'La misma factura figura en otro registro. Revisá el vínculo antes de aplicar el importe.',
  multiple_invoices: 'Hay más de una factura en la fila. Revisá cuánto corresponde aplicar.',
  batch_review: 'Se eligieron varios archivos juntos. Revisá cuánto corresponde aplicar a esta fila.',
  payment_exists: 'La fila ya tiene historial de pagos. Revisá el importe antes de corregir la partida.',
  amount_mismatch: 'El importe de la factura difiere del importe cargado. Se conservó el valor de la fila.',
  expense_changed: 'La fila cambió desde que se adjuntó el archivo. Compará el importe leído con el actual.',
  confirm_external: 'La carga requiere revisión de Producción. Compará el importe leído con el de la fila.',
  quantity_precision: 'El importe no se puede distribuir entre la cantidad actual a dos decimales.',
};

type Check = {
  id: string; providerId: string; issues: string[]; issuer: 'provider' | 'third_party' | null;
  shared?: boolean; arca?: ArcaReview;
  number?: string; applied: boolean; netCents?: number; vatCents?: number; totalCents?: number;
};
type InvoiceRow = { providerId?: string; total?: number; invoicePdfChecks?: Check[]; sharedInvoices?: unknown[] };
const currency = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' });
const format = (cents: number) => currency.format(cents / 100);

export function invoicePdfStatus(item: InvoiceRow, invoice: ExpenseInvoiceDocument) {
  const check = item.invoicePdfChecks?.find(row => !row.shared && row.id === (invoice.id || invoice.portalUploadId || invoice.pdfCheckId) && row.providerId === (item.providerId || ''));
  if (!check) return null;
  const rowCents = typeof item.total === 'number' && Number.isFinite(item.total) ? moneyCents(item.total) : undefined;
  const differs = check.netCents !== undefined && rowCents !== undefined && rowCents !== check.netCents;
  const issues = check.issues.filter(issue => issue !== 'amount_mismatch' || differs || rowCents === undefined);
  if (differs && !issues.includes('amount_mismatch')) issues.push('amount_mismatch');
  const mismatch = issues.includes('issuer_mismatch') || issues.includes('recipient_mismatch');
  const arca = arcaStatus(check.arca, check.issuer === 'third_party');
  const tone = mismatch || arca?.rejected ? 'error' : issues.length || (arca && !arca.ok) ? 'review' : 'ok';
  const title = mismatch ? 'Datos fiscales a corregir' : issues.length ? 'Factura para revisar' : arca?.label || 'Controles internos correctos';
  const details = issues.map(issue => messages[issue] || 'Revisá los datos de la factura.');
  if (arca) details.push(arca.detail);
  const amount = check.netCents === undefined ? '' : 'Importe sin IVA ' + format(check.netCents);
  const rowAmount = differs ? 'Importe de la fila ' + format(rowCents) : '';
  return { check, tone, title, details, amount, rowAmount, tooltip: [title, ...details, amount, rowAmount].filter(Boolean).join(' · ') } as const;
}

type InvoicePdfStatus = ReturnType<typeof invoicePdfStatus>;
const colors = {
  ok: 'bg-emerald-50 text-emerald-700 ring-emerald-300',
  review: 'bg-amber-50 text-amber-900 ring-amber-300',
  error: 'bg-rose-50 text-rose-800 ring-rose-300',
};

export function InvoicePdfBadge({ status }: { status: InvoicePdfStatus }) {
  if (!status) return null;
  const Icon = status.tone === 'ok' ? Check : status.tone === 'error' ? CircleAlert : TriangleAlert;
  return <span className={cn('absolute -right-1.5 -top-1.5 z-10 flex h-3.5 w-3.5 items-center justify-center rounded-full ring-1', colors[status.tone])} aria-hidden="true">
    <Icon className="h-2.5 w-2.5" strokeWidth={2.6} />
  </span>;
}

export function InvoicePdfDetails({ status }: { status: InvoicePdfStatus }) {
  if (!status) return null;
  const { check } = status;
  return <div className={cn('mb-2 rounded-lg px-3 py-2 text-xs ring-1 ring-inset', colors[status.tone])}>
    <div className="flex flex-wrap gap-x-3 gap-y-1">
      <strong>{status.title}</strong>
      {check.number && <span>{check.number}</span>}
      {status.amount && <span className="font-semibold">{status.amount}</span>}
      {status.rowAmount && <span>{status.rowAmount}</span>}
      {check.totalCents !== undefined && check.vatCents !== undefined && check.vatCents > 0 &&
        <span>IVA {format(check.vatCents)} · Total {format(check.totalCents)}</span>}
      {check.issuer === 'third_party' && <span>Tercero autorizado en GOAT para este trabajo</span>}
    </div>
    {status.details.length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-4">{status.details.map(detail => <li key={detail}>{detail}</li>)}</ul>}
  </div>;
}
