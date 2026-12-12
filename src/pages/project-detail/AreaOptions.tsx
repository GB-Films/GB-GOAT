import { useState } from 'react';
import { Ellipsis, Trash2 } from 'lucide-react';
import { ProjectDialog } from './ProjectDialog';

export function AreaOptions({ area, deleting, onDeactivate, onDelete }: {
  area: string; deleting: boolean; onDeactivate: () => void; onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" aria-label={'Opciones de ' + area} aria-haspopup="dialog" disabled={deleting}
      className="rounded-lg p-2 text-slate-200 hover:bg-white/10" onClick={() => setOpen(true)}>
      <Ellipsis size={18} />
    </button>
    {open && <ProjectDialog title={area} onClose={() => setOpen(false)}>
      <div className="flex flex-col items-start gap-2">
        <button type="button" onClick={() => { setOpen(false); onDeactivate(); }}
          className="hidden rounded-lg px-3 py-3 text-sm text-slate-800 hover:bg-slate-100 sm:block">Desactivar gestión del área</button>
        <button type="button" disabled={deleting} onClick={() => { setOpen(false); onDelete(); }}
          className="inline-flex items-center gap-2 rounded-lg px-3 py-3 text-sm font-medium text-red-700 hover:bg-red-50">
          <Trash2 size={16} />Eliminar área y sus gastos
        </button>
      </div>
    </ProjectDialog>}
  </>;
}
