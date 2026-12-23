import { useEffect, useState } from 'react';
import { arcaStatus, type ArcaReview } from '../lib/arcaReview';
import { providerFinanceRequest } from '../lib/providerFinance';

type Target = { projectId: string; collectionName: string; itemId: string };

// Read-only notice. The payment submit handler never awaits a verification.
export function ArcaPaymentNotice({ targets }: { targets: Target[] }) {
  const key = JSON.stringify(targets.map(({ projectId, collectionName, itemId }) => ({ projectId, collectionName, itemId })));
  const [state, setState] = useState<{ key: string; message: string }>();
  useEffect(() => {
    if ((import.meta as ImportMeta & { env?: { VITE_GOAT_ARCA_ENABLED?: string } }).env?.VITE_GOAT_ARCA_ENABLED !== 'true' || key === '[]') return;
    let current = true;
    const timeout = setTimeout(async () => {
      try {
        const rows = JSON.parse(key) as Target[];
        const results: ArcaReview[] = [];
        for (let i = 0; i < rows.length && current; i += 10) {
          const response = await providerFinanceRequest({ action: 'reviewArcaBeforePayment', targets: rows.slice(i, i + 10) }) as {
            enabled: boolean; results?: ArcaReview[];
          };
          if (!response.enabled) throw Error();
          results.push(...(response.results || []));
        }
        const statuses = results.flatMap(result => {
          const status = arcaStatus(result);
          return status && !status.ok ? [status] : [];
        }).sort((a, b) => b.priority - a.priority);
        const top = statuses[0];
        if (current) setState({ key, message: !top ? '' : results.length === 1 ? top.label + '. ' + top.detail :
          top.label + '. ' + statuses.length + ' de ' + results.length + ' comprobantes pendientes o para revisar. Consultá cada factura.' });
      } catch {
        if (current) setState({ key, message: 'No se pudo solicitar el control de ARCA. Revisá la factura antes de pagar.' });
      }
    }, 180);
    return () => { current = false; clearTimeout(timeout); };
  }, [key]);
  if (state?.key !== key || !state.message) return null;
  return <p role="status" className="rounded-lg bg-amber-50 p-2 text-xs text-amber-950">{state.message} Podés continuar con el registro.</p>;
}
