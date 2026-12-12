import { cn } from '../../lib/utils';

export function AreaBudgetSummary({ assigned, spent, balance, areas }: {
  assigned: number;
  spent: number;
  balance: number;
  areas: string[];
}) {
  const selectedLabel = `${areas.length} ${areas.length === 1 ? 'área seleccionada' : 'áreas seleccionadas'} · ${areas.join(', ')}`;
  return (
    <section aria-label="Resumen presupuesto de áreas" className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-sm sm:h-[50px] sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:py-1.5">
      <div className="min-w-0 sm:flex-1">
        <h3 className="text-[10px] font-black uppercase leading-4 tracking-widest text-slate-700">Resumen presupuesto</h3>
        <p title={selectedLabel} className="truncate text-[11px] leading-3 text-slate-500">{selectedLabel}</p>
      </div>
      <dl className="grid grid-cols-3 gap-1 sm:shrink-0 sm:gap-8 sm:text-right lg:gap-12">
        <div>
          <dt className="text-[11px] font-medium leading-4 text-slate-500">Presupuesto</dt>
          <dd className="wrap-anywhere tabular-nums text-xs font-bold leading-5 text-slate-900 sm:text-sm">${assigned.toLocaleString('es-AR')}</dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium leading-4 text-slate-500">Gasto global</dt>
          <dd className="wrap-anywhere tabular-nums text-xs font-bold leading-5 text-red-600 sm:text-sm">${spent.toLocaleString('es-AR')}</dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium leading-4 text-slate-500">Saldo</dt>
          <dd className={cn('wrap-anywhere tabular-nums text-xs font-bold leading-5 sm:text-sm', balance >= 0 ? 'text-emerald-600' : 'text-red-600')}>${balance.toLocaleString('es-AR')}</dd>
        </div>
      </dl>
    </section>
  );
}
