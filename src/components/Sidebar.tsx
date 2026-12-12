import { 
  LayoutDashboard, 
  Clapperboard, 
  Truck, 
  Users, 
  BarChart3, 
  Settings, 
  Star, X, Menu, Sparkles
} from 'lucide-react';
import { ProjectDialog } from '../pages/project-detail/ProjectDialog';
import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { collection, getDocs } from 'firebase/firestore';
import { readProjectSummaries } from '../lib/projectScopedData';
import { cn } from '../lib/utils';
import { auth, db } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { providerDirectoryAccess } from '../lib/roles';
import { normalizeEmail } from '../lib/identity';
import { AccountMenu } from './AccountMenu';

const menuItems = [
  { icon: Truck, label: 'Mi proveedor', path: '/mi-proveedor', adminOnly: false },
  { icon: LayoutDashboard, label: 'Inicio', path: '/', adminOnly: false },
  { icon: Clapperboard, label: 'Proyectos', path: '/proyectos', adminOnly: false },
  { icon: Users, label: 'Accesos de proveedores', path: '/portal-proveedores', adminOnly: true },
  { icon: Truck, label: 'Proveedores', path: '/proveedores', adminOnly: true, productionLead: true },
  { icon: Users, label: 'Clientes', path: '/clientes', adminOnly: true },
  { icon: Users, label: 'Equipo', path: '/equipo', adminOnly: true },
  { icon: BarChart3, label: 'Reportes', path: '/reportes', adminOnly: true },
  { icon: Settings, label: 'Configuración', path: '/configuracion', adminOnly: true },
];

const roleLabels: Record<string, string> = {
  admin: 'Administrador',
  ayudante_admin: 'Ayudante Admin',
  jefe_produccion: 'Jefe de Producción',
  colaborador: 'Colaborador',
  portal: 'Proveedor',
};
const EMPTY_PINNED_PROJECT_IDS: string[] = [];

