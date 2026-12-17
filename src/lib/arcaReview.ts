export type ArcaReview = {
  issuer: string; invoice: string; issuerAt?: number; invoiceAt?: number; exhausted?: boolean;
  classification?: 'pending' | 'checked' | 'observed' | 'third_party_review' | 'rejected';
  issuerReason?: string;
  relationship?: 'provider' | 'third_party' | 'unknown';
  recordMismatch?: boolean;
};

const issuerReasons: Record<string, string> = {
  no_active_tax: 'sin impuestos activos informados en la consulta',
  no_relevant_tax: 'sin inscripción relevante confirmada',
  key_not_confirmed: 'CUIT activa sin confirmar',
  unconfirmed: 'inscripción sin confirmar',
};
const stamp = (date?: number) => date ? ' (' + new Date(date).toLocaleString('es-AR', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Argentina/Buenos_Aires',
}) + ')' : '';

export function arcaStatus(result?: ArcaReview, thirdParty = false) {
  if (!result) return null;
  const common: Record<string, string> = {
    pending: 'pendiente',
    retry: result.exhausted ? 'sin respuesta, volver a consultar' : 'sin respuesta, se reintentará',
    missing: 'faltan datos verificables del PDF original',
    review: 'observado, requiere revisión',
  };
  const issuer = result.issuer === 'active' ? 'CUIT con inscripción activa' :
    (result.issuerReason && issuerReasons[result.issuerReason]) || common[result.issuer] || 'sin verificar';
  const invoice = result.invoice === 'confirmed' ? 'constatado' : result.invoice === 'rejected' ? 'rechazado' : common[result.invoice] || 'sin verificar';
  const special = thirdParty || result.relationship === 'third_party' || result.classification === 'third_party_review';
  const rejected = result.invoice === 'rejected';
  const ok = !special && !result.recordMismatch && result.relationship === 'provider' &&
    result.classification === 'checked' && result.issuer === 'active' && result.invoice === 'confirmed';
  const pending = !special && !rejected && !result.exhausted && !result.recordMismatch &&
    result.classification !== 'observed' && [result.issuer, result.invoice].some(s => s === 'pending' || s === 'retry');
  const label = rejected ? 'ARCA rechazó el comprobante' : special ? 'Revisión especial de tercero' :
    ok ? 'Controles ARCA correctos' : pending ? 'Consulta ARCA pendiente' : 'Control fiscal observado';
  const detail = [
    'ARCA · Padrón del emisor al consultar · ' + issuer + stamp(result.issuerAt),
    'Comprobante ' + invoice + stamp(result.invoiceAt),
    result.recordMismatch && 'Los datos del registro difieren del PDF. Revisá el folio y los CUIT.',
    result.relationship === 'unknown' && 'Falta identificar al prestador para comparar los CUIT.',
    special && 'Revisá el vínculo del emisor con el prestador aunque esté autorizado a cobrar.',
    'La consulta no acredita la situación al emitir ni determina deducciones o crédito fiscal de IVA.',
  ].filter(Boolean).join(' · ');
  const priority = rejected ? 4 : special ? 3 : ok ? 0 : pending ? 1 : 2;
  return { ok, rejected, pending, label, detail, priority };
}
