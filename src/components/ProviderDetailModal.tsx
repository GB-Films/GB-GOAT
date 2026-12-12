import type { PaymentExpenseTarget } from '../lib/providerPaymentSelection';
import { useAuth } from '../context/AuthContext';
import { ProviderDetailView } from './ProviderDetailView';
import { ProviderFinancePanel } from './ProviderFinancePanel';
import { ProviderCompanyPanel } from './ProviderCompanyPanel';
import { openProviderFile } from '../lib/providerFinance';
import { useState } from 'react';
import { ProviderAdministrationPanel, type ProviderAdministrationState } from './ProviderAdministrationPanel';
import { ProviderAuthorizationsPanel } from './ProviderAuthorizationsPanel';

export function ProviderDetailModal({ detail, loading, onClose, onChanged, initialProjectId, paymentTarget }: { detail: any; loading: boolean; onClose: () => void; onChanged?: () => void; initialProjectId?: string; paymentTarget?: PaymentExpenseTarget }) {
  const { profile } = useAuth();
  const [administration, setAdministration] = useState<ProviderAdministrationState | null>(null);
  const administrative = administration?.providerId === detail.provider.id && administration.active;
  return <ProviderDetailView detail={detail} loading={loading} onClose={onClose} initialProjectId={initialProjectId} openFinanceInitially={Boolean(paymentTarget)} onOpenSharedDocument={openProviderFile}
    administrative={administrative} administrativeContact={administrative ? administration.contactEmail : undefined}
    authorizationPanel={!loading && detail.provider.type === 'persona' ? <ProviderAuthorizationsPanel key={`authorizations:${detail.provider.id}`} providerId={detail.provider.id} lines={detail.lines || []} global={['admin', 'ayudante_admin'].includes(profile?.role) || profile?.email === 'info@granbertafilms.com'} initialProjectId={initialProjectId} /> : undefined}
    administrationPanel={!loading && detail.provider.type === 'empresa' && ['admin', 'ayudante_admin'].includes(profile?.role) ? <ProviderAdministrationPanel providerId={detail.provider.id} onState={setAdministration} onChanged={onChanged} /> : undefined}
    companyPanel={!loading && administration?.providerId === detail.provider.id && !administrative && detail.provider.type === 'empresa' && ['admin', 'ayudante_admin'].includes(profile?.role) ? <ProviderCompanyPanel providerId={detail.provider.id} /> : undefined}
    financePanel={!loading && profile?.role === 'admin' ? <ProviderFinancePanel provider={detail.provider} lines={detail.lines} cashProjects={detail.cashProjects} paymentTarget={paymentTarget} onChanged={onChanged} /> : undefined} />;
}
