import { useRef, useState } from 'react';
import { portalAdminRequest } from '../../lib/providerPortal';

export function HolderCashForm({ projectId, collectionName, itemId, providerId, name, balance, onRecorded }: {
  projectId: string; collectionName: string; itemId: string; providerId: string; name: string;
  balance: number; onRecorded: (result: Awaited<ReturnType<typeof portalAdminRequest>>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
  return <details className="mt-2 rounded-lg border bg-white p-3 text-sm text-slate-900">
    <summary className="cursor-pointer font-semibold">Efectivo al titular · Caja General</summary>
    <form onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      const form = new FormData(event.currentTarget);
      const amount = Number(form.get('amount'));
      const ctMovementId = String(form.get('ct') || '').trim().toUpperCase();
      const payload = { action: 'registerGroupedCashDelivery', holderCash: true, confirmedInHand: form.has('confirmed'),
        providerId, sourceProjectId: projectId, cashAccount: 'general', date: form.get('date'), ctMovementId,
        parts: { ars: amount, usd: 0, rate: 0 }, amount, detail: 'Efectivo en mano al titular',
        applications: [{ projectId, collectionName, itemId, kind: 'payment', amount, expectedBalance: balance }] };
      const key = JSON.stringify(payload);
      if (!window.confirm('¿Registrar $' + amount.toLocaleString('es-AR') + ' entregados a ' + name + ' y pedirle recibo? Se descontarán de Caja General en GOAT.')) return;
      if (attempt.current?.key !== key) attempt.current = { key, id: crypto.randomUUID() };
      setBusy(true); setError('');
      try {
        const result = await portalAdminRequest({ ...payload, deliveryId: attempt.current.id });
        onRecorded(result);
      } catch (e) {
        setError(e instanceof Error && e.message !== 'internal' ? e.message : 'No se pudo confirmar. Revisá el historial antes de reintentar con los mismos datos.');
      } finally { setBusy(false); }
    }}>
      <fieldset disabled={busy} className="mt-3 grid gap-3">
        <p>Quién recibió el efectivo <strong className="block">{name}</strong></p>
        <p>El pago reduce el saldo de este trabajo. Se conservan la factura y la autorización del tercero para el saldo restante.</p>
        <label>Importe en pesos<input required name="amount" type="number" min="0.01" step="0.01" max={balance} defaultValue={balance} className="block w-full rounded border p-2" /></label>
        <label>Fecha de entrega<input required name="date" type="date" defaultValue={today} max={today} className="block w-full rounded border p-2" /></label>
        <label>Si ya figura en CT, ingresá su referencia<input name="ct" placeholder="MC-EF-…" className="block w-full rounded border p-2" /></label>
        <label><input required type="checkbox" name="confirmed" /> Confirmo que {name} recibió este efectivo en mano y que todavía no está registrado en GOAT.</label>
        {error && <p role="alert" className="text-rose-700">{error}</p>}
        <button className="rounded-lg bg-slate-900 p-3 text-white">{busy ? 'Registrando…' : 'Registrar efectivo y pedir recibo'}</button>
      </fieldset>
    </form>
  </details>;
}
