import { portalAdminRequest } from './providerPortal';

export const canHaveCashReceipt = (payment: any) => Boolean(payment?.id && payment?.method === 'caja_efectivo'
  && ['general', 'personal'].includes(payment.cashAccount) && payment.cashMovementId && payment.amount > 0 && !payment.sharedRecordId);
export const cashReceiptStatus = (status: string) => ({ preparing: 'Preparando solicitud', requested: 'Pendiente de firma', signed: 'Recibo firmado', cancelled: 'Anulado', replaced: 'Pago modificado · antecedente' } as Record<string, string>)[status] || status;

export async function requestRecordedCashReceipt(scope: { projectId: string; collectionName: string; itemId: string; paymentId: string },
  parts: { ars: number; usd: number; rate: number }) {
  const result = await portalAdminRequest({ action: 'cashReceiptSource', ...scope });
  if (result.receipts?.some((receipt: { status: string }) => ['requested', 'signed'].includes(receipt.status))) return;
  await portalAdminRequest({ action: 'requestCashReceipt', ...scope, expectedFingerprint: result.source.fingerprint,
    parts, attemptId: scope.paymentId });
}