export default function Sidebar({ assistantOpen, onAssistant }: { assistantOpen?: boolean; onAssistant?: () => void }) {
  const { profile, user, setProjectPinned, pinningProjectId } = useAuth();
  const [moreOpen, setMoreOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setMoreOpen(false), [pathname]);
  const pinnedProjectIds: string[] = Array.isArray(profile?.pinnedProjectIds) ? profile.pinnedProjectIds : EMPTY_PINNED_PROJECT_IDS;
  const [pinnedProjects, setPinnedProjects] = useState<any[]>([]);
  const logoSrc = `${(import.meta as any).env.BASE_URL}gb-films-logo.png`;

  const filteredMenuItems = menuItems.filter(item => (profile?.role !== 'portal' || item.path === '/mi-proveedor') && (
    profile?.role === 'admin'
    || !item.adminOnly
    || (item.productionLead && providerDirectoryAccess(profile?.role))
  ));

  const primary = ['/proyectos', '/mi-proveedor'];
  const secondary = filteredMenuItems.filter(item => item.path !== '/' && !primary.includes(item.path));
  const moreActive = secondary.some(item => pathname === item.path || pathname.startsWith(item.path + '/'));

  useEffect(() => {
    let active = true;
    const fetchPinnedProjects = async () => {
      if (!profile?.uid || !profile?.email || pinnedProjectIds.length === 0) {
        setPinnedProjects([]);
        return;
      }

      try {
        const rows = profile.role === 'admin'
          ? (await getDocs(collection(db, 'projects'))).docs.map(item => ({ id: item.id, ...item.data() }))
          : await readProjectSummaries();
        const projectById = new Map(rows.map(item => [item.id, item]));
        if (active) setPinnedProjects(
          pinnedProjectIds
            .map((projectId) => projectById.get(projectId))
            .filter(Boolean)
            .slice(0, 8)
        );
      } catch (error) {
        console.error('Error fetching pinned projects:', error);
      }
    };

    void fetchPinnedProjects();
    return () => { active = false; };
  }, [pinnedProjectIds, profile]);

  return (
    <>
    <aside className="sticky top-0 hidden h-dvh min-h-0 w-52 shrink-0 self-start flex-col overflow-hidden border-r border-white/10 bg-[#020817] text-white shadow-2xl shadow-slate-950/30 lg:flex">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_25%_0%,rgba(59,130,246,0.18),transparent_36%),linear-gradient(180deg,rgba(15,23,42,0.95),#020817)] pointer-events-none" />
      <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
        <div className="mb-5 flex justify-center border-b border-white/10 pb-5">
          <img
            src={logoSrc}
            alt="GB Films"
            className="w-20 h-auto object-contain drop-shadow-[0_12px_28px_rgba(0,0,0,0.45)]"
          />
        </div>
        <div className="text-[10px] font-semibold text-slate-400 uppercase tracking-[0.22em] mb-3 px-2.5">Menú</div>

        <nav className="space-y-1">
          {filteredMenuItems.map((item) => (
            <NavLink
              key={item.path}
              to={item.path}
              className={({ isActive }) => cn(
                "flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold transition-all group",
                isActive 
                  ? "bg-white text-slate-950"
                  : "text-slate-300 hover:text-white hover:bg-white/10"
              )}
            >
              {({ isActive }) => (
                <>
                  <item.icon className={cn("w-4 h-4", isActive ? "text-slate-900" : "text-slate-400 group-hover:text-white")} />
                  {item.label}
                </>
              )}
            </NavLink>
          ))}
        </nav>

        {pinnedProjects.length > 0 && (
          <div className="mt-5 border-t border-white/10 pt-4">
            <div className="text-[10px] font-semibold text-slate-400 uppercase tracking-[0.22em] mb-2 px-2.5">Favoritos</div>
            <div className="space-y-1">
              {pinnedProjects.filter(project => pinnedProjectIds.includes(project.id)).map((project) => (
                <div key={project.id} className="flex items-center gap-1">
                <NavLink
                  to={`/proyectos/${project.id}`}
                  className={({ isActive }) => cn(
                    "flex min-w-0 flex-1 items-center gap-2 px-3 py-2 rounded-lg text-[11px] font-semibold transition-all group",
                    isActive
                      ? "bg-white/15 text-white"
                      : "text-slate-300 hover:text-white hover:bg-white/10"
                  )}
                  title={project.name}
                >
                  <Star className="w-3.5 h-3.5 text-amber-400 fill-current shrink-0" />
                  <span className="truncate">{project.name || 'Proyecto sin nombre'}</span>
                </NavLink>
                <button type="button" disabled={Boolean(pinningProjectId)}
                  title="Quitar de favoritos" aria-label={`Quitar de favoritos: ${project.name}`}
                  onClick={() => { void setProjectPinned(project.id, false).catch(error => { console.error('Error removing favorite:', error); alert('No se pudo guardar el favorito. Reintentá.'); }); }}
                  className="shrink-0 rounded-md p-2 text-slate-400 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-blue-400 disabled:cursor-wait disabled:opacity-50">
                  <X className="h-3.5 w-3.5" />
                </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {onAssistant && <button type="button" aria-expanded={assistantOpen} onClick={onAssistant}
        className="relative mx-4 mb-3 flex min-h-10 shrink-0 items-center gap-2.5 rounded-xl bg-white/10 px-3 text-xs font-semibold hover:bg-white/20">
        <Sparkles size={16} className="text-emerald-300" /> Asistente
      </button>}
      <AccountMenu name={user?.displayName || profile?.displayName || 'GB FILMS'} email={user?.email || profile?.email || ''}
        role={roleLabels[profile?.role] || 'Colaborador'} photoURL={user?.photoURL || profile?.photoURL} onSignOut={() => { void auth.signOut(); }} />
    </aside>
    <nav aria-label="Navegación principal" className="fixed inset-x-0 bottom-0 z-[150] flex items-center border-t border-slate-200 bg-white px-1 pt-1 pb-[max(.25rem,env(safe-area-inset-bottom))] lg:hidden">
      {primary.map(path => {
        const item = filteredMenuItems.find(entry => entry.path === path);
        if (!item) return null;
        return <NavLink key={path} to={path} className={({ isActive }) => cn(
          'flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl py-2 text-[11px] font-semibold',
          isActive ? 'bg-slate-100 text-slate-950' : 'text-slate-600')}>
          <item.icon size={19} aria-hidden="true" />
          {path === '/mi-proveedor' ? 'Mi ficha' : item.label}
        </NavLink>;
      })}
      {onAssistant && <button type="button" aria-expanded={assistantOpen} onClick={onAssistant}
        className={cn('flex min-w-0 flex-1 flex-col items-center gap-1 rounded-xl py-2 text-[11px] font-semibold',
          assistantOpen ? 'bg-slate-100 text-slate-950' : 'text-slate-600')}>
        <Sparkles size={19} aria-hidden="true" />Asistente
      </button>}
      {secondary.length > 0 && <button type="button" aria-haspopup="dialog" aria-expanded={moreOpen}
        className={cn('flex min-w-0 flex-1 flex-col items-center gap-1 rounded-xl py-2 text-[11px] font-semibold',
          moreActive ? 'bg-slate-100 text-slate-950' : 'text-slate-600')}
        onClick={() => setMoreOpen(true)}><Menu size={19} aria-hidden="true" />Más</button>}
      {moreOpen && <ProjectDialog title="Más opciones" onClose={() => setMoreOpen(false)}>
        <div className="grid gap-1">
          {secondary.map(item => <NavLink key={item.path} to={item.path} onClick={() => setMoreOpen(false)}
            className={({ isActive }) => cn('flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium',
              isActive ? 'bg-slate-900 text-white' : 'text-slate-800 hover:bg-slate-100')}>
            <item.icon size={18} aria-hidden="true" />{item.label}
          </NavLink>)}
        </div>
      </ProjectDialog>}
      <AccountMenu compact name={user?.displayName || profile?.displayName || 'GB FILMS'} email={user?.email || profile?.email || ''}
        role={roleLabels[profile?.role] || 'Colaborador'} photoURL={user?.photoURL || profile?.photoURL} onSignOut={() => { void auth.signOut(); }} />
    </nav>
    </>
  );
}
