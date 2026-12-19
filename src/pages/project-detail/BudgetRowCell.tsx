import { lazy, Suspense, useContext, useEffect, useRef, useState } from 'react';
import { Copy, Link2, Plus } from 'lucide-react';
import { cn } from '../../lib/utils';
import { ExpensePayment } from './ExpenseView';
import { expenseRegistrationState, type RegistrationEvidence } from '../../lib/providerRegistration';
import { ProviderWorkAuthorization } from '../../components/ProviderWorkAuthorization';
import { InvoiceContext } from '../../components/SharedExpenseInvoices';
import { hasMultiRowLinkedExpenseFile } from '../../lib/sharedExpenseInvoices';
import { searchScopedExpenseProviders, type ScopedProviderOption } from '../../lib/projectScopedData';
import { useParams } from 'react-router-dom';
import {
  formatIdentifier,
  inferLegacyIdentifiers,
  normalizeDigits,
  normalizeProviderText,
  providerDisplayName,
  providerMatchesLegacyReference,
  providerMatchesSearch,
} from '../../lib/providerConstants';
const ProviderProfileDialog = lazy(() => import('../../components/ProviderProfileDialog'));

interface BudgetRowCellProps {
  item: any;
  collectionName?: 'budgetItems' | 'areaExpenses';
  providers?: any[];
  onUpdate: (itemId: string, updates: any) => Promise<void>;
  onDelete?: (itemId: string) => Promise<void>;
  type: 'provider' | 'description' | 'price' | 'quantity' | 'paid';
  onManagePayment?: (item: any) => void;
  disabledPayment?: boolean;
  disabled?: boolean;
  readOnlyReason?: string;
  canCopyProviderInfo?: boolean;
  onCreateProviderInvite?: (item: any) => Promise<boolean | void> | boolean | void;
  onDetachProviderInvite?: (item: any) => Promise<boolean>;
  browseExpenseProviders?: boolean;
  onSelectScopedProvider?: (item: any, option: ScopedProviderOption) => Promise<void>;
  creatingProviderInvite?: boolean;
  registrationEvidence?: RegistrationEvidence;
}

