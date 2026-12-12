import { useState } from 'react';
import { Outlet, Navigate, useLocation } from 'react-router-dom';
import Sidebar from './Sidebar';
import { AssistantChat } from './AssistantChat';
import { useAuth } from '../context/AuthContext';
import { sendEmailVerification } from 'firebase/auth';
import { auth } from '../lib/firebase';
import { normalizeEmail } from '../lib/identity';
import { needsTeamOnboarding } from '../lib/teamOnboarding';

export default function Layout() {
  const { user, profile, loading } = useAuth();
  const location = useLocation();
  const [assistantOpen, setAssistantOpen] = useState(false);
  const showAssistant = profile?.role !== 'portal' && !needsTeamOnboarding(profile);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-screen bg-slate-50">
        <div className="flex flex-col items-center gap-4">
          <div className="w-12 h-12 border-4 border-black border-t-transparent rounded-full animate-spin"></div>
          <p className="text-sm font-medium text-slate-500">Cargando GB GOAT...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (needsTeamOnboarding(profile) && !location.pathname.startsWith('/mi-proveedor'))
    return <Navigate to="/alta-equipo" state={{ from: location.pathname }} replace />;

  if(profile?.role === 'unverified') return <div className="mx-auto max-w-lg p-8 space-y-4"><h1 className="text-xl font-bold">Verificá tu correo</h1><p>Para acceder a tus datos y firmar documentos necesitamos confirmar {user.email}.</p><button className="rounded bg-slate-900 px-4 py-2 text-white" onClick={async()=>{try{await sendEmailVerification(user);alert('Te enviamos el enlace de verificación.');}catch{alert('No pudimos enviar la verificación. Probá de nuevo en unos minutos.');}}}>Enviar enlace de verificación</button><button className="block underline" onClick={async()=>{await user.reload();await user.getIdToken(true);window.location.reload();}}>Ya lo verifiqué</button><button onClick={()=>auth.signOut()}>Cerrar sesión</button></div>;
  if(profile?.role === 'portal' && !location.pathname.startsWith('/mi-proveedor')) return <Navigate to="/mi-proveedor" replace />;

  const projectMatch = location.pathname.match(/^\/proyectos\/([^/?#]+)/);
  const currentProjectId = projectMatch ? decodeURIComponent(projectMatch[1]) : null;

  return (
    <div className="flex min-h-dvh bg-[#e9edf4]">
      <Sidebar assistantOpen={assistantOpen} onAssistant={showAssistant ? () => setAssistantOpen(value => !value) : undefined} />
      <main className="min-w-0 flex-1 bg-[#f6f7fa] p-2 pb-[calc(5rem+env(safe-area-inset-bottom))] sm:px-3 sm:pt-3 lg:p-4 lg:pb-4 overflow-auto">
        <Outlet />
      </main>
      {showAssistant && <AssistantChat open={assistantOpen} onClose={() => setAssistantOpen(false)}
        uid={user.uid}
        email={normalizeEmail(user.email || profile?.email || '')}
        globalRole={profile?.role || null}
        currentProjectId={currentProjectId}
      />}
    </div>
  );
}
