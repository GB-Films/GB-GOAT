export type ArcaReview = {
  issuer: string; invoice: string; issuerAt?: number; invoiceAt?: number; exhausted?: boolean;
};

export function arcaStatus(result?: ArcaReview) {
  if (!result) return null;
  const common: Record<string, string> = {
    pending: 'pendiente',
    retry: result.exhausted ? 'sin respuesta, volver a consultar antes de pagar' : 'sin respuesta, se reintentará',
    missing: 'faltan datos verificables del PDF original',
    review: 'requiere revisión',
  };
  const issuer = result.issuer === 'active' ? 'CUIT con inscripción activa' : common[result.issuer] || 'sin verificar';
  const invoice = result.invoice === 'confirmed' ? 'constatado' : result.invoice === 'rejected' ? 'rechazado' : common[result.invoice] || 'sin verificar';
  const stamp = (date?: number) => date ? ' (' + new Date(date).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }) + ')' : '';
  const ok = result.issuer === 'active' && result.invoice === 'confirmed';
  const rejected = result.invoice === 'rejected';
  const pending = [result.issuer, result.invoice].includes('pending');
  return { ok, rejected, pending, label: rejected ? 'ARCA rechazó el comprobante' : ok ? 'ARCA consultada' :
    pending ? 'Consulta ARCA pendiente' : 'Revisar en ARCA',
    detail: 'ARCA · Emisor ' + issuer + stamp(result.issuerAt) + ' · Comprobante ' + invoice + stamp(result.invoiceAt) };
}