export function BudgetRowCell({ item, collectionName, providers, onUpdate, type, onManagePayment, disabledPayment, disabled, readOnlyReason, canCopyProviderInfo, onCreateProviderInvite, onDetachProviderInvite, browseExpenseProviders, onSelectScopedProvider, creatingProviderInvite, registrationEvidence }: BudgetRowCellProps) {
  const { id: projectId } = useParams();
  const { records: linkedRecords } = useContext(InvoiceContext);
  const [isEditingProvider, setIsEditingProvider] = useState(false);
  const [showProviderInfo, setShowProviderInfo] = useState(false);
  const [showProviderDetail, setShowProviderDetail] = useState(false);
  const [providerSearch, setProviderSearch] = useState('');
  const scopedPicker = Boolean(onSelectScopedProvider);
  const browse = Boolean(scopedPicker && browseExpenseProviders);
  const [pageStart, setPageStart] = useState(0);
  const [searchResult, setSearchResult] = useState<{ key: string; options?: ScopedProviderOption[]; total?: number; error?: string }>();
  const [savingProvider, setSavingProvider] = useState(false);
  const [providerSaveError, setProviderSaveError] = useState('');
  const [fieldDraft, setFieldDraft] = useState<string>();
  const [unsaved, setUnsaved] = useState<string>();
  const fieldInput = useRef<HTMLInputElement>(null);
  const draftBase = useRef<string | undefined>(undefined);
  const [savingField, setSavingField] = useState(false);
  const [fieldError, setFieldError] = useState('');
  const query = providerSearch.trim();
  const canRunSearch = browse || query.replace(/[^\p{L}\p{N}]/gu, '').length >= 3;
  const seconds = item.updatedAt?.seconds;
  const nanoseconds = item.updatedAt?.nanoseconds;
  const searchKey = JSON.stringify([projectId, item.id, seconds, nanoseconds, query, browse, pageStart]);
  const currentResult = searchResult?.key === searchKey ? searchResult : undefined;
  const [detachingProviderInvite, setDetachingProviderInvite] = useState(false);
  const [copiedProviderField, setCopiedProviderField] = useState('');
  const [dropdownPosition, setDropdownPosition] = useState({ top: 0, left: 0, width: 256 });
  const providerCellRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isEditingProvider) { setPageStart(0); setSearchResult(undefined); return; }
    if (!scopedPicker || disabled || readOnlyReason || !projectId || !canRunSearch) return;
    let current = true;
    const timer = window.setTimeout(() => {
      searchScopedExpenseProviders(projectId, item.id, { seconds, nanoseconds }, query, browse ? pageStart : undefined).then(
        ({ providers, total }) => { if (current) setSearchResult({ key: searchKey, options: providers, total }); },
        error => { if (current) setSearchResult({ key: searchKey, error: error instanceof Error ? error.message : 'No pudimos buscar. Volvé a intentar.' }); },
      );
    }, 250);
    return () => { current = false; window.clearTimeout(timer); };
  }, [scopedPicker, browse, pageStart, isEditingProvider, disabled, readOnlyReason, projectId, item.id, seconds, nanoseconds, canRunSearch, query, searchKey]);

  const selectProvider = async (option: ScopedProviderOption) => {
    if (onSelectScopedProvider) {
      setSavingProvider(true);
      setProviderSaveError('');
      try {
        await onSelectScopedProvider(item, option);
      } catch (error) {
        setProviderSaveError(error instanceof Error ? error.message : 'No pudimos asignar el proveedor. Volvé a intentar.');
        return;
      } finally {
        setSavingProvider(false);
      }
    } else {
      onUpdate(item.id, { providerId: option.id, providerName: option.name, providerInviteLink: null });
    }
    setIsEditingProvider(false);
    setProviderSearch('');
  };
  
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        dropdownRef.current
        && !dropdownRef.current.contains(event.target as Node)
        && providerCellRef.current
        && !providerCellRef.current.contains(event.target as Node)
      ) {
        setIsEditingProvider(false);
        setShowProviderInfo(false);
      }
    }
    if (isEditingProvider || showProviderInfo) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isEditingProvider, showProviderInfo]);

  useEffect(() => {
    if ((!isEditingProvider && !showProviderInfo) || !providerCellRef.current) return;

    const updateDropdownPosition = () => {
      const rect = providerCellRef.current?.getBoundingClientRect();
      if (!rect) return;
      const viewportWidth = window.visualViewport?.width || window.innerWidth;
      const viewportHeight = window.visualViewport?.height || window.innerHeight;
      const dropdownWidth = Math.min(256, Math.max(220, viewportWidth - 24));
      const left = Math.max(12, Math.min(rect.left, viewportWidth - dropdownWidth - 12));
      const dropdownHeight = isEditingProvider ? 320 : item.thirdPartyPayoutRequired ? 480 : 180;
      const opensUp = rect.bottom + dropdownHeight > viewportHeight && rect.top > dropdownHeight;
      setDropdownPosition({
        left,
        width: dropdownWidth,
        top: opensUp ? Math.max(12, rect.top - dropdownHeight + 28) : rect.bottom + 8,
      });
    };

    updateDropdownPosition();
    window.addEventListener('resize', updateDropdownPosition);
    window.addEventListener('scroll', updateDropdownPosition, true);
    window.visualViewport?.addEventListener('resize', updateDropdownPosition);
    window.visualViewport?.addEventListener('scroll', updateDropdownPosition);
    return () => {
      window.removeEventListener('resize', updateDropdownPosition);
      window.removeEventListener('scroll', updateDropdownPosition, true);
      window.visualViewport?.removeEventListener('resize', updateDropdownPosition);
      window.visualViewport?.removeEventListener('scroll', updateDropdownPosition);
    };
  }, [isEditingProvider, showProviderInfo, item.thirdPartyPayoutRequired]);

  const isInvalidProvider = item.providerName && !item.providerId && providers?.length;
  const provider = (() => {
    if (!providers?.length) return null;
    if (item.providerId) {
      const byId = providers.find((candidate) => candidate.id === item.providerId);
      if (byId) return byId;
    }

    const providerNameKey = normalizeProviderText(item.providerName);
    if (!providerNameKey) return null;

    const exactMatches = providers.filter((candidate) => normalizeProviderText(providerDisplayName(candidate)) === providerNameKey);
    if (exactMatches.length === 1) return exactMatches[0];

    const searchMatches = providers.filter((candidate) => providerMatchesLegacyReference(candidate, item.providerName));
    return searchMatches.length === 1 ? searchMatches[0] : null;
  })();
  const providerIdentifiers = inferLegacyIdentifiers(provider);
  const registrationState = expenseRegistrationState(item, providers || [], registrationEvidence);
  const provisional = registrationState === 'provisional';
  const providerCuitRaw = normalizeDigits(provider?.cuit || providerIdentifiers.cuitNormalized);
  const providerCuit = formatIdentifier(providerCuitRaw) || '';
  const providerCbu = provider?.bankAccount_cbu || provider?.bankAccount || '';
  const providerAlias = provider?.bankAccount_alias || '';
  const authorizationScope = projectId && item.providerId && collectionName ? { projectId, providerId: item.providerId, itemId: item.id,
    collectionName } : null;
  const canShowProviderInfo = Boolean(provider);
  const pendingProviderInvite = !item.providerId && !item.providerName && item.providerInviteLink?.status === 'pending'
    ? item.providerInviteLink
    : null;

  const copyProviderValue = async (label: string, value: string) => {
    if (!value) return;
    await navigator.clipboard?.writeText(value);
    setCopiedProviderField(label);
    window.setTimeout(() => setCopiedProviderField(''), 1800);
  };

  if (type === 'provider') {
    return (
      <div ref={providerCellRef} title={readOnlyReason} className={cn('relative group/provider', provisional && 'rounded-lg border border-amber-200 bg-amber-50 p-2')}>
        {(registrationState === 'loading' || registrationState === 'error') && <p className="mb-1 text-[10px] text-slate-500">
          {registrationState === 'loading' ? 'Verificando alta…' : 'Alta sin verificar · actualizá la página'}
        </p>}
        {provisional && <div className="mb-1 flex flex-wrap items-center gap-2 text-[10px] font-semibold text-amber-800">
          <span>Alta pendiente · ficha provisoria</span>
          {provider && item.providerId === provider.id && onCreateProviderInvite && !disabled && <button type="button"
            disabled={creatingProviderInvite} onClick={() => onCreateProviderInvite(item)}
            className="rounded border border-amber-300 bg-white px-2 py-1 transition-colors hover:bg-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-500 disabled:opacity-50">
            {creatingProviderInvite ? 'Generando…' : 'Copiar link de alta'}
          </button>}
        </div>}
        {registrationState === 'administrative' && <p className="mb-1 text-[10px] font-medium text-slate-500">Ficha administrativa · no requiere alta</p>}
        {item.providerId || item.providerName ? (
          <div className="flex items-center gap-2">
            <div className={cn(
              "w-5 h-5 rounded-full flex items-center justify-center text-[8px] font-black shrink-0",
              provisional ? "bg-amber-200 text-amber-950" : isInvalidProvider ? "bg-red-500 text-white animate-pulse" : "bg-slate-900 text-white"
            )}>
              {item.providerName?.[0] || '?'}
            </div>
            <button
              type="button"
              disabled={!canShowProviderInfo}
              onClick={() => {
                if (!canShowProviderInfo) return;
                setIsEditingProvider(false);
                setShowProviderInfo((value) => !value);
              }}
              className={cn(
                "min-w-0 font-semibold text-xs text-left line-clamp-2 wrap-anywhere",
                canShowProviderInfo && "hover:underline decoration-dotted cursor-pointer",
                provisional ? "text-amber-950" : isInvalidProvider ? "text-red-500 underline decoration-dotted" : "text-slate-900",
                !canShowProviderInfo && "cursor-default"
              )}
              aria-expanded={showProviderInfo}
              title={canShowProviderInfo ? item.thirdPartyPayoutRequired ? "Ver cuentas y autorización del tercero" : "Ver CUIT / CBU / Alias" : undefined}
            >
              {item.providerName || 'Sin Nombre'}
            </button>
            {!disabled && !readOnlyReason && (
              <button 
                type="button"
                onClick={() => {
                  setShowProviderInfo(false);
                  setIsEditingProvider(true);
                }}
                className="shrink-0 rounded border border-red-100 bg-red-50 p-1 text-red-600 hover:border-red-200 hover:bg-red-100 hover:text-red-700 transition-all"
                title="Modificar proveedor"
              >
                <Plus className="w-3 h-3" />
              </button>
            )}
          </div>
        ) : (
          disabled || readOnlyReason ? (
            <span className="text-slate-300 font-bold uppercase text-[9px] tracking-widest">Sin proveedor</span>
          ) : (
            <div className="flex flex-col items-start gap-1">
              <button 
                type="button"
                onClick={() => setIsEditingProvider(true)}
                className={cn(
                  "font-bold uppercase text-[9px] tracking-widest flex items-center gap-1",
                  pendingProviderInvite ? "text-blue-600 hover:text-blue-800" : "text-red-500 hover:text-red-700"
                )}
                title={pendingProviderInvite ? "Hay un link de alta pendiente" : "Asignar proveedor"}
              >
                {pendingProviderInvite ? <Link2 className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                {pendingProviderInvite ? 'Link pendiente' : 'Asignar Proveedor'}
              </button>
              {pendingProviderInvite && (
                <span className="rounded-full border border-blue-100 bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">
                  Alta enviada
                </span>
              )}
            </div>
          )
        )}

        {showProviderInfo && canShowProviderInfo && (
          <div
            ref={dropdownRef}
            style={{ top: dropdownPosition.top, left: dropdownPosition.left, width: dropdownPosition.width }}
            className="fixed max-h-[min(70vh,36rem)] overflow-y-auto max-w-[calc(100vw-24px)] bg-white border border-slate-200 shadow-2xl rounded-lg z-[420] p-3"
          >
            <div className="text-[9px] font-black uppercase tracking-widest text-slate-400 mb-2">{item.thirdPartyPayoutRequired ? 'Cuenta propia del prestador' : 'Datos del proveedor'}</div>
            {item.thirdPartyPayoutRequired && <p className="mb-2 text-[10px] text-slate-500">La cuenta del tercero para este trabajo aparece debajo.</p>}
            {[
              { label: 'Copiar CUIT', value: providerCuit, copyValue: providerCuitRaw || providerCuit },
              { label: 'Copiar CBU', value: providerCbu },
              { label: 'Copiar Alias', value: providerAlias },
            ].filter((entry) => canCopyProviderInfo && entry.value).map((entry) => (
              <div key={entry.label} className="flex items-center justify-between gap-2 py-1.5 border-t border-slate-50 first:border-0">
                <div className="min-w-0">
                  <div className="text-[8px] font-black uppercase tracking-widest text-slate-300">{entry.label.replace('Copiar ', '')}</div>
                  <div className="truncate font-mono text-[10px] font-bold text-slate-700">{entry.value}</div>
                </div>
                <button
                  type="button"
                  onClick={() => copyProviderValue(entry.label, entry.copyValue || entry.value)}
                  className={cn(
                    "shrink-0 inline-flex items-center gap-1 rounded border px-2 py-1.5 text-[9px] font-black uppercase tracking-widest transition-colors",
                    copiedProviderField === entry.label
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                      : "border-slate-100 text-slate-500 hover:text-black hover:border-black"
                  )}
                  title={entry.label}
                >
                  <Copy className="w-3 h-3" />
                  {copiedProviderField === entry.label ? 'Copiado' : 'Copiar'}
                </button>
              </div>
            ))}
            {item.thirdPartyPayoutRequired && authorizationScope && <ProviderWorkAuthorization scope={authorizationScope} canSeeBankDetails={canCopyProviderInfo} />}
            <button type="button" onClick={() => { setShowProviderInfo(false); setShowProviderDetail(true); }} className="mt-2 w-full rounded bg-slate-900 px-3 py-2 text-xs font-bold text-white">Ver ficha y comprobantes</button>
          </div>
        )}
        {showProviderDetail && provider && <Suspense fallback={<div className="fixed inset-0 z-[500] grid place-items-center bg-white/80 text-sm">Cargando proveedor…</div>}><ProviderProfileDialog provider={provider} initialProjectId={projectId} onClose={() => setShowProviderDetail(false)} /></Suspense>}
        {item.thirdPartyPayoutRequired && <button type="button" onClick={() => { setIsEditingProvider(false); setShowProviderInfo(true); }} className="mt-1 inline-flex rounded border border-indigo-200 bg-indigo-50 px-2 py-1 text-[9px] font-semibold text-indigo-800 transition-colors hover:bg-indigo-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500" title="Ver la declaración y la cuenta del tercero para este trabajo">Facturación y cobro por tercero</button>}
        {hasMultiRowLinkedExpenseFile(item, linkedRecords, authorizationScope) && <button type="button" disabled={!provider} onClick={() => setShowProviderDetail(true)} className="mt-1 text-[9px] text-indigo-600 hover:underline" title="Ver comprobantes o pagos que abarcan varias filas de gasto del proveedor">
          Comprobantes / pago vinculado
        </button>}
        
        {isEditingProvider && !disabled && !readOnlyReason && (
           <div 
             ref={dropdownRef}
             style={{ top: dropdownPosition.top, left: dropdownPosition.left, width: dropdownPosition.width }}
             className="fixed max-w-[calc(100vw-24px)] bg-white border border-slate-200 shadow-2xl rounded-lg z-[400] p-3"
           >
              <div className="relative mb-3">
                <input 
                  autoFocus
                  aria-label="Buscar proveedor"
                  placeholder={scopedPicker ? 'Buscar por nombre o razón social' : 'Buscar profesional...'}
                  maxLength={scopedPicker ? 100 : undefined}
                  disabled={savingProvider}
                  value={providerSearch}
                  onChange={(e) => { setProviderSearch(e.target.value); setPageStart(0); setProviderSaveError(''); setSearchResult(undefined); }}
                  className="w-full px-3 py-2 bg-slate-50 rounded border border-slate-100 outline-none focus:border-black text-[10px] font-medium"
                />
              </div>
              {browse && !!currentResult?.total && <div className="mb-1 flex items-center justify-between gap-1 text-[11px]">
                <button type="button" disabled={savingProvider || !pageStart} className="rounded border p-1 text-blue-700 disabled:text-slate-400"
                  onClick={() => setPageStart(Math.max(0, pageStart - 40))}>Anterior</button>
                <span role="status">{pageStart + 1}–{pageStart + (currentResult.options?.length || 0)} de {currentResult.total}</span>
                <button type="button" disabled={savingProvider || pageStart + 40 >= currentResult.total} className="rounded border p-1 text-blue-700 disabled:text-slate-400"
                  onClick={() => setPageStart(pageStart + 40)}>Siguiente</button>
              </div>}
              <div key={searchKey} className="max-h-52 overflow-y-auto custom-scrollbar">
                {(item.providerId || item.providerName) && (collectionName !== 'areaExpenses' || !item.paid && !item.paymentHistory?.length) && <button disabled={savingProvider}
                  onClick={() => {
                    onUpdate(item.id, { providerId: '', providerName: '' });
                    setIsEditingProvider(false);
                    setProviderSearch('');
                  }}
                  className="w-full text-left px-3 py-2 hover:bg-red-50 text-[10px] text-red-500 font-bold uppercase transition-colors rounded mb-1"
                >
                  Quitar proveedor actual
                </button>}
                {onDetachProviderInvite && item.providerInviteLink?.token && (
                  <button type="button" disabled={detachingProviderInvite}
                    onClick={async () => {
                      setDetachingProviderInvite(true);
                      try {
                        if (await onDetachProviderInvite(item)) setIsEditingProvider(false);
                      } finally { setDetachingProviderInvite(false); }
                    }}
                    className="mb-1 flex w-full items-center gap-2 rounded px-3 py-2 text-left text-[10px] font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50">
                    {detachingProviderInvite ? 'Desvinculando…' : 'Desvincular enlace de alta'}
                  </button>
                )}
                {onCreateProviderInvite && (
                  <button
                    type="button"
                    disabled={creatingProviderInvite || savingProvider}
                    onClick={async () => {
                      const inviteCreated = await onCreateProviderInvite(item);
                      if (inviteCreated !== false) {
                        setIsEditingProvider(false);
                        setProviderSearch('');
                      }
                    }}
                    className={cn(
                      "mb-1 flex w-full items-center gap-2 rounded px-3 py-2 text-left text-[10px] font-bold uppercase transition-colors hover:bg-blue-50 disabled:text-slate-300",
                      pendingProviderInvite ? "text-blue-700 bg-blue-50" : "text-blue-600"
                    )}
                  >
                    {pendingProviderInvite ? <Copy className="h-3 w-3" /> : <Link2 className="h-3 w-3" />}
                    {creatingProviderInvite ? 'Generando link...' : pendingProviderInvite ? 'Copiar link pendiente' : 'Generar link alta proveedor'}
                  </button>
                )}
                {scopedPicker && <p role="status" className="px-3 py-1 text-[10px] text-slate-600">
                  {!canRunSearch ? 'Escribí al menos 3 letras del nombre.'
                    : !currentResult ? 'Buscando proveedores…' : currentResult.error
                      || (currentResult.options?.length === 0 ? 'No encontramos proveedores con ese nombre.' : '')}
                </p>}
                {providerSaveError && <p role="alert" className="px-3 py-1 text-[10px] text-rose-700">{providerSaveError}</p>}
                {(scopedPicker ? currentResult?.options
                  : providers?.filter(p => providerMatchesSearch(p, providerSearch)).slice(0, 40).map(p => ({ id: p.id, name: providerDisplayName(p) })))?.map(p => (
                  <button
                    type="button"
                    key={p.id}
                    disabled={savingProvider}
                    onClick={() => void selectProvider(p)}
                    className="w-full text-left px-3 py-2 hover:bg-slate-50 text-[10px] border-t border-slate-50 first:border-0 transition-colors font-medium disabled:opacity-60"
                  >
                    {p.name}
                  </button>
                ))}
              </div>
              <button 
                onClick={() => setIsEditingProvider(false)}
                className="w-full mt-3 py-2 text-[9px] uppercase font-black text-slate-400 hover:text-black border-t border-slate-100"
              >
                Cerrar Panel
              </button>
           </div>
        )}
      </div>
    );
  }

  if (type === 'description' || type === 'price' || type === 'quantity') {
    const isDescription = type === 'description';
    const field = type === 'price' ? 'unitPrice' : type;
    const value = String(item[field] ?? '');
    const readOnly = Boolean(disabled || readOnlyReason);
    const discard = () => {
      setFieldDraft(undefined);
      setUnsaved(undefined);
      draftBase.current = undefined;
      setFieldError('');
    };
    const save = async (input: HTMLInputElement) => {
      if (readOnly || savingField || fieldError) return;
      const attempted = input.value;
      const restoreSaved = (message: string) => {
        discard();
        setUnsaved(attempted);
        setFieldError(message);
      };
      const next = isDescription ? input.value : input.valueAsNumber;
      if (input.value === value || String(next) === value) { discard(); return; }
      if (draftBase.current !== undefined && draftBase.current !== value) {
        restoreSaved('Este dato cambió. Valor actual: ' + (value || 'vacío') + '. Revisá tu edición.');
        return;
      }
      if (typeof next === 'number' && (!Number.isFinite(next) || next < 0)) {
        discard();
        setFieldError('Ingresá un número mayor o igual a cero.');
        return;
      }
      const updates = isDescription ? { description: next }
        : { [field]: next, total: Number(next) * Number(item[type === 'price' ? 'quantity' : 'unitPrice']) };
      setSavingField(true);
      try {
        await onUpdate(item.id, updates);
        discard();
      } catch (error) {
        restoreSaved(error instanceof Error ? error.message : 'No se pudo guardar el cambio.');
      } finally {
        setSavingField(false);
      }
    };
    return <div title={readOnlyReason}>
      <div className={cn(type === 'price' && 'flex items-center gap-1 font-mono')}>
        {type === 'price' && <span className="text-[11px] font-bold text-slate-300">$</span>}
        <input ref={fieldInput} type={isDescription ? 'text' : 'number'} value={readOnly ? value : fieldDraft ?? value}
          aria-label={isDescription ? 'Descripción del gasto' : type === 'price' ? 'Precio unitario' : 'Cantidad'}
          aria-invalid={Boolean(fieldError)} aria-busy={savingField} readOnly={readOnly || savingField}
          placeholder={isDescription ? 'Ej.: Alquiler de lentes, jornada de 12 hs' : undefined}
          onChange={event => { if (fieldDraft === undefined || fieldError) draftBase.current = value; setUnsaved(undefined); setFieldDraft(event.currentTarget.value); setFieldError(''); }}
          onBlur={event => void save(event.currentTarget)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape') { event.preventDefault(); discard(); }
            if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
          }}
          className={cn('w-full min-w-0 rounded border border-transparent bg-transparent px-1 py-1.5 text-xs outline-none transition-colors',
            isDescription ? 'text-slate-600' : 'font-bold text-slate-800', type === 'quantity' && 'text-center',
            readOnly ? 'cursor-default text-slate-500' : 'hover:border-slate-200 focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-100')}
        />
      </div>
      {savingField && <span role="status" className="text-xs text-slate-600">Guardando…</span>}
      {fieldError && !readOnly && <div role="alert" className="mt-1 text-xs text-red-700">
        {fieldError}
        {unsaved !== undefined && <button type="button" className="ml-1 font-semibold underline" onClick={() => {
          draftBase.current = value;
          setFieldDraft(unsaved);
          setUnsaved(undefined);
          setFieldError('');
          fieldInput.current?.focus();
        }}>Recuperar edición</button>}
      </div>}
    </div>;
  }

  if (type === 'paid') {
    return <ExpensePayment item={item} disabled={Boolean(disabledPayment || disabled)} onClick={() => onManagePayment?.(item)} />;
  }

  return null;
}
