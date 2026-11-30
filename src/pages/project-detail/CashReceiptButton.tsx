import { canConfirmGeneralCashReturn, isPendingCashReceipt } from '../../lib/cashBoxes';
import { normalizeEmail } from '../../lib/identity';
import type { CashMovement } from './types';

export function CashReceiptButton({ movement, currentUserEmail, canReceiveGeneralReturn, busy, onConfirmDelivery, onConfirmReturn }: {
  movement: CashMovement; currentUserEmail: string; canReceiveGeneralReturn: boolean; busy: boolean;
  onConfirmDelivery: (movement: CashMovement) => void;
  onConfirmReturn: (movement: CashMovement) => void;
}) {
  const actorEmail = normalizeEmail(currentUserEmail);
  const returning = movement.type === 'devolucion';
  const canConfirm = returning ? canConfirmGeneralCashReturn(movement, actorEmail, canReceiveGeneralReturn)
    : Boolean(actorEmail && isPendingCashReceipt(movement) && normalizeEmail(movement.toUserEmail) === actorEmail);
  if (!canConfirm) return null;
  return <button type="button" disabled={busy}
    onClick={() => (returning ? onConfirmReturn : onConfirmDelivery)(movement)}
    className="rounded-md bg-amber-950 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
    {busy ? 'Confirmando…' : 'Confirmar recepción'}
  </button>;
}
