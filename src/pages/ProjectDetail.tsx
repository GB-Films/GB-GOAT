import { PersonAvatar } from '../components/PersonAvatar';
import { watchProjectRefresh } from '../lib/projectRefresh';
import { handleProjectAttachmentLink, projectAttachmentHref } from '../lib/portalInvoiceLink';
import '../components/portalSigning.css';
import { canAccessGeneralCash } from '../lib/generalCashAccess';
import { readProjectCashRecipients, watchProjectCashMovements, type ProjectCashRecipients } from '../lib/projectCashQueries';
import { ProjectPermissions } from './project-detail/ProjectPermissions';
import React, { useState, useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom';
import { doc, getDoc, getDocFromServer, collection, query, limit, getDocs, getDocsFromServer, onSnapshot, addDoc, serverTimestamp, deleteDoc, updateDoc, setDoc, writeBatch, runTransaction, Timestamp, type Transaction } from 'firebase/firestore';
import { ref, uploadBytes } from 'firebase/storage';
import { db, storage, auth } from '../lib/firebase';
import { handleFirestoreError } from '../lib/firestoreUtils';
import { useAuth } from '../context/AuthContext';
import { 
  ChevronLeft, 
  Calendar,
  Info, 
  DollarSign, 
  Users, 
  Wallet,
  BarChart2,
  Trash2,
  Plus,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  GripVertical,
  Settings,
  Shield,
  UserPlus,
  Mail,
  Search,
  Upload,
  Download,
  LayoutGrid,
  MapPin,
  ExternalLink as LinkIcon,
  FileText,
  Paperclip,
  X,
  Truck,
  CheckCircle2,
  Clock3,
  Copy,
  Pencil
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd';
import { cn } from '../lib/utils';
import { AreaBudgetSummary } from './project-detail/AreaBudgetSummary';
import { expenseGroupCollapsed, matchesShootCost, searchedExpenseAreas } from '../lib/expenseSearchView';
import { CategoryBudgetDialog } from './project-detail/CategoryBudgetDialog';
import { categoryBudgetMap, directCategoryBudget, getCategoryBudget, getAssignedBudgetTotal, resolveCategoryBudget, renamedCategoryBudgets, categoryBudgetExportRows } from '../lib/categoryBudgets';
import { saveCategoryBudget, validateCategoryBudgetReplacement } from '../lib/categoryBudgetStore';
import { MobileExpenseAmount } from './project-detail/MobileExpenseAmount';
import { MobileExpenseDocuments } from './project-detail/MobileExpenseDocuments';
import { ShootingDateInput } from './project-detail/ShootingDateInput';

import { ProjectDialog } from './project-detail/ProjectDialog';
import { AreaOptions } from './project-detail/AreaOptions';
import { ControlTotalSync } from './project-detail/ControlTotalSync';
import { ProjectDataBoundary } from './project-detail/ProjectDataBoundary';
import { projectLoadStatus, type ProjectLoadState } from '../lib/projectLoadState';
import { CashBoxPicker } from './project-detail/CashBoxPicker';

import { CashMovementDialog } from './project-detail/CashMovementDialog';
import { CashReceiptButton } from './project-detail/CashReceiptButton';
import { cashLedgerPeople } from '../lib/cashLedgerPeople';
import { resolveCashBoxSelection } from '../lib/cashLedgerView';
import { ProjectCommercialSummary } from './project-detail/ProjectCommercialSummary';
import { ProjectSummaryMetrics } from './project-detail/ProjectSummaryMetrics';
import { ProjectKeyContacts } from './project-detail/ProjectKeyContacts';


import { ProjectDocumentUpload } from './project-detail/ProjectDocumentUpload';
import { documentCategory, type DocumentCategory } from '../lib/projectDocumentCatalog';

import { readAuthorizedProject, readProjectCommercial } from '../lib/projectCommercial';
import { splitProjectCommercial } from '../lib/projectCommercialFields';
import { DEFAULT_BUDGET_CATEGORIES, resolveBudgetCategories, categoryDeletionPlan } from '../lib/budgetCategories';
import { matchesSmartSearch } from '../lib/smartSearch';
import { validateMaxUploadSize } from '../lib/uploadLimits';
import { buildPaymentCalendarDays, formatDateKey, formatPeriodLabel, getOverdueLines, getTodayLines, getUnscheduledLines, sumDebt, type PaymentScheduleLine } from '../lib/paymentSchedule';
import { BudgetRowCell } from './project-detail/BudgetRowCell';
import { DRAGGING_EXPENSE_ROW_CLASS, ExpenseDragHandle } from './project-detail/ExpenseDragHandle';

import { ExpenseInvoiceCell, ExpenseReceiptsCell, InvoiceDropOverlay } from './project-detail/ExpenseFileCells';
import { ExpenseFilters, ExpensePayment, InvoiceNotice, matchesExpenseFilter, type ExpenseFilter } from './project-detail/ExpenseView';
import { SharedInvoiceRecordsProvider } from '../components/SharedExpenseInvoices';
import { providerFinanceRequest } from '../lib/providerFinance';
import { assignScopedExpenseProvider, editScopedAreaExpense, projectAttachmentLink, readProjectAccess, readScopedCash, readScopedProject, readScopedProviders, restrictedProviderBinding, type ScopedProviderOption } from '../lib/projectScopedData';
import type { AreaExpense, BudgetItem, CashMovement, Collaborator, Payment, PaymentCollection } from './project-detail/types';
import { formatIdentifier, inferLegacyIdentifiers, normalizeDigits, providerDisplayName } from '../lib/providerConstants';
import { normalizeEmail, normalizeSearchText } from '../lib/identity';
import {
  DEFAULT_AREA_LEAD_TABS,
  DEFAULT_PRODUCTION_LEAD_TABS,
  PROJECT_TAB_IDS,
  canEditExistingPayment,
  canEditProjectArea,
  canViewProjectSubcategory, hasFullProjectAreaAccess,
  canEditProjectSubcategory,
  canOrganizeProjectArea,
  canOrganizeProjectSubcategory,
  getDefaultCollaboratorPermissions,
  AI_INVOICE_REVIEW_AREA,
  normalizeAllowedTabs,
  normalizeProjectRole,
} from '../lib/projectAccess';
import { canStartLocalPost, appendCreatedExpense, newerShootRevision, shouldRefreshAfterShootSave } from '../lib/shootEntry';
import { IncomingShares, LocalShare, ShootDialog, type ShootDialogState } from './project-detail/SharedShoot';
import { withShootCosts } from '../lib/projectScopedData';
import { expenseCost, incomingCost, shootCosts, sharedBudgetSpent, useAssignedEstimate, calculateProjectResult, getPaymentTotal } from '../lib/projectFinance';
import { isInternalBudgetEstimate } from '../lib/internalBudgetEstimate';
import { resolveResultIncidences } from '../lib/resultIncidences';
import { filterProviderBalances } from '../lib/providerPaymentStatus';
import { getSubcategoryBudgetCapacity } from '../lib/subcategoryBudget';
import { moveAreaSubcategory, reorderDisplayedCategories } from '../lib/areaStructureOrder';
import { resolveAreaSelection, revealMovedExpenseArea } from '../lib/areaSelectionPreference';
import { useProjectWorkingView } from '../hooks/useProjectWorkingView';
import { getCompanyPaid, getItemReimbursementBalance, getRecordedReimbursedCents, isThirdPartyPayment } from '../lib/reimbursements';
import { expensePayableEntries } from '../lib/expensePayees';
import { getFileExtension, sanitizeFileName, validateSpreadsheetImport } from '../lib/files';
import { PROJECT_STATUSES } from '../lib/projects';
import { getExpenseInvoices, getInvoiceDocumentKey, type ExpenseInvoiceDocument } from '../lib/invoices';
import { buildPaymentCashBoxOptions, calculateCashBalances, calculateCashBoxSummaries, calculateGeneralCashSummary, canConfirmGeneralCashReturn, isPendingCashReceipt, GENERAL_CASH_ACCOUNT } from '../lib/cashBoxes';
import { cashMovementOptions } from '../lib/cashBoxDefaults';
import { expenseNeedsProviderRegistration } from '../lib/providerRegistration';
import { useProviderRegistrationEvidence } from '../hooks/useProviderRegistrationEvidence';
import { buildLinkedProviderInviteExpiration, DETACH_PROVIDER_INVITE_CONFIRMATION } from '../lib/providerInvites';
import { resolveCashMovementTarget } from '../lib/cashMovementTargets';
import { canChangePaymentCash, assertCanChangePaymentCash } from '../lib/paymentCashAccess';
import { assertCashPaymentLink, buildUnpaidAmountCorrectionAudit, canEditScopedExpenseDetails, findCurrentPayment, hasRecordedPayment, hasActiveExpensePayments, isUnpaidAmountCorrection, prepareExpenseEdit, sameExpenseVersion, samePaymentTarget } from '../lib/expenseEdits';
import { canDeleteUnpaidAreaExpense, deleteUnpaidExpenseWithConfirmation, unpaidExpenseDeletionErrorMessage } from '../lib/expenseDeletion';
import { collapseAroundDraggedRow, type StructureDragLayout } from '../lib/dragPointerAnchor';
import { runAreaStructureChange, areaStructureErrorMessage, areaGroupBudgetVersion, type AreaStructureChange, type AreaStructureAttempt } from '../lib/areaStructureChanges';
import { applyAreaLocations, optimisticAreaExpenseMove, reconcileAreaExpenseSnapshot, liveAreaProjectPatch, compareManualAreaExpenses, type AreaLocationChange, type AreaStructureView } from '../lib/areaStructureLive';
import { ExpenseGroupDropTarget } from './project-detail/ExpenseGroupDropTarget';
import { areaExpenseGroupDroppableId, areaExpenseAreaDroppableId, parseAreaExpenseDroppableId } from '../lib/areaExpenseDropTargets';

const showCatalogForTab = (tab: string) => ['areas', 'presupuesto', 'proveedores', 'saldos', 'documentos', 'cajas'].includes(tab);
const ProjectSigning = React.lazy(() => import('./project-detail/ProjectSigning').then(m => ({ default: m.ProjectSigning })));
const ProjectDocumentsView = React.lazy(() => import('./project-detail/ProjectDocumentsView').then(m => ({ default: m.ProjectDocumentsView })));
const ProjectAdministration = React.lazy(() => import('./project-detail/ProjectAdministration').then(m => ({ default: m.ProjectAdministration })));
const CashLedger = React.lazy(() => import('./project-detail/CashLedger').then(m => ({ default: m.CashLedger })));
const PaymentModal = React.lazy(() => import('./project-detail/PaymentModal').then(m => ({ default: m.PaymentModal })));
const ProjectProvidersView = React.lazy(() => import('./project-detail/ProjectProvidersView').then(m => ({ default: m.ProjectProvidersView })));
const StructureDraggable = Draggable as any;

const tabs = [
  { id: 'resumen', label: 'Resumen', icon: Info },
  { id: 'presupuesto', label: 'Presupuesto', icon: DollarSign },
  { id: 'areas', label: 'Áreas', icon: LayoutGrid },
  { id: 'cajas', label: 'Cajas', icon: Wallet },
  { id: 'saldos', label: 'Finanzas', icon: Wallet },
  { id: 'administracion', label: 'Administración', icon: FileText },
  { id: 'documentos', label: 'Documentos', icon: FileText },
  { id: 'resultado', label: 'Resultado', icon: BarChart2 },
  { id: 'proveedores', label: 'Proveedores', icon: Truck },
  { id: 'permisos', label: 'Permisos', icon: Settings },
];


const RESULT_INCIDENCES = [
  { id: 'imprevistos', label: 'Imprevistos' },
  { id: 'impuestos', label: 'Impuestos' },
  { id: 'financiacion', label: 'Financiacion' },
  { id: 'administracion', label: 'Indirectos' },
  { id: 'margen', label: 'Margen' },
];

const DEFAULT_AREA_EXPENSE_SUBCATEGORY = 'Sin subcategoria';
const DEFAULT_AREA_EXPENSE_SUBCATEGORY_LABEL = 'Subcategoria';

const isFileDrag = (event: React.DragEvent<HTMLElement>) => (
  Array.from(event.dataTransfer.types || []).includes('Files')
);

type AreaExpenseSortKey = 'manual' | 'updated' | 'provider' | 'paymentDate' | 'amountDesc' | 'amountAsc' | 'created';
type ProjectPaymentScheduleLine = PaymentScheduleLine & {
  collectionName: PaymentCollection;
  item: any;
  invoice?: any;
  providerCuit?: string;
};
type AreaSubcategoryBudgetDraft = {
  mode: 'create' | 'edit';
  area: string;
  originalSubcategory?: string;
  name: string;
  assignBudget: boolean;
  budget: string;
  notes: string;
  originalBudgetVersion: string;
};

const AREA_EXPENSE_SORT_OPTIONS: Array<{ id: AreaExpenseSortKey; label: string }> = [
  { id: 'manual', label: 'Orden manual' },
  { id: 'updated', label: 'Ultimos cambios' },
  { id: 'provider', label: 'Proveedor A-Z' },
  { id: 'paymentDate', label: 'Fecha de pago' },
  { id: 'amountDesc', label: 'Monto mayor' },
  { id: 'amountAsc', label: 'Monto menor' },
  { id: 'created', label: 'Carga reciente' },
];

const BUDGET_AREAS = DEFAULT_BUDGET_CATEGORIES;

const statusColors: Record<string, string> = {
  'Presupuesto': 'bg-slate-100 text-slate-700 border-slate-200',
  'Pre Producción': 'bg-blue-100 text-blue-700 border-blue-200',
  'Rodaje': 'bg-rose-100 text-rose-700 border-rose-200',
  'Post': 'bg-purple-100 text-purple-700 border-purple-200',
  'Aprobado': 'bg-emerald-100 text-emerald-700 border-emerald-200',
};

const roleLabels: Record<Collaborator['role'], string> = {
  admin: 'Admin de proyecto',
  jefe_produccion: 'Jefe de Producción',
  jefe_area: 'Jefe de Área',
};

const PROJECT_ADMIN_ROLE_OPTIONS: Collaborator['role'][] = ['admin', 'jefe_produccion', 'jefe_area'];
const PRODUCTION_LEAD_ROLE_OPTIONS: Collaborator['role'][] = ['jefe_produccion', 'jefe_area'];
const safeArray = (value: any): string[] => Array.isArray(value) ? value : [];

const formatDate = (dateString: string | any) => {
  if (!dateString) return 'Sin fecha';
  const date = parseProjectDate(dateString);
  if (!date) return 'Fecha invalida';
  return date.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });
};

const formatShootingDate = (dateValue: any) => {
  if (!dateValue) return 'Sin fecha definida';
  
  let date: Date;
  if (typeof dateValue === 'string') {
    // Handle YYYY-MM-DD
    date = new Date(dateValue + 'T12:00:00');
  } else if (dateValue.seconds) {
    date = new Date(dateValue.seconds * 1000);
  } else {
    date = new Date(dateValue);
  }

  if (isNaN(date.getTime())) return 'Fecha inválida';

  const formatted = date.toLocaleDateString('es-AR', { 
    weekday: 'long', 
    day: '2-digit', 
    month: '2-digit', 
    year: 'numeric' 
  });
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
};

const parseProjectDate = (dateValue: any): Date | null => {
  if (!dateValue) return null;
  if (typeof dateValue === 'string') {
    const value = dateValue.trim();
    const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? new Date(`${value}T12:00:00`)
      : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (dateValue.seconds) {
    const date = new Date(dateValue.seconds * 1000);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const date = new Date(dateValue);
  return Number.isNaN(date.getTime()) ? null : date;
};

const toProjectDateInputValue = (dateValue: any) => {
  const date = parseProjectDate(dateValue);
  if (!date) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getDateTimestamp = (dateValue: any) => {
  const date = parseProjectDate(dateValue);
  return date ? date.getTime() : 0;
};

const normalizeAreaExpenseSubcategory = (value: any) => {
  const normalized = String(value || '').trim();
  return normalized || DEFAULT_AREA_EXPENSE_SUBCATEGORY;
};

const hasAreaExpenseSubcategory = (value: any) => normalizeAreaExpenseSubcategory(value) !== DEFAULT_AREA_EXPENSE_SUBCATEGORY;
const cleanAreaExpenseSubcategory = (value: any) => {
  const normalized = normalizeAreaExpenseSubcategory(value);
  return normalized === DEFAULT_AREA_EXPENSE_SUBCATEGORY ? '' : normalized;
};
const areaSubcategoryKey = (area: any, subcategory: any) => `${String(area || '').trim()}||${cleanAreaExpenseSubcategory(subcategory)}`;
const areaFromSubcategoryKey = (key: string) => key.split('||')[0] || '';
const subcategoryBudgetFingerprint = (entries: Record<string, any>) => JSON.stringify(
  Object.entries(entries).sort(([left], [right]) => left.localeCompare(right)).map(([key, value]) => [
    key,
    typeof value === 'number' ? value : {
      area: value?.area || '',
      subcategory: value?.subcategory || '',
      budget: Number(value?.budget) || 0,
      budgetAssigned: value?.budgetAssigned,
      notes: value?.notes || '',
    },
  ]),
);

// Identificadores de arrastre de gastos por área. Se usan con @hello-pangea/dnd,
// la misma librería que ordena las partidas de Presu Ppal.
const sortAreaExpenses = (expenses: AreaExpense[], sortKey: AreaExpenseSortKey) => {
  return [...expenses].sort((a, b) => {
    if (sortKey === 'manual') {
      return compareManualAreaExpenses(a, b);
    }
    if (sortKey === 'provider') {
      const providerDiff = String(a.providerName || '').localeCompare(String(b.providerName || ''), 'es', { sensitivity: 'base' });
      if (providerDiff !== 0) return providerDiff;
      return String(a.description || '').localeCompare(String(b.description || ''), 'es', { sensitivity: 'base' });
    }

    if (sortKey === 'paymentDate') {
      const aDate = getDateTimestamp(a.paymentDate) || Number.MAX_SAFE_INTEGER;
      const bDate = getDateTimestamp(b.paymentDate) || Number.MAX_SAFE_INTEGER;
      if (aDate !== bDate) return aDate - bDate;
      return String(a.providerName || '').localeCompare(String(b.providerName || ''), 'es', { sensitivity: 'base' });
    }

    if (sortKey === 'amountDesc') return (Number(b.total) || 0) - (Number(a.total) || 0);
    if (sortKey === 'amountAsc') return (Number(a.total) || 0) - (Number(b.total) || 0);

    if (sortKey === 'created') {
      return getDateTimestamp(b.createdAt) - getDateTimestamp(a.createdAt);
    }

    return getDateTimestamp(b.updatedAt || b.createdAt) - getDateTimestamp(a.updatedAt || a.createdAt);
  });
};

const toDateInputValue = (dateValue: any) => {
  if (!dateValue) return '';
  if (typeof dateValue === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateValue)) return dateValue;
  const date = parseProjectDate(dateValue);
  if (!date) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getShootingStartDate = (project: any) => (
  project?.shootingStartDate || project?.shootingDate || ''
);

const getShootingEndDate = (project: any) => (
  project?.shootingEndDate || project?.shootingStartDate || project?.shootingDate || ''
);

const formatShootingRange = (project: any) => {
  const start = getShootingStartDate(project);
  const end = getShootingEndDate(project);
  if (!start && !end) return 'Sin fecha de rodaje';
  if (!start || start === end) return `Rodaje: ${formatDate(end || start)}`;
  return `Rodaje: ${formatDate(start)} a ${formatDate(end)}`;
};

const buildGoogleMapsLink = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${trimmed}, Buenos Aires, Argentina`)}`;
};

const buildGoogleMapsEmbedLink = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed || /^https?:\/\//i.test(trimmed)) return '';
  return `https://maps.google.com/maps?q=${encodeURIComponent(`${trimmed}, Buenos Aires, Argentina`)}&output=embed`;
};

const getPaymentLeadTimeLabel = (paymentDate: any, shootingDate: any) => {
  if (!paymentDate) return 'Sin fecha';
  const payment = parseProjectDate(paymentDate);
  const shooting = parseProjectDate(shootingDate);
  if (!payment) return 'Fecha inválida';
  if (!shooting) return 'Sin rodaje';
  const dayMs = 24 * 60 * 60 * 1000;
  const diffDays = Math.round((payment.getTime() - shooting.getTime()) / dayMs);
  if (diffDays === 0) return 'Mismo día';
  const absDays = Math.abs(diffDays);
  const suffix = absDays === 1 ? 'día' : 'días';
  return diffDays > 0 ? `${absDays} ${suffix} después` : `${absDays} ${suffix} antes`;
};

const buildInvoiceFileName = (expense: any) => {
  const extension = sanitizeFileName(String(expense.__invoiceFileExtension || 'pdf')).toLowerCase() || 'pdf';
  const baseName = sanitizeFileName(
    expense.providerName || expense.description || expense.area || 'factura'
  )
    .replace(/\.[^.]+$/, '')
    .slice(0, 70) || 'factura';
  const shortId = String(expense.id || 'gasto').slice(0, 8);
  const documentId = sanitizeFileName(String(expense.__invoiceDocumentId || Date.now())).slice(0, 12);
  return `factura-${baseName}-${shortId}-${documentId}.${extension}`;
};

const INVOICE_FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];
const INVOICE_FILE_LABEL = 'PDF, JPG o PNG';

const getInvoiceFileExtension = (file: File) => {
  const extension = getFileExtension(file.name);
  if (extension === 'jpg' || extension === 'jpeg' || extension === 'png' || extension === 'pdf') return extension;
  if (file.type === 'image/jpeg') return 'jpg';
  if (file.type === 'image/png') return 'png';
  return 'pdf';
};

const getInvoiceContentType = (file: File) => {
  if (INVOICE_FILE_TYPES.includes(file.type)) return file.type;
  const extension = getInvoiceFileExtension(file);
  if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg';
  if (extension === 'png') return 'image/png';
  return 'application/pdf';
};

const buildOtherReceiptFileName = (expense: any, file: File, receiptId: string) => {
  const baseName = sanitizeFileName(
    file.name.replace(/\.[^.]+$/, '') || expense.providerName || expense.description || 'comprobante'
  )
    .replace(/\.[^.]+$/, '')
    .slice(0, 70) || 'comprobante';
  const extension = file.name.includes('.') ? file.name.split('.').pop() : 'pdf';
  return `comprobante-${receiptId}-${baseName}.${extension}`;
};

const generateInvoiceUploadToken = () => {
  const bytes = new Uint8Array(20);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
};

const getPublicProviderInviteLink = (token: string) => {
  const baseUrl = ((import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env?.BASE_URL || '/');
  return `${window.location.origin}${baseUrl}#/alta-proveedor/${token}`;
};

const getPublicInvoiceUploadLink = (token: string) => {
  const baseUrl = ((import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env?.BASE_URL || '/');
  return `${window.location.origin}${baseUrl}#/carga-factura/${token}`;
};

const validateProjectDocumentFile = (file?: File | null) => {
  if (!file) return 'Selecciona un archivo para subir.';
  const allowedTypes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
  if (!allowedTypes.includes(file.type)) {
    return 'El documento debe ser PDF, JPG, PNG o WEBP.';
  }
  return validateMaxUploadSize(file, 'documento');
};

const validateInvoiceFile = (file?: File | null) => {
  if (!file) return `Selecciona una factura en ${INVOICE_FILE_LABEL}.`;
  const isAllowedByType = INVOICE_FILE_TYPES.includes(file.type);
  const isAllowedByName = /\.(pdf|jpe?g|png)$/i.test(file.name);
  if (!isAllowedByType && !isAllowedByName) {
    return `La factura debe ser ${INVOICE_FILE_LABEL}.`;
  }
  return validateMaxUploadSize(file, 'factura');
};

const normalizeText = normalizeSearchText;

const isProductionArea = (area: unknown) => normalizeText(area).includes('producci');
const isExecutiveArea = (area: unknown) => normalizeText(area).includes('ejecutiv');
const isPostProductionArea = (area: unknown) => {
  const normalized = normalizeText(area);
  return normalized.includes('post') && normalized.includes('producci');
};

const formatExportDate = (dateValue: any) => {
  if (!dateValue) return '';
  const date = parseProjectDate(dateValue);
  if (!date) return String(dateValue);
  return date.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });
};

const downloadCsv = async (rows: Record<string, any>[], fileName: string) => {
  try {
    const { default: Papa } = await import('papaparse');
    const csv = Papa.unparse(rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
  } catch (error) {
    console.error('Error exporting CSV:', error);
    alert('No se pudo exportar el archivo. Revisá la conexión e intentá de nuevo.');
  }
};

const downloadXlsx = async (rows: Record<string, any>[], sheetName: string, fileName: string, extraSheets: Array<{ name: string; rows: Record<string, any>[] }> = []) => {
  try {
    const XLSX = await import('xlsx');
    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
    extraSheets.forEach(sheet => XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(sheet.rows), sheet.name));
    XLSX.writeFile(workbook, fileName);
  } catch (error) {
    console.error('Error exporting Excel:', error);
    alert('No se pudo exportar el archivo. Revisá la conexión e intentá de nuevo.');
  }
};

function PaymentDatePicker({
  value,
  disabled,
  shootingDate,
  onChange,
}: {
  value?: any;
  disabled?: boolean;
  shootingDate?: any;
  onChange: (value: string) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const [anchorDate, setAnchorDate] = useState(() => parseProjectDate(value) || parseProjectDate(shootingDate) || new Date());
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const selectedKey = toDateInputValue(value);
  const todayKey = formatDateKey(new Date());
  const shootingKey = toDateInputValue(shootingDate);
  const monthStart = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1);
  const firstDayOffset = (monthStart.getDay() + 6) % 7;
  const gridStart = new Date(monthStart);
  gridStart.setDate(monthStart.getDate() - firstDayOffset);
  const days = Array.from({ length: 42 }, (_, index) => {
    const date = new Date(gridStart);
    date.setDate(gridStart.getDate() + index);
    return date;
  });

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (
        popoverRef.current
        && !popoverRef.current.contains(event.target as Node)
        && buttonRef.current
        && !buttonRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !buttonRef.current) return;
    const rect = buttonRef.current.getBoundingClientRect();
    const popoverWidth = 292;
    setPosition({
      top: rect.bottom + 8,
      left: Math.min(Math.max(12, rect.left), window.innerWidth - popoverWidth - 12),
    });
  }, [isOpen]);

  const moveMonth = (offset: number) => {
    setAnchorDate((current) => new Date(current.getFullYear(), current.getMonth() + offset, 1));
  };

  return (
    <div className="space-y-1">
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          setAnchorDate(parseProjectDate(value) || parseProjectDate(shootingDate) || new Date());
          setIsOpen((current) => !current);
        }}
        className={cn(
          "w-full px-2 py-1.5 border rounded text-[10px] font-bold text-center transition-all",
          disabled ? "cursor-not-allowed text-slate-400 bg-slate-100 border-slate-100" : "cursor-pointer text-slate-700 bg-slate-50 border-slate-100 hover:border-black",
          selectedKey && "text-slate-800"
        )}
      >
        {selectedKey ? formatDate(selectedKey) : <><span className="sm:hidden">Fecha Pago</span><span className="hidden sm:inline">Definir fecha</span></>}
      </button>

      {isOpen && !disabled && (
        <div
          ref={popoverRef}
          style={{ top: position.top, left: position.left }}
          className="fixed z-[500] w-[292px] rounded-xl border border-slate-200 bg-white p-3 shadow-2xl"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <button type="button" onClick={() => moveMonth(-1)} className="px-2 py-1 rounded border border-slate-100 text-[10px] font-black text-slate-500 hover:border-black">Ant.</button>
            <div className="text-[11px] font-black uppercase tracking-widest text-slate-800">
              {anchorDate.toLocaleDateString('es-AR', { month: 'long', year: 'numeric' })}
            </div>
            <button type="button" onClick={() => moveMonth(1)} className="px-2 py-1 rounded border border-slate-100 text-[10px] font-black text-slate-500 hover:border-black">Sig.</button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center">
            {['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((day, index) => (
              <div key={`${day}-${index}`} className="py-1 text-[9px] font-black uppercase tracking-widest text-slate-300">{day}</div>
            ))}
            {days.map((date) => {
              const key = formatDateKey(date);
              const isCurrentMonth = date.getMonth() === anchorDate.getMonth();
              const isSelected = key === selectedKey;
              const isToday = key === todayKey;
              const isShooting = key === shootingKey;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    onChange(key);
                    setIsOpen(false);
                  }}
                  className={cn(
                    "relative h-8 rounded border text-[10px] font-black transition-all",
                    isCurrentMonth ? "bg-white text-slate-700 border-slate-100 hover:border-black" : "bg-slate-50 text-slate-300 border-slate-50",
                    isSelected && "bg-slate-900 text-white border-slate-900",
                    isToday && !isSelected && "border-blue-300 text-blue-700 bg-blue-50",
                    isShooting && !isSelected && "border-emerald-300 text-emerald-700 bg-emerald-50"
                  )}
                  title={[isToday ? 'Hoy' : '', isShooting ? 'Rodaje' : ''].filter(Boolean).join(' / ') || undefined}
                >
                  {date.getDate()}
                  {(isToday || isShooting) && (
                    <span className={cn(
                      "absolute bottom-0.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full",
                      isSelected ? "bg-white" : isToday ? "bg-blue-500" : "bg-emerald-500"
                    )} />
                  )}
                </button>
              );
            })}
          </div>
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
            <div className="flex flex-wrap gap-2 text-[9px] font-bold uppercase tracking-widest text-slate-400">
              <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-blue-500" />Hoy</span>
              {shootingKey && <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-500" />Rodaje</span>}
            </div>
            {selectedKey && (
              <button type="button" onClick={() => { onChange(''); setIsOpen(false); }} className="text-[9px] font-black uppercase tracking-widest text-slate-400 hover:text-red-500">
                Limpiar
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ShootingDateButton({
  label,
  value,
  min,
  title,
  onChange,
}: {
  label: string;
  value?: any;
  min?: string;
  title: string;
  onChange: (value: string) => void;
}) {
  const valueKey = toDateInputValue(value);
  return <ShootingDateInput label={title || label} value={valueKey} min={min} onChange={onChange} />;
}

const providerExportRow = (provider: any, extra: Record<string, any> = {}) => {
  const inferred = inferLegacyIdentifiers(provider);
  const category = provider.category === 'Otra'
    ? `Otra: ${provider.categoryOther || ''}`.trim()
    : provider.category || '';

  return {
    ...extra,
    Tipo: provider.type === 'empresa' ? 'Empresa' : 'Persona',
    'Nombre / Razon Social': providerDisplayName(provider),
    Nombre: provider.name || '',
    Apellido: provider.lastName || '',
    DNI: formatIdentifier(provider.dni || inferred.dniNormalized) || '',
    CUIT: formatIdentifier(provider.cuit || inferred.cuitNormalized) || '',
    Domicilio: provider.address || '',
    'Fecha Nacimiento': provider.birthDate ? formatDate(provider.birthDate) : '',
    Email: provider.email || provider.adminEmail || '',
    Telefono: provider.phone || '',
    Categoria: category,
    'Restriccion Alimentaria': provider.dietaryRestriction || '',
    Origen: provider.source === 'provider_invite' ? 'Alta por link' : 'Carga interna',
  };
};

const PROJECT_KEY_PEOPLE = [
  { id: 'director', label: 'Director' },
  { id: 'lineProducer', label: 'Line Producer' },
  { id: 'producer', label: 'Productor' },
];

export default function ProjectDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const [shootDialog, setShootDialog] = useState<ShootDialogState | null>(null);
  const [project, setProject] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [reloadAttempt, setReloadAttempt] = useState(0);
  const loadScope = JSON.stringify([id, user?.uid, user?.email, profile?.role, reloadAttempt]);
  const [loadedProjectScope, setLoadedProjectScope] = useState('');
  const [projectLoadError, setProjectLoadError] = useState('');
  const [documentLoad, setDocumentLoad] = useState<ProjectLoadState>({ scope: '', ready: false, error: '' });
  const [auxiliaryLoad, setAuxiliaryLoad] = useState<ProjectLoadState>({ scope: '', ready: false, error: '' });
  const [financialLoad, setFinancialLoad] = useState<ProjectLoadState>({ scope: '', ready: false, error: '' });
  const retryProjectLoad = () => setReloadAttempt(attempt => attempt + 1);
  const [showMobileProjectDetails, setShowMobileProjectDetails] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const [userPermissions, setUserPermissions] = useState<Collaborator | null>(null);
  const [isProjectAdmin, setIsProjectAdmin] = useState(false);
  const [storedTab, setActiveTab] = useProjectWorkingView(user?.uid, id, 'activeTab', () => {
    const requestedTab = searchParams.get('tab') || '';
    return tabs.some((tab) => tab.id === requestedTab) ? requestedTab : 'resumen';
  });
  const acceptsTab = (tab: { id: string }) => tab.id === 'administracion' ? profile?.role === 'admin'
    : isProjectAdmin || tab.id !== 'resultado' && safeArray(userPermissions?.allowedTabs).includes(tab.id);
  const visibleTabs = tabs.filter(acceptsTab);
  const activeTab = visibleTabs.find(tab => tab.id === storedTab)?.id || visibleTabs[0]?.id || '';
  const requestedTab = searchParams.get('tab') || '';
  useEffect(() => {
    if (tabs.some(tab => tab.id === requestedTab)) setActiveTab(requestedTab);
  }, [id, user?.uid, requestedTab, setActiveTab]);
  const projectNav = useRef<HTMLElement>(null);
  React.useLayoutEffect(() => {
    const bar = projectNav.current;
    const selected = bar?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!bar || !selected) return;
    const left = selected.offsetLeft - bar.scrollLeft;
    if (left < 0 || left + selected.offsetWidth > bar.clientWidth) {
      bar.scrollLeft = selected.offsetLeft - (bar.clientWidth - selected.offsetWidth) / 2;
    }
  }, [activeTab, loading, loadedProjectScope, projectLoadError, Boolean(project), visibleTabs.length]);
  const [selectedAreaTabs, setSelectedAreaTabs] = useProjectWorkingView<string[] | null>(user?.uid, id, 'areas.selection', null);
  
  // Data for specific tabs
  const [budgetItems, setBudgetItems] = useState<BudgetItem[]>([]);
  const [areaExpenses, setAreaExpenses] = useState<AreaExpense[]>([]);
  const [catalogLoaded, setCatalogLoaded] = useState('');
  const [catalogRequested, setCatalogRequested] = useState('');
  const needsDocuments = activeTab === 'documentos';
  const needsCatalog = catalogRequested === loadScope || showCatalogForTab(activeTab);
  useEffect(() => { if (showCatalogForTab(activeTab)) setCatalogRequested(loadScope); }, [activeTab, loadScope]);
  const [manualProjectDocuments, setManualProjectDocuments] = useState<any[]>([]);
  const [providers, setProviders] = useState<any[]>([]);
  const registrationEvidence = useProviderRegistrationEvidence(providers, loadScope, user?.uid);
  const [clients, setClients] = useState<any[]>([]);
  const [categories, setCategories] = useState<string[]>(BUDGET_AREAS);
  const [categoryBudgetDraft, setCategoryBudgetDraft] = useState<{ create: boolean; area: string; amount: number | null } | null>(null);
  const [invoiceMove, setInvoiceMove] = useState<{ scope: string; itemId: string; area: string; subcategory: string } | null>(null);
  const [activeAreas, setActiveAreas] = useState<string[]>([]);
  const [collapsedBudgetCategories, setCollapsedBudgetCategories] = useProjectWorkingView<Record<string, boolean>>(user?.uid, id, 'budget.collapsed', {});
  const [collapsedAreas, setCollapsedAreas] = useProjectWorkingView<Record<string, boolean>>(user?.uid, id, 'areas.collapsed', {});
  const collapsedCategories = activeTab === 'areas' ? collapsedAreas : collapsedBudgetCategories;
  const setCollapsedCategories = activeTab === 'areas' ? setCollapsedAreas : setCollapsedBudgetCategories;
  const [collapsedAreaSubcategories, setCollapsedAreaSubcategories] = useProjectWorkingView<Record<string, boolean>>(user?.uid, id, 'areas.subcategories.collapsed', {});
  const [structureDragKind, setStructureDragKind] = useState<'area-category' | 'area-subcategory' | null>(null);
  const [structureDragLayout, setStructureDragLayout] = useState<StructureDragLayout | null>(null);
  const [isSavingAreaStructure, setIsSavingAreaStructure] = useState(false);
  const areaStructureAttempts = useRef(new Map<string, AreaStructureAttempt>());
  const areaDeletionPending = useRef(false);
  const areaDeletionScope = useRef(loadScope);
  areaDeletionScope.current = loadScope;
  const structureScope = useRef(loadScope);
  const structureRevision = useRef(0);
  if (structureScope.current !== loadScope) { structureScope.current = loadScope; structureRevision.current = 0; areaStructureAttempts.current = new Map(); }
  const [pendingAreaMove, setPendingAreaMove] = useState<{ scope: string; changes: AreaLocationChange[] } | null>(null);
  const displayedAreaExpenses = React.useMemo(() => pendingAreaMove?.scope === loadScope ? applyAreaLocations(areaExpenses, pendingAreaMove.changes) : areaExpenses, [areaExpenses, pendingAreaMove, loadScope]);
  useEffect(() => { setPendingAreaMove(null); setIsSavingAreaStructure(false); }, [loadScope]);
  const [isCompactAreas, setIsCompactAreas] = useState(() => (
    typeof window !== 'undefined' && Boolean(window.matchMedia?.('(max-width: 767px)').matches)
  ));
  const [areaExpenseSort, setAreaExpenseSort] = useProjectWorkingView<AreaExpenseSortKey>(user?.uid, id, 'areas.sort', 'manual');
  const [areaExpenseSearch, setAreaExpenseSearch] = useProjectWorkingView(user?.uid, id, 'areas.search', '');
  const [budgetSearch, setBudgetSearch] = useProjectWorkingView(user?.uid, id, 'budget.search', '');
  const [areaFilter, setAreaFilter] = useProjectWorkingView<ExpenseFilter>(user?.uid, id, 'areas.filter', 'all');
  const [savedBudgetFilter, setBudgetFilter] = useProjectWorkingView<ExpenseFilter>(user?.uid, id, 'budget.filter', 'all');
  const budgetFilter = !isProjectAdmin && (savedBudgetFilter === 'paid' || savedBudgetFilter === 'pending')
    ? 'all' : savedBudgetFilter;
  const [collaborators, setCollaborators] = useState<Collaborator[]>([]);
  const [cashMovements, setCashMovements] = useState<CashMovement[]>([]);
  const [cashRecipientEmail, setCashRecipientEmail] = useState('');
  const [cashTransferTargetEmail, setCashTransferTargetEmail] = useState('');
  const [isCreatingCashDelivery, setIsCreatingCashDelivery] = useState(false);
  const [cashMovementDialog, setCashMovementDialog] = useState<'entrega' | 'transferencia' | 'devolucion' | null>(null);
  const [cashRecipients, setCashRecipients] = useState<{ scope: string; entries?: ProjectCashRecipients; error?: string }>();
  const [confirmingCashDeliveryId, setConfirmingCashDeliveryId] = useState('');
  const [confirmingCashReturnId, setConfirmingCashReturnId] = useState('');
  const [cancellingCashReturnId, setCancellingCashReturnId] = useState('');
  const [deletingCashDeliveryId, setDeletingCashDeliveryId] = useState('');
  const [availableUsers, setAvailableUsers] = useState<any[]>([]);
  const [newCollaboratorSearch, setNewCollaboratorSearch] = useState('');
  const [selectedUserToAdd, setSelectedUserToAdd] = useState<any | null>(null);
  const [showAddCollaborator, setShowAddCollaborator] = useState(false);
  const [addingCollaborator, setAddingCollaborator] = useState(false);
  const [selectedCashBox, setSelectedCashBox] = useState('');
  const [newCollaboratorRole, setNewCollaboratorRole] = useState<Collaborator['role']>('jefe_produccion');
  const [newCollaboratorCategories, setNewCollaboratorCategories] = useState<string[]>([]);
  const [isOwner, setIsOwner] = useState(false);
  const [showEditProjectModal, setShowEditProjectModal] = useState(false);
  const [showCopyBudgetModal, setShowCopyBudgetModal] = useState(false);
  const [sourceProjectsLoading, setSourceProjectsLoading] = useState(false);
  const [sourceProjectsError, setSourceProjectsError] = useState('');
  const [copyBudgetSearch, setCopyBudgetSearch] = useState('');
  const [sourceProjects, setSourceProjects] = useState<any[]>([]);
  const [selectedSourceProjectId, setSelectedSourceProjectId] = useState('');
  const [isCopyingBudget, setIsCopyingBudget] = useState(false);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [selectedItemForPayment, setSelectedItemForPayment] = useState<any>(null);
  const [paymentType, setPaymentType] = useState<PaymentCollection>('areaExpenses');
  const [isDeletingPayment, setIsDeletingPayment] = useState<number | null>(null);
  const [uploadingInvoices, setUploadingInvoices] = useState<Record<string, boolean>>({});
  const [generatingInvoiceLinks, setGeneratingInvoiceLinks] = useState<Record<string, boolean>>({});
  const [generatingProviderInviteLinks, setGeneratingProviderInviteLinks] = useState<Record<string, boolean>>({});
  const [dragOverExpenseId, setDragOverExpenseId] = useState<string | null>(null);
  const [isDeletingProject, setIsDeletingProject] = useState(false);
  const [deletingAreaName, setDeletingAreaName] = useState<string | null>(null);
  const [showExportModal, setShowExportModal] = useState(false);
  const [locationDraft, setLocationDraft] = useState('');
  const [isSavingLocation, setIsSavingLocation] = useState(false);
  const [showKeyPeopleData, setShowKeyPeopleData] = useState(false);
  const [financeStatusFilter, setFinanceStatusFilter] = useState<'all' | 'pendiente' | 'parcial' | 'pagado'>('all');
  const [financeSearch, setFinanceSearch] = useState('');
  const [paymentScheduleAnchor, setPaymentScheduleAnchor] = useState(() => formatDateKey(new Date()));
  const [selectedPaymentBucketKey, setSelectedPaymentBucketKey] = useState<string | null>(null);
  const [expandedPaymentLineId, setExpandedPaymentLineId] = useState<string | null>(null);
  const [copiedPaymentLineId, setCopiedPaymentLineId] = useState<string | null>(null);
  const [documentCategoryFilter, setDocumentCategoryFilter] = useState<DocumentCategory>('contratos');
  const [documentSearch, setDocumentSearch] = useState('');
  const [showDocumentUploadModal, setShowDocumentUploadModal] = useState(false);
  const [isUploadingProjectDocument, setIsUploadingProjectDocument] = useState(false);
  const [subcategoryBudgetDraft, setSubcategoryBudgetDraft] = useState<AreaSubcategoryBudgetDraft | null>(null);
  const [isSavingSubcategoryBudget, setIsSavingSubcategoryBudget] = useState(false);
  const [expenseConfirmation, setExpenseConfirmation] = useState<{ message: string; tone: 'success' | 'warning' } | null>(null);
  const expenseConfirmationTimeoutRef = useRef<number | null>(null);
  const areaSelectorRef = useRef<HTMLDivElement>(null);
  const isGlobalAdmin = profile?.role === 'admin';
  const canReadFullProviderCatalog = isGlobalAdmin || profile?.role === 'ayudante_admin';
  const [isCreatingOwnCashMovement, setIsCreatingOwnCashMovement] = useState(false);
  const cashMovementAttempt = useRef<{ key: string; requestId: string } | null>(null);
  const cashUiScope = useRef(loadScope);
  cashUiScope.current = loadScope;
  const canViewGeneralCash = canAccessGeneralCash(user?.email);
  const canDeliverGeneralCash = canViewGeneralCash && isProjectAdmin && !safeArray(project?.generalCashDeliveryBlockedEmails).includes(normalizeEmail(user?.email));

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const query = window.matchMedia('(max-width: 767px)');
    const updateLayout = () => setIsCompactAreas(query.matches);
    updateLayout();
    query.addEventListener('change', updateLayout);
    return () => query.removeEventListener('change', updateLayout);
  }, []);
  
  useEffect(() => {
    let cancelled = false;
    const fetchProject = async () => {
      if (!id || !user) return;
      setLoading(true);
      setProject(null);
      setProjectLoadError('');
      setIsOwner(false);
      setIsProjectAdmin(false);
      setUserPermissions(null);
      setProviders([]); setCollaborators([]); setManualProjectDocuments([]);
      setDocumentLoad({ scope: loadScope, ready: false, error: '' });
      setPaymentModalOpen(false); setSelectedItemForPayment(null); setShowExportModal(false);
      setFinancialLoad({ scope: loadScope, ready: false, error: '' });
      setAuxiliaryLoad({ scope: loadScope, ready: false, error: '' });
      try {
        if (profile?.role !== 'admin' && !(await readProjectAccess(id)).admin) return;
        const docRef = doc(db, 'projects', id);
        const userEmailKey = normalizeEmail(user.email);
        const readPermissions = async () => {
          let snapshot = await getDoc(doc(db, 'projects', id, 'collaborators', userEmailKey));
          if (!snapshot.exists() && user.email && user.email !== userEmailKey) {
            snapshot = await getDoc(doc(db, 'projects', id, 'collaborators', user.email));
          }
          return snapshot;
        };
        const [docSnap, colSnapshot] = await Promise.all([getDoc(docRef), readPermissions()]);
        if (cancelled) return;
        if (docSnap.exists()) {
          const data = docSnap.data();
          setLocationDraft(data.location || '');
          
          const owner = data.createdBy === user.uid;
          const isGlobalAdmin = profile?.role === 'admin';
          setIsOwner(owner);

          // Fetch permissions. Los colaboradores se guardan por email normalizado.
          
          if (colSnapshot.exists()) {
            const rawPerms = colSnapshot.data() as Collaborator;
            const role = normalizeProjectRole(rawPerms.role);
            const perms: Collaborator = {
              ...rawPerms,
              email: normalizeEmail(rawPerms.email || colSnapshot.id),
              role,
              allowedTabs: normalizeAllowedTabs(rawPerms.allowedTabs, role),
              allowedCategories: safeArray(rawPerms.allowedCategories),
              allowedSubcategories: safeArray(rawPerms.allowedSubcategories),
              excludedSubcategories: safeArray(rawPerms.excludedSubcategories),
              canEditBudgetAreas: rawPerms.canEditBudgetAreas === true,
              canViewBudgetTotals: rawPerms.canViewBudgetTotals ?? role === 'admin',
            };
            setUserPermissions(perms);
            setIsProjectAdmin(owner || perms.role === 'admin' || isGlobalAdmin);
          } else {
            setUserPermissions(null);
            setIsProjectAdmin(owner || isGlobalAdmin);
          }

          const canReadCommercial = owner || isGlobalAdmin || colSnapshot.data()?.role === 'admin';
          const hydrated = await readProjectCommercial(db, { id: docSnap.id, ...data }, canReadCommercial);
          if (cancelled) return;
          const projectWithCosts = await withShootCosts(hydrated);
          if (cancelled) return;
          setProject(projectWithCosts);

          if (data.activeAreas) {
            setActiveAreas(data.activeAreas);
          } else {
            setActiveAreas([]);
          }

          // Loading is read-only. Resolve legacy defaults identically to edits;
          // never recreate categories that were intentionally deleted.
          setCategories(resolveBudgetCategories(data));

        }

      } catch (error: any) {
        if (!cancelled) setProjectLoadError('No se pudo cargar el proyecto. Revisá la conexión y volvé a intentar.');
        if (error.message?.includes('insufficient permissions')) {
            handleFirestoreError(error, 'get', `projects/${id}`);
        }
        console.error("Error fetching project data:", error);
      } finally {
        if (!cancelled) { setLoadedProjectScope(loadScope); setLoading(false); }
      }
    };
    fetchProject();
    return () => { cancelled = true; };
  }, [loadScope]);

  useEffect(() => {
    if (!id || !user || loadedProjectScope !== loadScope || projectLoadError || !isProjectAdmin) return;
    let cancelled = false, rootData: any = project;
    let permissions: Collaborator[] = [], permissionsReady = false;
    const applyPermissions = () => {
      if (cancelled) return;
      if (!permissionsReady) return;
      const own = permissions.find(col => normalizeEmail(col.email) === normalizeEmail(user.email));
      const owner = rootData?.createdBy === user.uid;
      if (!owner && profile?.role !== 'admin' && own?.role !== 'admin') {
        // Discard privileged data before rendering the newly scoped view.
        setReloadAttempt(attempt => attempt + 1);
        return;
      }
      setUserPermissions(own || null); setIsOwner(owner);
    };
    const failed = (error: unknown) => {
      if (cancelled) return;
      console.error('Error watching area structure:', error);
      setProjectLoadError('No se pudo mantener actualizada la estructura o tus permisos. Volvé a intentar.');
    };
    let shootRead = 0;
    let shootRevision = Number(project?.shootRevision) || 0;
    const stopProject = onSnapshot(doc(db, 'projects', id), snapshot => {
      if (cancelled) return;
      if (!snapshot.exists()) { setProjectLoadError('El proyecto ya no está disponible.'); return; }
      const latest = snapshot.data();
      if (newerShootRevision(shootRevision, latest.shootRevision)) {
        shootRevision = latest.shootRevision;
        const request = ++shootRead;
        void withShootCosts({ id, shootRevision: latest.shootRevision }).then(view => {
          if (!cancelled && request === shootRead) setProject((current: any) => current?.id === id ? { ...current, ...view } : current);
        }).catch(failed);
      }
      rootData = latest; applyPermissions();
      const patch = liveAreaProjectPatch(rootData), revision = Number(patch.budgetRevision) || 0;
      if (revision < structureRevision.current) return;
      structureRevision.current = revision;
      setProject((current: any) => current ? { ...current, ...patch } : current);
      setCategories(resolveBudgetCategories(rootData)); setActiveAreas(rootData.activeAreas || []);
    }, failed);
    const stopPermissions = onSnapshot(collection(db, 'projects', id, 'collaborators'), snapshot => {
      if (cancelled) return;
      permissions = snapshot.docs.map(entry => {
        const raw = entry.data(), role = normalizeProjectRole(raw.role);
        return { ...raw, email: normalizeEmail(raw.email || entry.id), role, allowedTabs: normalizeAllowedTabs(raw.allowedTabs, role),
          allowedCategories: safeArray(raw.allowedCategories), allowedSubcategories: safeArray(raw.allowedSubcategories), excludedSubcategories: safeArray(raw.excludedSubcategories),
          canEditBudgetAreas: raw.canEditBudgetAreas === true, canViewBudgetTotals: raw.canViewBudgetTotals ?? role === 'admin' } as Collaborator;
      });
      permissionsReady = true;
      setCollaborators(permissions); applyPermissions();
    }, failed);
    return () => { cancelled = true; stopProject(); stopPermissions(); };
  }, [loadScope, loadedProjectScope, projectLoadError, isProjectAdmin]);

  useEffect(() => {
    if (!id || !user || loading || loadedProjectScope !== loadScope || projectLoadError || isProjectAdmin) return;
    let stopped = false;
    let refreshing = false;
    const refresh = async () => {
      if (refreshing || stopped) return;
      refreshing = true;
      try {
        const [data, cash] = await Promise.all([readScopedProject(id, undefined, needsDocuments), readScopedCash(id)]);
        if (stopped) return;
        if (data.admin) { setReloadAttempt(attempt => attempt + 1); return; }
        const permissions = data.permissions;
        setUserPermissions(permissions ? { ...permissions, email: normalizeEmail(user.email),
          role: normalizeProjectRole(permissions.role), allowedTabs: normalizeAllowedTabs(permissions.allowedTabs, permissions.role) } : null);
        setProject(data.project); setLocationDraft(current => current || data.project.location || '');
        setActiveAreas(safeArray(data.project.activeAreas)); setCategories(safeArray(data.project.categories));
        setBudgetItems(data.budgetItems); setAreaExpenses(current => reconcileAreaExpenseSnapshot(current, data.areaExpenses));
        if (needsDocuments) setDocumentLoad({ scope: loadScope, ready: true, error: '' });
        setProviders(data.providers); setManualProjectDocuments(data.documents); setCollaborators(data.collaborators); setCashMovements(cash);
        setAuxiliaryLoad({ scope: loadScope, ready: true, error: '' });
        setFinancialLoad({ scope: loadScope, ready: true, error: '' });
      } catch (error) {
        if (!stopped) {
          setProject(null); setUserPermissions(null); setProviders([]); setCollaborators([]);
          setBudgetItems([]); setAreaExpenses([]); setManualProjectDocuments([]); setCashMovements([]);
          setProjectLoadError('No se pudo verificar tu acceso al proyecto. Volvé a intentar.');
        }
      } finally { refreshing = false; }
    };
    const stop = watchProjectRefresh(db, id, refresh, normalizeEmail(user.email));
    return () => { stopped = true; stop(); };
  }, [loadScope, loadedProjectScope, loading, isProjectAdmin, projectLoadError, needsDocuments]);

  useEffect(() => {
    if (!needsDocuments) {
      setDocumentLoad({ scope: loadScope, ready: false, error: '' });
      setManualProjectDocuments([]);
      return;
    }
    if (!id || !isProjectAdmin || loadedProjectScope !== loadScope) return;
    return onSnapshot(collection(db, 'projects', id, 'projectDocuments'), snapshot => {
      setManualProjectDocuments(snapshot.docs.map(d => ({ id: d.id, ...d.data() })));
      setDocumentLoad({ scope: loadScope, ready: true, error: '' });
    }, () => {
      setManualProjectDocuments([]);
      setDocumentLoad({ scope: loadScope, ready: false, error: 'No se pudieron consultar los documentos.' });
    });
  }, [needsDocuments, loadScope, loadedProjectScope, isProjectAdmin]);

  const contactsKey = needsCatalog ? '[]' : JSON.stringify([...new Set(PROJECT_KEY_PEOPLE.map(role => project?.keyPeople?.[role.id]?.providerId)
    .filter((value): value is string => typeof value === 'string' && /^[\w-]{1,160}$/.test(value)))]);
  // Start auxiliary catalogs alongside the core request, never as a prerequisite
  // for opening the project header or the financial overview.
  useEffect(() => {
    if (!id || !user || !isProjectAdmin || loadedProjectScope !== loadScope) return;
    let cancelled = false;
    let stopProviders = () => {};
    let providerWatchFailed = false;
    if (activeTab !== 'resumen') setAuxiliaryLoad({ scope: loadScope, ready: false, error: '' });
    const contactIds: string[] = JSON.parse(contactsKey);
    void (
      !needsCatalog && canReadFullProviderCatalog ? Promise.all(contactIds.map(value => getDoc(doc(db, 'providers', value)))).then(rows => {
        if (!cancelled) setProviders(rows.filter(row => row.exists()).map(row => ({ ...row.data(), id: row.id })));
      }) :
      !isGlobalAdmin && profile?.role !== 'ayudante_admin' ? readScopedProviders().then(items => {
        if (!cancelled) setProviders(items);
      }) : new Promise<any>((resolve, reject) => {
        stopProviders = onSnapshot(collection(db, 'providers'), snapshot => {
          if (!cancelled) setProviders(snapshot.docs.map(d => ({ id:d.id, ...d.data() })));
          resolve(snapshot);
        }, error => {
          providerWatchFailed = true;
          if (!cancelled) setAuxiliaryLoad({ scope:loadScope,ready:false,error:'No se pudieron actualizar los proveedores. Volvé a intentar.' });
          reject(error);
        });
      })
    ).then(() => {
      if (cancelled || providerWatchFailed) return;
      if (needsCatalog) setCatalogLoaded(loadScope);
      setAuxiliaryLoad({ scope: loadScope, ready: true, error: '' });
    }).catch(error => {
      if (cancelled) return;
      console.error('Error loading auxiliary project data:', error);
      setAuxiliaryLoad({ scope: loadScope, ready: false, error: 'No se pudieron cargar equipo, proveedores o documentos. Los datos financieros no se modificaron.' });
    });
    return () => { cancelled = true; stopProviders(); };
  }, [loadScope, loadedProjectScope, isProjectAdmin, needsCatalog, contactsKey, canReadFullProviderCatalog]);

  useEffect(() => {
    setClients([]);
    if (!showEditProjectModal || !user || !isProjectAdmin) return;
    let cancelled = false;
    void getDocs(collection(db, 'clients')).then(snapshot => {
      if (!cancelled) setClients(snapshot.docs.map(entry => ({ id: entry.id, ...entry.data() })));
    }).catch(error => console.error('Error loading client suggestions:', error));
    return () => { cancelled = true; };
  }, [showEditProjectModal, isProjectAdmin, loadScope]);

  // Keep financial rows current across browsers. Transactions below still validate
  // the stored version because a listener cannot prevent an in-flight race.
  useEffect(() => {
    if (!id || !user || !isProjectAdmin || loadedProjectScope !== loadScope) return;
    let cancelled = false;
    const received = new Set<string>();
    setBudgetItems([]); setAreaExpenses([]); setCashMovements([]);
    setFinancialLoad({ scope: loadScope, ready: false, error: '' });
    const markReceived = (source: string) => {
      received.add(source);
      if (received.size === 3) setFinancialLoad(state => state.scope === loadScope ? { ...state, ready: true } : state);
    };
    const failed = (error: unknown) => {
      if (cancelled) return;
      console.error('Error watching project finances:', error);
      setFinancialLoad({ scope: loadScope, ready: false, error: 'No se pudieron cargar todos los gastos y movimientos. No se muestran saldos parciales. Volvé a intentar.' });
    };
    const stopBudget = onSnapshot(collection(db, 'projects', id, 'budgetItems'), (snapshot) => {
      if (cancelled) return;
      const items = snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as BudgetItem));
      items.sort((a, b) => (a.order || 0) - (b.order || 0));
      setBudgetItems(items);
      markReceived('budget');
    }, failed);
    const stopExpenses = onSnapshot(collection(db, 'projects', id, 'areaExpenses'), (snapshot) => {
      if (cancelled) return;
      setAreaExpenses(current => reconcileAreaExpenseSnapshot(current, snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as AreaExpense))));
      markReceived('expenses');
    }, failed);
    const stopCash = watchProjectCashMovements(db, id, user.email || '', (rows) => {
      if (cancelled) return;
      setCashMovements(rows as CashMovement[]);
      markReceived('cash');
    }, failed);
    return () => { cancelled = true; stopBudget(); stopExpenses(); stopCash(); };
  }, [loadScope, loadedProjectScope, isProjectAdmin]);

  useEffect(() => {
    if (!id || !user || loadedProjectScope !== loadScope || !isProjectAdmin) return;
    let cancelled = false;
    setAvailableUsers([]);
    const fetchUsers = async () => {
      try {
        const snap = await getDocs(collection(db, 'users'));
        if (!cancelled) setAvailableUsers(snap.docs.map((userDoc) => ({ id: userDoc.id, ...userDoc.data() })).filter((u: any) => !u.teamOnboarding || u.teamOnboarding.status === 'ready'));
      } catch (error) {
        console.error('Error fetching available users:', error);
      }
    };

    fetchUsers();
    return () => { cancelled = true; };
  }, [loadScope, loadedProjectScope, isProjectAdmin]);

  useEffect(() => {
    if (!isProjectAdmin || !id || !showCopyBudgetModal) return;
    let cancelled = false;
    setSourceProjectsLoading(true);
    setSourceProjectsError('');
    setSourceProjects([]);
    const fetchSourceProjects = async () => {
      try {
        const snap = await getDocs(collection(db, 'projects'));
        const hydrated = await Promise.all(snap.docs.map(projectDoc => readAuthorizedProject(db, { id: projectDoc.id, ...projectDoc.data() }, {
          uid: user?.uid || '', email: user?.email || '', isAppAdmin: profile?.role === 'admin',
        })));
        const items = hydrated
          .filter((item) => item.id !== id)
          .sort((a: any, b: any) => String(a.name || '').localeCompare(String(b.name || ''), 'es'));
        if (!cancelled) setSourceProjects(items);
      } catch (error) {
        console.error('Error fetching source projects:', error);
        if (!cancelled) setSourceProjectsError('No se pudieron leer los proyectos. Cerrá esta ventana e intentá nuevamente.');
      } finally {
        if (!cancelled) setSourceProjectsLoading(false);
      }
    };

    fetchSourceProjects();
    return () => { cancelled = true; };
  }, [isProjectAdmin, id, showCopyBudgetModal, user?.uid, user?.email, profile?.role]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (areaSelectorRef.current && !areaSelectorRef.current.contains(event.target as Node)) {
        setIsAreaSelectorOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    return () => {
      if (expenseConfirmationTimeoutRef.current) {
        window.clearTimeout(expenseConfirmationTimeoutRef.current);
      }
    };
  }, []);

  const showExpenseConfirmation = (message: string, tone: 'success' | 'warning' = 'success') => {
    setExpenseConfirmation({ message, tone });
    if (expenseConfirmationTimeoutRef.current) {
      window.clearTimeout(expenseConfirmationTimeoutRef.current);
    }
    expenseConfirmationTimeoutRef.current = window.setTimeout(() => {
      setExpenseConfirmation(null);
      expenseConfirmationTimeoutRef.current = null;
    }, 2200);
  };

  const getPendingProviderInviteLink = (item: any) => (
    item?.providerInviteLink?.status === 'pending' && item.providerInviteLink.token
      ? item.providerInviteLink
      : null
  );

  const cancelPendingProviderInviteIfAssigning = async (transaction: Transaction, item: any, updates: any) => {
    const isAssigningExistingProvider = updates.providerId && updates.providerName;
    const pendingInvite = isAssigningExistingProvider ? getPendingProviderInviteLink(item) : null;
    if (!pendingInvite) return updates;
    const inviteRef = doc(db, 'providerInvites', pendingInvite.token);
    const inviteSnap = await transaction.get(inviteRef);
    if (inviteSnap.exists() && inviteSnap.data().status === 'pending' && inviteSnap.data().used === false) {
      transaction.update(inviteRef, {
        status: 'cancelled',
        cancelledAt: serverTimestamp(),
        cancelledBy: user?.uid || '',
        cancelledByEmail: currentUserEmail,
        updatedAt: serverTimestamp(),
      });
    }
    return {
      ...updates,
      providerInviteLink: null,
    };
  };

  const assertNoLinkedCashMovements = async (items: any[], collectionName: PaymentCollection) => {
    if (!id || items.length === 0) return;
    const response = await httpsCallable(getFunctions(), 'manageProviderFinance')({ action: 'checkCashLinks', projectId: id, collectionName, itemIds: items.map(item => item.id) });
    if ((response.data as { hasLinkedCash: boolean }).hasLinkedCash) throw new Error('EXPENSE_HAS_CASH_MOVEMENT');
  };

  const queueExpenseRowsDeletion = async (
    transaction: Transaction,
    items: any[],
    collectionName: PaymentCollection,
    reason: 'row_deleted' | 'category_deleted' | 'budget_replaced' | 'area_deleted',
  ) => {
    if (items.length > 498) throw new Error('TOO_MANY_EXPENSES');
    const refs = items.map((item) => doc(db, 'projects', id!, collectionName, item.id));
    const snapshots = await Promise.all(refs.map((expenseRef) => transaction.get(expenseRef)));
    const currentItems: any[] = snapshots.map((snapshot, index) => {
      if (!snapshot.exists()) throw new Error('EXPENSE_CHANGED');
      const current = snapshot.data();
      if (hasActiveExpensePayments({ ...current, paymentHistory: current.paymentHistory || [] })) throw new Error('PAID_EXPENSE_LOCKED');
      if (!isProjectAdmin && hasRecordedPayment(current)) throw new Error('PAID_EXPENSE_LOCKED');
      if (hasRecordedPayment(current) && reason !== 'row_deleted') throw new Error('PAID_EXPENSE_LOCKED');
      if (!sameExpenseVersion(current.updatedAt, items[index].updatedAt)
        || !samePaymentTarget(current, items[index])) throw new Error('EXPENSE_CHANGED');
      return { id: snapshot.id, ...current };
    });
    refs.forEach((expenseRef) => transaction.delete(expenseRef));

    const auditRef = doc(collection(db, 'projects', id!, 'activityLog'));
    const historicalSnapshots = Object.fromEntries(snapshots.filter(snapshot => snapshot.data()?.paymentLocked === true)
      .map(snapshot => [snapshot.id, snapshot.data()]));
    if (Object.keys(historicalSnapshots).length) {
      transaction.update(doc(db, 'projects', id!), { lastExpenseDeletionAuditId: auditRef.id });
    }
    transaction.set(auditRef, {
      action: 'expense_rows_deleted',
      reason,
      collectionName,
      itemId: currentItems.length === 1 ? currentItems[0].id : '',
      itemCount: currentItems.length,
      itemLabel: currentItems.length === 1 ? (currentItems[0].description || currentItems[0].providerName || '') : `${currentItems.length} filas`,
      area: currentItems.length === 1 ? (currentItems[0].area || '') : '',
      providerName: currentItems.length === 1 ? (currentItems[0].providerName || '') : '',
      amount: currentItems.reduce((total, item) => total + (Number(item.total) || 0), 0),
      paymentCount: 0,
      previousDocuments: historicalSnapshots,
      deletedCashMovementCount: 0,
      deletedBy: user?.uid || '',
      deletedByEmail: currentUserEmail,
      deletedByName: currentUserName,
      deletedByRole: currentProjectRole,
      createdAt: serverTimestamp(),
    });
  };

  const deleteExpenseRows = async (
    items: any[],
    collectionName: PaymentCollection,
    reason: 'row_deleted' | 'category_deleted' | 'budget_replaced' | 'area_deleted' = 'row_deleted',
  ) => {
    if (items.length === 0) return;
    await assertNoLinkedCashMovements(items, collectionName);
    const nextRevision = await runTransaction(db, async (transaction) => {
      const projectRef = doc(db, 'projects', id!);
      const projectSnapshot = collectionName === 'budgetItems' ? await transaction.get(projectRef) : null;
      if (projectSnapshot?.exists() && reason === 'row_deleted') {
        if ((Number(projectSnapshot.data().budgetRevision) || 0) !== (Number(project?.budgetRevision) || 0)) {
          throw new Error('EXPENSE_CHANGED');
        }
        const affectedAreas = Array.from(new Set(items.map((item) => String(item.area || ''))));
        affectedAreas.forEach((area) => {
          const remaining = budgetItems.filter((item) => item.area === area && !items.some((deleted) => deleted.id === item.id))
            .reduce((total, item) => total + (Number(item.total) || 0), 0);
          const capacity = getSubcategoryBudgetCapacity(resolveCategoryBudget(projectSnapshot.data(), area, remaining), projectSnapshot.data().areaExpenseSubcategoryBudgets || {}, area);
          if (capacity.assignedElsewhere > capacity.categoryBudget) throw new Error('SUBCATEGORY_BUDGET_EXCEEDED');
        });
      }
      await queueExpenseRowsDeletion(transaction, items, collectionName, reason);
      if (projectSnapshot?.exists()) {
        const revision = (Number(projectSnapshot.data().budgetRevision) || 0) + 1;
        transaction.update(projectRef, { budgetRevision: revision, updatedAt: serverTimestamp() });
        return revision;
      }
      return null;
    });
    if (nextRevision != null) {
      setProject((current: any) => current ? { ...current, budgetRevision: nextRevision } : current);
    }
  };

  const updateBudgetItem = async (itemId: string, updates: any, propagateFailure = false) => {
    if (!id || !canEditMainBudget) { if (propagateFailure) throw new Error('No tenés permiso para editar este gasto.'); return; }
    try {
      const currentItem = budgetItems.find((item) => item.id === itemId);
      const itemRef = doc(db, 'projects', id, 'budgetItems', itemId);
      const projectRef = doc(db, 'projects', id);
      const amountAuditRef = doc(collection(db, 'projects', id, 'activityLog'));
      const nextRevision = await runTransaction(db, async (transaction) => {
        const [projectSnapshot, latestSnap] = await Promise.all([transaction.get(projectRef), transaction.get(itemRef)]);
        if (!latestSnap.exists()) throw new Error('EXPENSE_MISSING');
        const nextUpdates = prepareExpenseEdit(latestSnap.data(), updates, {
          isProjectAdmin: true, expectedUpdatedAt: currentItem?.updatedAt,
        });
        const assignedUpdates = await cancelPendingProviderInviteIfAssigning(transaction, latestSnap.data(), nextUpdates);
        Object.assign(assignedUpdates, restrictedProviderBinding(assignedUpdates.providerId, canReadFullProviderCatalog, latestSnap.data()));
        if (!projectSnapshot.exists()) throw new Error('PROJECT_MISSING');
        const originalArea = String(latestSnap.data().area || '');
        const nextArea = String(assignedUpdates.area ?? originalArea);
        const originalTotal = Number(latestSnap.data().total) || 0;
        const nextTotal = Number(assignedUpdates.total ?? originalTotal) || 0;
        const budgetChanged = originalArea !== nextArea || originalTotal !== nextTotal;
        if (budgetChanged) {
          if ((Number(projectSnapshot.data().budgetRevision) || 0) !== (Number(project?.budgetRevision) || 0)) {
            throw new Error('EXPENSE_CHANGED');
          }
          const remainingOriginalBudget = budgetItems
            .filter((item) => item.area === originalArea && item.id !== itemId)
            .reduce((total, item) => total + (Number(item.total) || 0), 0)
            + (nextArea === originalArea ? nextTotal : 0);
          const capacity = getSubcategoryBudgetCapacity(
            resolveCategoryBudget(projectSnapshot.data(), originalArea, remainingOriginalBudget),
            projectSnapshot.data().areaExpenseSubcategoryBudgets || {},
            originalArea,
          );
          if (capacity.assignedElsewhere > capacity.categoryBudget) throw new Error('SUBCATEGORY_BUDGET_EXCEEDED');
        }
        if (isUnpaidAmountCorrection(latestSnap.data(), updates, isProjectAdmin)) {
          transaction.set(amountAuditRef, {
            ...buildUnpaidAmountCorrectionAudit(latestSnap.data(), nextUpdates),
            collectionName: 'budgetItems', itemId,
            deletedBy: user?.uid || '', deletedByEmail: currentUserEmail,
            deletedByName: currentUserName, deletedByRole: currentProjectRole,
            createdAt: serverTimestamp(),
          });
          assignedUpdates.lastAmountCorrectionAuditId = amountAuditRef.id;
        }
        if ('area' in assignedUpdates && assignedUpdates.area !== latestSnap.data().area) {
          if (safeArray(projectSnapshot.data().activeAreas).includes(assignedUpdates.area)) {
            throw new Error('AREA_CHANGED');
          }
          const revision = (Number(projectSnapshot.data().budgetRevision) || 0) + 1;
          transaction.update(projectRef, { budgetRevision: revision, updatedAt: serverTimestamp() });
          transaction.update(itemRef, { ...assignedUpdates, updatedAt: serverTimestamp() });
          return revision;
        }
        if (budgetChanged) {
          const revision = (Number(projectSnapshot.data().budgetRevision) || 0) + 1;
          transaction.update(projectRef, { budgetRevision: revision, updatedAt: serverTimestamp() });
          transaction.update(itemRef, { ...assignedUpdates, updatedAt: serverTimestamp() });
          return revision;
        }
        transaction.update(itemRef, { ...assignedUpdates, updatedAt: serverTimestamp() });
        return null;
      });
      if (nextRevision != null) {
        setProject((current: any) => current ? { ...current, budgetRevision: nextRevision } : current);
      }
      const saved = await getDocFromServer(itemRef);
      if (saved.exists()) setBudgetItems(items => items.map(i => i.id === itemId ? { id: i.id, ...saved.data() } as BudgetItem : i));
    } catch (e) {
      console.error("Error updating budget item:", e);
      if (propagateFailure) throw new Error(e instanceof Error && e.message === 'SUBCATEGORY_BUDGET_EXCEEDED'
        ? 'No se puede reducir la categoría por debajo del presupuesto asignado a sus subcategorías.'
        : 'No se pudo guardar el importe. El gasto cambió o tiene pagos asociados; revisá la fila.');
      alert(e instanceof Error && e.message === 'PAID_EXPENSE_LOCKED'
        ? 'Para corregir el importe, primero eliminá todos los pagos de la fila. Los demás datos del gasto conservan su bloqueo histórico.'
        : e instanceof Error && e.message === 'SUBCATEGORY_BUDGET_EXCEEDED'
          ? 'No se puede reducir la categoría por debajo del presupuesto asignado a sus subcategorías.'
        : 'No se pudo guardar el importe. La partida cambió o no se pudo validar la corrección. Actualizá y revisá la fila antes de intentarlo otra vez.');
    }
  };

  const saveBudgetDetails = (itemId: string, updates: Record<string, unknown>) => updateBudgetItem(itemId, updates, true);

  const deleteBudgetItem = async (itemId: string) => {
    const currentItem = budgetItems.find((item) => item.id === itemId);
    const itemLabel = currentItem?.description || currentItem?.providerName || 'esta partida';
    const itemTotal = Number(currentItem?.total) || 0;
    if (!id || !canEditMainBudget || !currentItem) return;
    if (!confirm(`¿Eliminar "${itemLabel}" del Presupuesto Principal?\n\nTotal: $${itemTotal.toLocaleString()}\nEsta acción no se puede deshacer.`)) return;
    try {
      await deleteExpenseRows([currentItem], 'budgetItems');
      setBudgetItems(items => items.filter(i => i.id !== itemId));
      showExpenseConfirmation('Partida eliminada.');
    } catch (e) {
      if (!(e instanceof Error && ['PAID_EXPENSE_LOCKED', 'EXPENSE_HAS_CASH_MOVEMENT'].includes(e.message))) {
        console.error("Error deleting budget item:", e);
      }
      alert(e instanceof Error && e.message === 'PAID_EXPENSE_LOCKED'
        ? 'No se puede eliminar esta partida mientras tenga pagos vigentes. Eliminá primero los pagos autorizados desde Gestión de pagos.'
        : e instanceof Error && e.message === 'SUBCATEGORY_BUDGET_EXCEEDED'
          ? 'No se puede eliminar: la categoría quedaría por debajo del presupuesto asignado a sus subcategorías.'
        : e instanceof Error && e.message === 'EXPENSE_HAS_CASH_MOVEMENT'
          ? 'No se puede eliminar esta partida porque todavía tiene movimientos de caja asociados. Revisá Gestión de pagos y Cajas.'
          : 'No se pudo eliminar la partida. Actualizá la página y revisá sus pagos y permisos antes de intentarlo otra vez.');
    }
  };

  const createBudgetItem = async (newItem: Record<string, unknown>) => {
    if (!id) throw new Error('PROJECT_MISSING');
    const budgetRef = doc(collection(db, 'projects', id, 'budgetItems'));
    const nextRevision = await runTransaction(db, async (transaction) => {
      const projectRef = doc(db, 'projects', id);
      const projectSnapshot = await transaction.get(projectRef);
      if (!projectSnapshot.exists()
        || safeArray(projectSnapshot.data().activeAreas).includes(String(newItem.area || ''))) {
        throw new Error('AREA_CHANGED');
      }
      const revision = (Number(projectSnapshot.data().budgetRevision) || 0) + 1;
      transaction.set(budgetRef, { ...newItem, ...restrictedProviderBinding(newItem.providerId, canReadFullProviderCatalog) });
      transaction.update(projectRef, { budgetRevision: revision, updatedAt: serverTimestamp() });
      return revision;
    });
    setProject((current: any) => current ? { ...current, budgetRevision: nextRevision } : current);
    return budgetRef;
  };

  const addEmptyRow = async (area: string, localOnly = false) => {
    if (!id || !canEditMainBudget) return;
    if (project?.shootRevision && !localOnly && !canStartLocalPost(project, area)) {
      setShootDialog({ scope: loadScope, area, collectionName: 'budgetItems' });
      return;
    }
    const itemsInArea = budgetItems.filter(i => i.area === area);
    const maxOrder = itemsInArea.length > 0 ? Math.max(...itemsInArea.map(i => i.order || 0)) : 0;
    
    const newItem = {
      projectId: id,
      area,
      providerId: '',
      providerName: '',
      description: '',
      unit: 'Unidad',
      quantity: 1,
      unitPrice: 0,
      total: 0,
      order: maxOrder + 1,
      createdAt: serverTimestamp()
    };
    try {
      const docRef = await createBudgetItem(newItem);
      setBudgetItems(items => appendCreatedExpense(items, { id: docRef.id, ...newItem }));
      setCollapsedBudgetCategories(current => ({ ...current, [area]: false }));
      setBudgetFilter('all');
      setBudgetSearch('');
      showExpenseConfirmation(project?.shootRevision ? 'Gasto solo en este proyecto. Ingresá el importe para poder elegir Distribuir.' : 'Nuevo gasto agregado en Presu Ppal');
    } catch (e) {
      console.error("Error adding empty row:", e);
      alert("No se pudo crear la fila. Actualizá el proyecto y revisá si la categoría pasó a Áreas.");
    }
  };

  const onDragEnd = async (result: any) => {
    if (!result.destination || !id || !canEditMainBudget) return;

    const { source, destination, type } = result;
    
    if (type === 'category') {
      const newCategories = [...categories];
      const [reorderedCategory] = newCategories.splice(source.index, 1);
      newCategories.splice(destination.index, 0, reorderedCategory);
      setCategories(newCategories);
      try {
        await updateDoc(doc(db, 'projects', id), { categories: newCategories });
      } catch (e) {
        console.error("Error updating categories order:", e);
      }
      return;
    }

    // Create copies of items
    const newItems = [...budgetItems];
    
    if (source.droppableId === destination.droppableId) {
      // Reordering within the same category
      const area = source.droppableId;
      const areaItems = newItems.filter(i => i.area === area).sort((a, b) => (a.order || 0) - (b.order || 0));
      const otherItems = newItems.filter(i => i.area !== area);
      
      const [reorderedItem] = areaItems.splice(source.index, 1);
      areaItems.splice(destination.index, 0, reorderedItem);

      // Update orders
      const updatedAreaItems = areaItems.map((item, index) => ({
        ...item,
        order: index
      }));

      const finalItems = [...otherItems, ...updatedAreaItems].sort((a, b) => {
        if (a.area === b.area) return (a.order || 0) - (b.order || 0);
        return categories.indexOf(a.area) - categories.indexOf(b.area);
      });

      setBudgetItems(finalItems);

      // Persistence
      try {
        for (const item of updatedAreaItems) {
          const itemRef = doc(db, 'projects', id, 'budgetItems', item.id);
          await updateDoc(itemRef, { order: item.order });
        }
      } catch (e) {
        console.error("Error updating item order:", e);
      }
    } else {
      // Moving between categories
      const sourceArea = source.droppableId;
      const destArea = destination.droppableId;
      
      const sourceItems = newItems.filter(i => i.area === sourceArea).sort((a, b) => (a.order || 0) - (b.order || 0));
      const destItems = newItems.filter(i => i.area === destArea).sort((a, b) => (a.order || 0) - (b.order || 0));
      const otherItems = newItems.filter(i => i.area !== sourceArea && i.area !== destArea);

      const [originalItem] = sourceItems.splice(source.index, 1);
      if (!originalItem || hasRecordedPayment(originalItem)) {
        alert('Una partida con pagos no puede cambiar de categoría.');
        return;
      }
      const movedItem = { ...originalItem, area: destArea };
      const remainingSourceBudget = sourceItems.reduce((total, item) => total + (Number(item.total) || 0), 0);
      const sourceCapacity = getSubcategoryBudgetCapacity(
        resolveCategoryBudget(project, sourceArea, remainingSourceBudget),
        project?.areaExpenseSubcategoryBudgets || {},
        sourceArea,
      );
      if (sourceCapacity.assignedElsewhere > sourceCapacity.categoryBudget) {
        alert(`No se puede mover esta partida: ${sourceArea} quedaría por debajo del presupuesto asignado a sus subcategorias.`);
        return;
      }
      destItems.splice(destination.index, 0, movedItem);

      // Update orders for both categories
      const updatedSourceItems = sourceItems.map((item, index) => ({ ...item, order: index }));
      const updatedDestItems = destItems.map((item, index) => ({ ...item, order: index }));

      const finalItems = [...otherItems, ...updatedSourceItems, ...updatedDestItems].sort((a, b) => {
        if (a.area === b.area) return (a.order || 0) - (b.order || 0);
        return categories.indexOf(a.area) - categories.indexOf(b.area);
      });

      setBudgetItems(finalItems);

      // Persistence
      try {
        const itemRef = doc(db, 'projects', id, 'budgetItems', movedItem.id);
        if (updatedSourceItems.length + updatedDestItems.length + 1 > 500) throw new Error('TOO_MANY_EXPENSES');
        const nextRevision = await runTransaction(db, async (transaction) => {
          const projectRef = doc(db, 'projects', id);
          const projectSnapshot = await transaction.get(projectRef);
          const itemSnapshot = await transaction.get(itemRef);
          if (!projectSnapshot.exists() || safeArray(projectSnapshot.data().activeAreas).includes(destArea)
            || (Number(projectSnapshot.data().budgetRevision) || 0) !== (Number(project?.budgetRevision) || 0)
            || !itemSnapshot.exists() || hasRecordedPayment(itemSnapshot.data())
            || itemSnapshot.data().area !== sourceArea
            || !sameExpenseVersion(itemSnapshot.data().updatedAt, originalItem.updatedAt)) {
            throw new Error('EXPENSE_CHANGED');
          }
          const currentSourceCapacity = getSubcategoryBudgetCapacity(
            resolveCategoryBudget(projectSnapshot.data(), sourceArea, remainingSourceBudget),
            projectSnapshot.data().areaExpenseSubcategoryBudgets || {},
            sourceArea,
          );
          if (currentSourceCapacity.assignedElsewhere > currentSourceCapacity.categoryBudget) {
            throw new Error('SUBCATEGORY_BUDGET_EXCEEDED');
          }
          const revision = (Number(projectSnapshot.data().budgetRevision) || 0) + 1;
          transaction.update(projectRef, { budgetRevision: revision, updatedAt: serverTimestamp() });
          transaction.update(itemRef, {
            area: destArea,
            order: updatedDestItems.find((item) => item.id === movedItem.id)?.order ?? destination.index,
            updatedAt: serverTimestamp(),
          });
          [...updatedSourceItems, ...updatedDestItems]
            .filter((item) => item.id !== movedItem.id)
            .forEach((item) => transaction.update(
              doc(db, 'projects', id, 'budgetItems', item.id),
              { order: item.order, updatedAt: serverTimestamp() },
            ));
          return revision;
        });
        setProject((current: any) => current ? { ...current, budgetRevision: nextRevision } : current);
      } catch (e) {
        console.error("Error moving item across categories:", e);
        setBudgetItems(budgetItems);
        alert('No se pudo mover la partida. Actualizá y revisá la categoría.');
      }
    }
  };

  const [isAreaSelectorOpen, setIsAreaSelectorOpen] = useState(false);
  
  const areaHasSharedSupplierRecords = (areaName: string) => [...budgetItems, ...areaExpenses].some(item => item.area === areaName && ((item.sharedInvoices?.length || 0) + (item.sharedReceipts?.length || 0) + (item.sharedPaymentIds?.length || 0)) > 0);
  const sharedAreaMessage = 'Esta área tiene documentos o pagos compartidos. Anulá sus aplicaciones desde la ficha del proveedor antes de cambiar la gestión del área.';

  const addActiveArea = async (areaName: string) => {
    if (!id || !isProjectAdmin) return;
    if (areaHasSharedSupplierRecords(areaName)) { alert(sharedAreaMessage); return; }
    try {
      const projectRef = doc(db, 'projects', id);
      const baselineProject = await getDocFromServer(projectRef);
      if (!baselineProject.exists()) throw new Error('PROJECT_MISSING');
      if (safeArray(baselineProject.data().shootBudgetAreas).includes(areaName)) {
        alert('Esta categoría tiene partidas distribuidas entre videos. Debe conservarse en Presu Ppal.');
        return;
      }
      const currentActive = safeArray(baselineProject.data().activeAreas);
      const newActiveAreas = [...currentActive, areaName];
      const budgetSnapshot = await getDocsFromServer(collection(db, 'projects', id, 'budgetItems'));
      const areaSnapshot = await getDocsFromServer(collection(db, 'projects', id, 'areaExpenses'));
      const alreadyMigratedIds = new Set(
        areaSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as AreaExpense))
          .filter((expense: any) => expense.area === areaName && expense.sourceBudgetItemId)
          .map((expense: any) => expense.sourceBudgetItemId)
      );
      const budgetItemsToMigrate = budgetSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as BudgetItem)).filter((item) => (
        item.area === areaName && !alreadyMigratedIds.has(item.id) && !isInternalBudgetEstimate(item)
      ));
      if (budgetItemsToMigrate.length > 498) throw new Error('TOO_MANY_EXPENSES');
      const migratedExpenses: AreaExpense[] = [];
      const expenseRefs = budgetItemsToMigrate.map(() => doc(collection(db, 'projects', id, 'areaExpenses')));
      await runTransaction(db, async (transaction) => {
        migratedExpenses.length = 0;
        const projectSnapshot = await transaction.get(projectRef);
        if (!projectSnapshot.exists()
          || JSON.stringify(safeArray(projectSnapshot.data().activeAreas)) !== JSON.stringify(currentActive)
          || (Number(projectSnapshot.data().budgetRevision) || 0) !== (Number(baselineProject.data().budgetRevision) || 0)) {
          throw new Error('AREA_CHANGED');
        }
        const budgetRefs = budgetItemsToMigrate.map((item) => doc(db, 'projects', id, 'budgetItems', item.id));
        const snapshots = await Promise.all(budgetRefs.map((budgetRef) => transaction.get(budgetRef)));
        const currentItems = snapshots.map((snapshot, index) => {
          if (!snapshot.exists() || !sameExpenseVersion(snapshot.data().updatedAt, budgetItemsToMigrate[index].updatedAt)
            || !samePaymentTarget(snapshot.data(), budgetItemsToMigrate[index])) throw new Error('EXPENSE_CHANGED');
          if (hasRecordedPayment(snapshot.data())) throw new Error('PAID_EXPENSE_LOCKED');
          return { id: snapshot.id, ...snapshot.data() } as BudgetItem;
        });

        currentItems.forEach((item, index) => {
          const expenseRef = expenseRefs[index];
          const migratedExpense: any = {
          projectId: id,
          area: areaName,
          subcategory: '',
          providerId: item.providerId || '',
          ...restrictedProviderBinding(item.providerId, canReadFullProviderCatalog && !item.providerIdentityOnly),
          providerName: item.providerName || '',
          description: item.description || '',
          unit: item.unit || 'Unidad',
          quantity: Number(item.quantity) || 0,
          unitPrice: Number(item.unitPrice) || 0,
          total: Number(item.total) || 0,
          order: Number(item.order) || index,
          invoice: item.invoice || null,
          invoices: getExpenseInvoices(item),
          invoiceStatus: item.invoiceStatus || null,
          otherReceipts: Array.isArray(item.otherReceipts) ? item.otherReceipts : [],
          paymentHistory: [],
          paid: false,
          paymentDate: item.paymentDate || '',
          paymentLocked: false,
          paymentAuthorIds: [],
          sourceBudgetItemId: item.id,
          createdBy: user?.uid || '',
          createdByEmail: currentUserEmail,
          migratedFromBudgetAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          };
          transaction.set(expenseRef, migratedExpense);
          migratedExpenses.push({ id: expenseRef.id, ...migratedExpense } as AreaExpense);
        });
        transaction.update(projectRef, {
          activeAreas: newActiveAreas,
          updatedAt: serverTimestamp(),
        });
      });

      setActiveAreas(newActiveAreas);
      setSelectedAreaTabs((current) => current === null ? null : Array.from(new Set([...current, areaName])));
      if (migratedExpenses.length > 0) {
        setAreaExpenses((current) => [...current, ...migratedExpenses.map((expense) => ({
          ...expense,
          createdAt: new Date(),
          updatedAt: new Date(),
        }))]);
      }
      setIsAreaSelectorOpen(false);
      showExpenseConfirmation(
        migratedExpenses.length > 0
          ? `Gestión activada. Se migraron ${migratedExpenses.length} gastos sin pagos y sus comprobantes.`
          : 'Gestión por área activada.'
      );
    } catch (error) {
      console.error("Error activating area:", error);
      alert(error instanceof Error && error.message === 'PAID_EXPENSE_LOCKED'
        ? 'Hay partidas con pagos en esta área. Revisalas antes de activar la gestión por área.'
        : 'No se pudo activar el área. Actualizá y revisá los gastos antes de volver a intentar.');
    }
  };

  const removeActiveArea = async (areaName: string) => {
    if (areaExpenses.some(item => item.area === areaName && item.shootShare) || incomingCost(project, areaName) > 0) {
      alert('Esta área tiene gastos de rodaje compartido y debe quedar activa.');
      return;
    }
    if (areaHasSharedSupplierRecords(areaName)) { alert(sharedAreaMessage); return; }
    if (!confirm(`¿Estás seguro de que deseas desactivar la gestión del área "${areaName}"? Los gastos registrados no se borrarán pero no se verán aquí.`)) return;
    
    const newActiveAreas = activeAreas.filter(a => a !== areaName);
    try {
      if (!id) return;
      await updateDoc(doc(db, 'projects', id), { activeAreas: newActiveAreas });
      setActiveAreas(newActiveAreas);
      setSelectedAreaTabs((current) => current === null ? null : current.filter((area) => area !== areaName));
    } catch { alert('No se pudo desactivar. Revisá si el área tiene documentos o pagos compartidos y actualizá el proyecto.'); }
  };

  // Elimina todo lo cargado en la gestión del área y la saca de Gestión por
  // Áreas. La categoría se conserva para poder activarla otra vez más adelante.
  // Comparte el permiso de la activación (sólo administradores del proyecto) y
  // pide doble confirmación porque el borrado es definitivo.
  const deleteActiveArea = async (areaName: string) => {
    if (!id || !isProjectAdmin || deletingAreaName) return;
    try {
      const projectRef = doc(db, 'projects', id);
      const baselineProject = await getDocFromServer(projectRef);
      if (!baselineProject.exists()) throw new Error('PROJECT_MISSING');
      const baselineData = baselineProject.data();
      if (safeArray(baselineData.shootAreas).includes(areaName)) {
        alert('Esta área tiene gastos de rodaje compartido y no se puede eliminar.');
        return;
      }
      const baselineActiveAreas = safeArray(baselineData.activeAreas);
      if (!baselineActiveAreas.includes(areaName)) throw new Error('AREA_CHANGED');

      const [budgetSnapshot, areaSnapshot] = await Promise.all([
        getDocsFromServer(collection(db, 'projects', id, 'budgetItems')),
        getDocsFromServer(collection(db, 'projects', id, 'areaExpenses')),
      ]);
      const budgetItemsInArea = budgetSnapshot.docs
        .map((entry) => ({ id: entry.id, ...entry.data() } as BudgetItem))
        .filter((item) => item.area === areaName);
      const areaExpensesInArea = areaSnapshot.docs
        .map((entry) => ({ id: entry.id, ...entry.data() } as AreaExpense))
        .filter((expense) => expense.area === areaName);
      const rowsToDelete: any[] = [...areaExpensesInArea, ...budgetItemsInArea];
      if (rowsToDelete.some((row) => hasRecordedPayment(row))) throw new Error('PAID_EXPENSE_LOCKED');
      await assertNoLinkedCashMovements(areaExpensesInArea, 'areaExpenses');
      await assertNoLinkedCashMovements(budgetItemsInArea, 'budgetItems');

      const storedSubcategories = baselineData.areaExpenseSubcategories && typeof baselineData.areaExpenseSubcategories === 'object'
        ? baselineData.areaExpenseSubcategories[areaName]
        : [];
      const subcategories = safeArray(storedSubcategories);
      const loadedTotal = areaExpensesInArea.reduce((acc, item) => acc + (Number(item.total) || 0), 0);
      const assignedTotal = budgetItemsInArea.reduce((acc, item) => acc + (Number(item.total) || 0), 0);

      const firstConfirmation = confirm(
        `¿Eliminar el área "${areaName}" y toda su información cargada?\n\n` +
        'Se van a borrar:\n' +
        `- ${areaExpensesInArea.length} gastos de Gestión por Áreas ($${loadedTotal.toLocaleString()})\n` +
        `- ${budgetItemsInArea.length} partidas del presupuesto del área ($${assignedTotal.toLocaleString()})\n` +
        `- ${subcategories.length} subcategorías con sus presupuestos\n` +
        '- Los permisos de colaboradores sobre esas subcategorías\n\n' +
        'El área dejará de aparecer en Gestión por Áreas y vas a poder activarla otra vez cuando quieras. ' +
        (directCategoryBudget(baselineData, areaName) !== null ? 'El presupuesto global de la categoría se conserva en Presu Ppal. ' : '') +
        'Esta acción no se puede deshacer.'
      );
      if (!firstConfirmation) return;
      if (!confirm(`Confirmación final: ¿eliminar definitivamente el área "${areaName}"?`)) return;

      const nextActiveAreas = baselineActiveAreas.filter((activeArea) => activeArea !== areaName);
      const nextSubcategoriesMap = { ...(baselineData.areaExpenseSubcategories || {}) };
      delete nextSubcategoriesMap[areaName];
      const nextSubcategoryBudgets = { ...(baselineData.areaExpenseSubcategoryBudgets || {}) };
      Object.keys(nextSubcategoryBudgets).forEach((key) => {
        if (areaFromSubcategoryKey(key) === areaName) delete nextSubcategoryBudgets[key];
      });
      const collaboratorsToUpdate = collaborators.filter((collaborator) => (
        (safeArray(collaborator.allowedSubcategories).some((key) => areaFromSubcategoryKey(key) === areaName) || safeArray(collaborator.excludedSubcategories).some((key) => areaFromSubcategoryKey(key) === areaName))
      ));
      const nextCollaborators = collaborators.map((collaborator) => (
        collaboratorsToUpdate.some((entry) => entry.email === collaborator.email)
          ? {
              ...collaborator,
              allowedSubcategories: safeArray(collaborator.allowedSubcategories).filter((key) => areaFromSubcategoryKey(key) !== areaName),
              excludedSubcategories: safeArray(collaborator.excludedSubcategories).filter((key) => areaFromSubcategoryKey(key) !== areaName),
            }
          : collaborator
      ));

      setDeletingAreaName(areaName);
      // Las filas se borran en lotes (una transacción por lote) para no superar
      // los límites de Firestore en áreas grandes. Cada lote aborta si alguna
      // fila cambió o recibió un pago mientras se eliminaba.
      const rowsByCollection: Array<{ collectionName: PaymentCollection; items: any[] }> = [
        { collectionName: 'areaExpenses', items: areaExpensesInArea },
        { collectionName: 'budgetItems', items: budgetItemsInArea },
      ];
      for (const group of rowsByCollection) {
        for (let start = 0; start < group.items.length; start += 400) {
          const batch = group.items.slice(start, start + 400);
          await runTransaction(db, async (transaction) => {
            const projectSnapshot = group.collectionName === 'budgetItems' ? await transaction.get(projectRef) : null;
            await queueExpenseRowsDeletion(transaction, batch, group.collectionName, 'area_deleted');
            if (projectSnapshot?.exists()) {
              transaction.update(projectRef, {
                budgetRevision: (Number(projectSnapshot.data().budgetRevision) || 0) + 1,
                updatedAt: serverTimestamp(),
              });
            }
          });
        }
      }

      const nextRevision = await runTransaction(db, async (transaction) => {
        const projectSnapshot = await transaction.get(projectRef);
        if (!projectSnapshot.exists()
          || JSON.stringify(safeArray(projectSnapshot.data().activeAreas)) !== JSON.stringify(baselineActiveAreas)) {
          throw new Error('AREA_CHANGED');
        }
        const revision = Number(projectSnapshot.data().budgetRevision) || 0;
        transaction.update(projectRef, {
          activeAreas: nextActiveAreas,
          areaExpenseSubcategories: nextSubcategoriesMap,
          areaExpenseSubcategoryBudgets: nextSubcategoryBudgets,
          updatedAt: serverTimestamp(),
        });
        collaboratorsToUpdate.forEach((collaborator) => {
          transaction.update(
            doc(db, 'projects', id, 'collaborators', normalizeEmail(collaborator.email)),
            {
              allowedSubcategories: safeArray(collaborator.allowedSubcategories).filter((key) => areaFromSubcategoryKey(key) !== areaName),
              excludedSubcategories: safeArray(collaborator.excludedSubcategories).filter((key) => areaFromSubcategoryKey(key) !== areaName),
              updatedAt: serverTimestamp(),
            },
          );
        });
        return revision;
      });

      setProject((current: any) => current ? {
        ...current,
        activeAreas: nextActiveAreas,
        areaExpenseSubcategories: nextSubcategoriesMap,
        areaExpenseSubcategoryBudgets: nextSubcategoryBudgets,
        budgetRevision: nextRevision,
      } : current);
      setActiveAreas(nextActiveAreas);
      setSelectedAreaTabs((current) => current === null ? null : current.filter((area) => area !== areaName));
      setAreaExpenses((current) => current.filter((expense) => expense.area !== areaName));
      setBudgetItems((current) => current.filter((item) => item.area !== areaName));
      setCollaborators(nextCollaborators);
      showExpenseConfirmation(`Área "${areaName}" eliminada. Podés activarla otra vez cuando quieras.`);
    } catch (error) {
      console.error('Error deleting area:', error);
      const code = error instanceof Error ? error.message : '';
      if (code === 'PAID_EXPENSE_LOCKED' || code === 'EXPENSE_HAS_CASH_MOVEMENT') {
        alert(`No se puede eliminar el área "${areaName}": tiene pagos registrados que forman parte del historial financiero.\n\nPodés desactivar la gestión del área para que deje de figurar en Gestión por Áreas.`);
      } else {
        alert(`No se pudo eliminar el área "${areaName}". Actualizá la página y revisá la información antes de volver a intentar.`);
      }
    } finally {
      setDeletingAreaName(null);
    }
  };

  const getAreaBudget = (area: string) => {
    return getCategoryBudget(project, budgetItems, area);
  };

  const getAreaSpent = (area: string, excludeExpenseId?: string) => {
    return areaExpenses
      .filter(item => item.area === area && item.id !== excludeExpenseId)
      .reduce((acc, item) => acc + expenseCost(item), incomingCost(project, area));
  };

  const getAreaExpenseBudgetWarning = (area: string, nextTotal: number, excludeExpenseId?: string) => {
    const assigned = getAreaBudget(area);
    const nextSpent = getAreaSpent(area, excludeExpenseId) + (Number(nextTotal) || 0);

    if (assigned <= 0) {
      return !isProjectAdmin
        ? `El área "${area}" no tiene presupuesto asignado. Se guardó igual y el saldo proyectado quedó marcado en rojo.`
        : '';
    }

    if (nextSpent <= assigned + 0.01) return '';

    const overBy = nextSpent - assigned;
    return `El área "${area}" supera lo asignado por $${overBy.toLocaleString()}. Se guardó igual y el saldo proyectado quedó marcado en rojo.`;
  };

  const addAreaExpense = async (area: string, subcategory = '', localOnly = false) => {
    const cleanSubcategory = cleanAreaExpenseSubcategory(subcategory);
    if (!id || !canEditAreaSubcategory(area, cleanSubcategory)) return;
    if (project?.shootRevision && !localOnly && !canStartLocalPost(project, area)) {
      setShootDialog({ scope: loadScope, area, subcategory: cleanSubcategory });
      return;
    }
    const groupExpenses = areaExpenses.filter((expense) => (
      expense.area === area
      && cleanAreaExpenseSubcategory(expense.subcategory) === cleanSubcategory
    ));
    const nextOrder = groupExpenses.length > 0
      ? Math.max(...groupExpenses.map((expense) => Number(expense.order) || 0)) + 1
      : 0;

    const newItem = {
      projectId: id,
      area: area,
      subcategory: cleanSubcategory,
      providerId: '',
      providerName: '',
      description: '',
      unit: 'Unidad',
      quantity: 1,
      unitPrice: 0,
      total: 0,
      order: nextOrder,
      createdBy: user?.uid || '',
      createdByEmail: currentUserEmail,
      paymentHistory: [],
      paymentLocked: false,
      paymentAuthorIds: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    try {
      const docRef = await addDoc(collection(db, 'projects', id, 'areaExpenses'), newItem);
      setAreaExpenses(expenses => appendCreatedExpense(expenses, { id: docRef.id, ...newItem }));
      setAreaExpenseSort('manual');
      if (areaExpenseSearchTerm && !selectedVisibleAreas.includes(area)) setSelectedAreaTabs([...selectedVisibleAreas, area]);
      setCollapsedAreas(current => ({ ...current, [area]: false }));
      setCollapsedAreaSubcategories(current => ({ ...current, [area + '__' + cleanSubcategory]: false }));
      setAreaFilter('all');
      setAreaExpenseSearch('');
      showExpenseConfirmation(project?.shootRevision ? 'Gasto solo en este proyecto. Ingresá el importe para poder elegir Distribuir.' : 'Nuevo gasto agregado en Gestión por Áreas');
      if (!isProjectAdmin) {
        void readScopedProject(id).then(({ areaExpenses }) => {
          const saved = areaExpenses.find(expense => expense.id === docRef.id);
          if (saved) setAreaExpenses(current => current.map(expense => expense.id === saved.id && !expense.updatedAt?.seconds ? saved : expense));
        }).catch(() => {}); // The regular scoped refresh also picks up the server revision.
      }
    } catch (e) {
      console.error("Error adding area expense:", e);
      alert("No se pudo crear la fila. Revisá tu conexión y el acceso a esta subcategoría.");
    }
  };

  const confirmPaidExpenseDetails = (expense: AreaExpense, providerName?: string) => {
    const paidAmount = getPaymentTotal(expense).toLocaleString('es-AR', { style: 'currency', currency: 'ARS' });
    const warning = `Pagos registrados: ${paidAmount}. El cambio conserva los pagos, la caja y los comprobantes.`;
    if (providerName === undefined) return confirm(`¿Cambiar la descripción de este gasto con pagos registrados?\n\n${warning}`);
    return confirm(`¿Cambiar el proveedor de este gasto con pagos registrados?\n\n${expense.providerName || 'Sin proveedor'} → ${providerName}\n\n${warning}`
      + '\nLos archivos previos quedan en la fila y no se comparten con el nuevo proveedor.');
  };

  const updateAreaExpense = async (expenseId: string, updates: any, propagateFailure = false) => {
    if (!id) { if (propagateFailure) throw new Error('No se encontró el proyecto.'); return; }
    try {
      let currentExpense = areaExpenses.find(e => e.id === expenseId);
      if (!currentExpense) { if (propagateFailure) throw new Error('No se encontró el gasto.'); return; }
      if (!isProjectAdmin && typeof currentExpense.updatedAt?.isEqual === 'function' && !Number.isInteger(currentExpense.updatedAt.seconds)) {
        const { areaExpenses: fresh } = await readScopedProject(id);
        currentExpense = fresh.find(row => row.id === expenseId);
        if (!currentExpense) throw new Error('El gasto todavía no está disponible. Volvé a intentarlo.');
      }

      const hasPayments = currentExpense.paid === true || Boolean(currentExpense.paymentHistory?.length);
      const privilegedCorrection = isProjectAdmin && hasRecordedPayment(currentExpense);
      const paidProviderCorrection = (privilegedCorrection || hasPayments) && 'providerId' in updates && 'providerName' in updates;
      let confirmedPaidEdit = false;
      let submittedUpdates = updates;
      if (paidProviderCorrection) {
        if (getPendingProviderInviteLink(currentExpense)) throw new Error('PENDING_PROVIDER_INVITE');
        const chosenProvider = providers.find((provider) => provider.id === updates.providerId);
        if (!chosenProvider || providerDisplayName(chosenProvider) !== updates.providerName) {
          throw new Error('PROVIDER_CHANGED');
        }
        if (currentExpense.providerId === updates.providerId && currentExpense.providerName === updates.providerName) return;
        submittedUpdates = { providerId: updates.providerId, providerName: updates.providerName };
        confirmedPaidEdit = isProjectAdmin ? confirm(
          `¿Confirmás cambiar el proveedor de este gasto ya pagado?\n\n`
          + `Gasto: ${currentExpense.description || 'Sin descripción'}\n`
          + `Proveedor anterior: ${currentExpense.providerName || 'Sin proveedor'}\n`
          + `Proveedor nuevo: ${updates.providerName}\n`
          + `Importe del gasto: $${(Number(currentExpense.total) || 0).toLocaleString('es-AR')}\n`
          + `Pagos registrados: $${getPaymentTotal(currentExpense).toLocaleString('es-AR')}\n\n`
          + 'No se modificarán los pagos ni la caja. La corrección quedará registrada en la actividad del proyecto.'
        ) : confirmPaidExpenseDetails(currentExpense, updates.providerName);
        if (!confirmedPaidEdit) return;
      } else if (!isProjectAdmin && hasPayments && 'description' in updates && updates.description !== currentExpense.description) {
        confirmedPaidEdit = confirmPaidExpenseDetails(currentExpense);
        if (!confirmedPaidEdit) return;
      }

      const nextArea = submittedUpdates.area || currentExpense.area;
      const nextSubcategory = submittedUpdates.subcategory !== undefined ? submittedUpdates.subcategory : currentExpense.subcategory;
      if (!canEditAreaExpense(currentExpense) || !canEditAreaSubcategory(nextArea, nextSubcategory)) { if (propagateFailure) throw new Error('No tenés permiso para editar este gasto.'); return; }
      const nextTotal = submittedUpdates.total !== undefined ? Number(submittedUpdates.total) : Number(currentExpense.total) || 0;
      const budgetWarning = getAreaExpenseBudgetWarning(nextArea, currentExpense.shootShare ? expenseCost(currentExpense) : nextTotal, expenseId);
      if (!isProjectAdmin) {
        const saved = await editScopedAreaExpense(id, expenseId, currentExpense.updatedAt, submittedUpdates, confirmedPaidEdit);
        if (structureScope.current !== loadScope) return;
        setAreaExpenses(expenses => reconcileAreaExpenseSnapshot(expenses, expenses.map(e => e.id === expenseId ? saved : e)));
        if (budgetWarning) showExpenseConfirmation(budgetWarning, 'warning');
        return;
      }
      const docRef = doc(db, 'projects', id, 'areaExpenses', expenseId);
      const auditRef = paidProviderCorrection ? doc(collection(db, 'projects', id, 'activityLog')) : null;
      const amountAuditRef = doc(collection(db, 'projects', id, 'activityLog'));
      await runTransaction(db, async (transaction) => {
        const latestSnap = await transaction.get(docRef);
        if (!latestSnap.exists()) throw new Error('EXPENSE_MISSING');
        const latest = latestSnap.data();
        const nextUpdates = prepareExpenseEdit(latest, submittedUpdates, {
          isProjectAdmin, expectedUpdatedAt: currentExpense.updatedAt,
          confirmedPaidProviderCorrection: paidProviderCorrection,
        });
        const assignedUpdates = paidProviderCorrection
          ? nextUpdates
          : await cancelPendingProviderInviteIfAssigning(transaction, latest, nextUpdates);
        Object.assign(assignedUpdates, restrictedProviderBinding(assignedUpdates.providerId, canReadFullProviderCatalog, latest));
        if (isUnpaidAmountCorrection(latest, submittedUpdates, isProjectAdmin)) {
          transaction.set(amountAuditRef, {
            ...buildUnpaidAmountCorrectionAudit(latest, nextUpdates),
            collectionName: 'areaExpenses', itemId: expenseId,
            deletedBy: user?.uid || '', deletedByEmail: currentUserEmail,
            deletedByName: currentUserName, deletedByRole: currentProjectRole,
            createdAt: serverTimestamp(),
          });
          assignedUpdates.lastAmountCorrectionAuditId = amountAuditRef.id;
        }
        if (auditRef) {
          if (getPendingProviderInviteLink(latest)) throw new Error('PENDING_PROVIDER_INVITE');
          transaction.set(auditRef, {
            action: 'paid_provider_corrected',
            collectionName: 'areaExpenses',
            itemId: expenseId,
            previousProviderId: latest.providerId || '',
            previousProviderName: latest.providerName || '',
            providerId: assignedUpdates.providerId,
            providerName: assignedUpdates.providerName,
            amount: Number(latest.total) || 0,
            paymentCount: Array.isArray(latest.paymentHistory) ? latest.paymentHistory.length : 0,
            deletedBy: user?.uid || '',
            deletedByEmail: currentUserEmail,
            deletedByName: currentUserName,
            deletedByRole: currentProjectRole,
            createdAt: serverTimestamp(),
          });
        }
        transaction.update(docRef, {
          ...assignedUpdates,
          ...(auditRef ? { lastProviderCorrectionAuditId: auditRef.id } : {}),
          updatedAt: serverTimestamp(),
        });
      });
      const saved = await getDocFromServer(docRef);
      if (saved.exists()) setAreaExpenses(expenses => expenses.map(e => e.id === expenseId ? { id: e.id, ...saved.data() } as AreaExpense : e));
      if (paidProviderCorrection) showExpenseConfirmation(`Proveedor corregido a ${submittedUpdates.providerName}; pagos conservados.`);
      if (budgetWarning) showExpenseConfirmation(budgetWarning, 'warning');
    } catch (e) {
      console.error("Error updating area expense:", e);
      const detail = e instanceof Error ? e.message : '';
      const code = (e as { code?: string })?.code;
      const message = detail === 'PENDING_PROVIDER_INVITE'
        ? 'Esta fila tiene un enlace de alta asociado. Elegí «Desvincular enlace de alta» antes de corregir el proveedor.'
        : detail === 'PAID_EXPENSE_LOCKED' ? 'El gasto tiene un historial de pagos que bloquea esta edición.'
        : detail === 'EXPENSE_CHANGED' ? 'El gasto cambió. Revisá la versión actual de la fila y volvé a editarla.'
        : detail === 'EXPENSE_BELOW_PAYMENTS' ? 'El importe del gasto no puede quedar por debajo de lo ya pagado.'
        : code === 'functions/permission-denied' ? 'Tu cuenta no tiene permiso para editar esta fila.'
        : code === 'functions/failed-precondition' && detail ? detail
        : 'No se pudo guardar el cambio. Actualizá la fila y volvé a intentar.';
      if (propagateFailure) throw new Error(message);
      alert(message);
    }
  };

  const saveAreaExpenseDetails = (expenseId: string, updates: Record<string, unknown>) => updateAreaExpense(expenseId, updates, true);

  const selectScopedExpenseProvider = async (expense: AreaExpense, option: ScopedProviderOption) => {
    if (!id) throw new Error('No se encontró el proyecto.');
    if (expense.providerId === option.id && expense.providerName === option.name) return;
    const hasPayments = expense.paid === true || Boolean(expense.paymentHistory?.length);
    if (hasPayments && !confirmPaidExpenseDetails(expense, option.name)) return;
    const { expense: saved, provider } = await assignScopedExpenseProvider(id, expense.id, expense.updatedAt, option.id, hasPayments);
    setAreaExpenses(current => reconcileAreaExpenseSnapshot(current, current.map(row => row.id === saved.id ? saved : row)));
    showExpenseConfirmation(`Proveedor asignado: ${provider.name}`);
  };

  const getStoredAreaSubcategories = (area: string) => {
    const stored = project?.areaExpenseSubcategories;
    const list = stored && typeof stored === 'object' ? stored[area] : [];
    return Array.isArray(list) ? list.map(normalizeAreaExpenseSubcategory) : [];
  };

  const getAreaSubcategoryBudgetEntry = (area: string, subcategory: string) => {
    const key = areaSubcategoryKey(area, subcategory);
    const map = project?.areaExpenseSubcategoryBudgets && typeof project.areaExpenseSubcategoryBudgets === 'object'
      ? project.areaExpenseSubcategoryBudgets
      : {};
    const entry = map[key];
    if (typeof entry === 'number') {
      return { area, subcategory: cleanAreaExpenseSubcategory(subcategory), budget: entry, assignBudget: entry > 0, notes: '' };
    }
    if (entry && typeof entry === 'object') {
      return {
        area: entry.area || area,
        subcategory: entry.subcategory || cleanAreaExpenseSubcategory(subcategory),
        budget: Number(entry.budget) || 0,
        assignBudget: entry.budgetAssigned === false ? false : entry.budgetAssigned === true || Number(entry.budget) > 0,
        notes: entry.notes || '',
      };
    }
    return { area, subcategory: cleanAreaExpenseSubcategory(subcategory), budget: 0, assignBudget: false, notes: '' };
  };

  const changeAreaStructure = async (change: AreaStructureChange) => {
    if (!id) return;
    const scope = loadScope;
    await runAreaStructureChange({
      input: { ...change, action: 'reclassifyAreaExpenses', projectId: id, expectedRevision: Number(project?.budgetRevision) || 0 },
      attempts: areaStructureAttempts.current,
      call: async data => (await httpsCallable(getFunctions(auth.app, 'us-central1'), 'manageProviderFinance')(data)).data,
      applyCommitted: result => {
        if (structureScope.current !== scope) return true;
        const view = result?.view as AreaStructureView | undefined;
        if (!view?.project || !Array.isArray(view.expenses)) return false;
        const revision = Number(view.project.budgetRevision) || 0;
        if (revision >= structureRevision.current) {
          structureRevision.current = revision;
          setProject((current: any) => current ? { ...current, budgetRevision: revision,
            areaExpenseSubcategories: view.project.areaExpenseSubcategories, areaExpenseSubcategoryBudgets: view.project.areaExpenseSubcategoryBudgets } : current);
          setAreaExpenses(current => applyAreaLocations(current, view.expenses));
        }
        return true;
      },
      refresh: async () => {
        if (!isProjectAdmin) {
          const data = await readScopedProject(id);
          if (structureScope.current === scope) {
            setProject(data.project);
            setAreaExpenses(current => reconcileAreaExpenseSnapshot(current, data.areaExpenses));
          }
          return;
        }
        const [freshProject, freshExpenses] = await Promise.all([
          getDocFromServer(doc(db, 'projects', id)), getDocsFromServer(collection(db, 'projects', id, 'areaExpenses')),
        ]);
        if (structureScope.current !== scope) return;
        if (!freshProject.exists()) throw new Error('PROJECT_MISSING');
        const patch = liveAreaProjectPatch(freshProject.data());
        if (Number(patch.budgetRevision) >= structureRevision.current) { structureRevision.current = Number(patch.budgetRevision); setProject((current: any) => ({ ...current, ...patch })); }
        setAreaExpenses(current => reconcileAreaExpenseSnapshot(current, freshExpenses.docs.map(row => ({ ...row.data(), id: row.id } as AreaExpense))));
      },
      onRefreshError: () => { if (structureScope.current === scope) showExpenseConfirmation('El cambio se guardó. Esperando que se restablezca la actualización en vivo.', 'warning'); },
    });
  };

  const openAreaExpenseSubcategoryModal = (area: string, subcategory = '', editDefault = false) => {
    const cleanSubcategory = cleanAreaExpenseSubcategory(subcategory);
    if (isSavingAreaStructure || !(cleanSubcategory || editDefault
      ? canOrganizeSubcategory(area, cleanSubcategory)
      : canManageSubcategoryBudget(area))) return;
    const existingEntry = (cleanSubcategory || editDefault) ? getAreaSubcategoryBudgetEntry(area, cleanSubcategory) : null;
    setSubcategoryBudgetDraft({
      mode: cleanSubcategory || editDefault ? 'edit' : 'create',
      area,
      originalSubcategory: editDefault ? DEFAULT_AREA_EXPENSE_SUBCATEGORY : cleanSubcategory || undefined,
      name: editDefault ? DEFAULT_AREA_EXPENSE_SUBCATEGORY_LABEL : cleanSubcategory,
      assignBudget: existingEntry?.assignBudget || false,
      budget: existingEntry ? String(existingEntry.budget || '') : '',
      notes: existingEntry?.notes || '',
      originalBudgetVersion: areaGroupBudgetVersion(project?.areaExpenseSubcategoryBudgets?.[areaSubcategoryKey(area, cleanSubcategory)]),
    });
  };

  const saveAreaExpenseSubcategoryBudget = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!id || !subcategoryBudgetDraft) return;
    const area = subcategoryBudgetDraft.area;
    const managesBudget = canManageSubcategoryBudget(area);
    if (!managesBudget && !canOrganizeSubcategory(area, cleanAreaExpenseSubcategory(subcategoryBudgetDraft.originalSubcategory))) return;
    const name = cleanAreaExpenseSubcategory(subcategoryBudgetDraft.name);
    if (!name) {
      alert('Ingresá un nombre de subcategoria.');
      return;
    }

    const existing = getStoredAreaSubcategories(area);
    const editsDefaultSubcategory = subcategoryBudgetDraft.originalSubcategory === DEFAULT_AREA_EXPENSE_SUBCATEGORY;
    const original = editsDefaultSubcategory ? '' : cleanAreaExpenseSubcategory(subcategoryBudgetDraft.originalSubcategory);
    const isRename = editsDefaultSubcategory || Boolean(original && original !== name);
    if (!managesBudget && !isRename) { setSubcategoryBudgetDraft(null); return; }
    if ((!original || isRename) && existing.some((item) => item.toLowerCase() === name.toLowerCase() && item.toLowerCase() !== original.toLowerCase())) {
      alert('Esa subcategoria ya existe en esta area.');
      return;
    }

    const budget = subcategoryBudgetDraft.assignBudget
      ? Math.max(0, Number(subcategoryBudgetDraft.budget) || 0)
      : 0;
    const currentBudgetKey = original || editsDefaultSubcategory ? areaSubcategoryKey(area, original) : '';
    const categoryBudget = getCategoryBudget(project, budgetItems, area);
    const capacity = getSubcategoryBudgetCapacity(
      categoryBudget,
      project?.areaExpenseSubcategoryBudgets || {},
      area,
      currentBudgetKey,
    );
    if (managesBudget && subcategoryBudgetDraft.assignBudget && capacity.exceeds(budget)) {
      alert(`El presupuesto de las subcategorias no puede superar el de ${area}. Disponible para esta subcategoria: $${capacity.available.toLocaleString('es-AR')}.`);
      return;
    }
    const nextSubcategories = Array.from(new Set([
      ...existing.filter((item) => !original || item.toLowerCase() !== original.toLowerCase()),
      name,
    ]));
    const currentBudgetMap = project?.areaExpenseSubcategoryBudgets && typeof project.areaExpenseSubcategoryBudgets === 'object'
      ? { ...project.areaExpenseSubcategoryBudgets }
      : {};
    const nextBudgetMap = {
      ...currentBudgetMap,
      [areaSubcategoryKey(area, name)]: {
        area,
        subcategory: name,
        budget,
        budgetAssigned: subcategoryBudgetDraft.assignBudget,
        notes: subcategoryBudgetDraft.notes.trim(),
        updatedAt: new Date(),
        updatedByEmail: currentUserEmail,
        updatedByName: currentUserName,
      },
    };

    setIsSavingSubcategoryBudget(true);
    try {
      if (isRename) {
        await changeAreaStructure({ kind: 'subcategory', fromArea: area, fromSubcategory: original,
          targetArea: area, targetSubcategory: name,
          ...(managesBudget ? { budget: { assigned: subcategoryBudgetDraft.assignBudget, amount: budget, notes: subcategoryBudgetDraft.notes.trim(),
            expected: subcategoryBudgetDraft.originalBudgetVersion } } : {}) });
        setSubcategoryBudgetDraft(null);
        return;
      }
      if (!isProjectAdmin) {
        await changeAreaStructure({ kind: 'subcategoryBudget', fromArea: area, targetArea: area, fromSubcategory: name, targetSubcategory: name,
          budget: { assigned: subcategoryBudgetDraft.assignBudget, amount: budget, notes: subcategoryBudgetDraft.notes.trim(),
            expected: subcategoryBudgetDraft.originalBudgetVersion } });
        setSubcategoryBudgetDraft(null);
        return;
      }
      const projectRef = doc(db, 'projects', id);
      const [serverProject, serverBudgetItems] = await Promise.all([
        getDocFromServer(projectRef),
        getDocsFromServer(collection(db, 'projects', id, 'budgetItems')),
      ]);
      if (!serverProject.exists()) throw new Error('PROJECT_MISSING');
      const serverCategoryBudget = getCategoryBudget(serverProject.data(), serverBudgetItems.docs.map(item => item.data()), area);
      const serverCapacity = getSubcategoryBudgetCapacity(
        serverCategoryBudget,
        serverProject.data().areaExpenseSubcategoryBudgets || {},
        area,
        currentBudgetKey,
      );
      if (subcategoryBudgetDraft.assignBudget && serverCapacity.exceeds(budget)) {
        throw new Error('SUBCATEGORY_BUDGET_EXCEEDED');
      }
      if (subcategoryBudgetFingerprint(serverProject.data().areaExpenseSubcategoryBudgets || {})
        !== subcategoryBudgetFingerprint(project?.areaExpenseSubcategoryBudgets || {})
        || JSON.stringify(serverProject.data().areaExpenseSubcategories || {}) !== JSON.stringify(project?.areaExpenseSubcategories || {})) {
        throw new Error('SUBCATEGORIES_CHANGED');
      }
      await runTransaction(db, async (transaction) => {
        const currentProject = await transaction.get(projectRef);
        if (!currentProject.exists()
          || (Number(currentProject.data().budgetRevision) || 0) !== (Number(serverProject.data().budgetRevision) || 0)
          || subcategoryBudgetFingerprint(currentProject.data().areaExpenseSubcategoryBudgets || {})
            !== subcategoryBudgetFingerprint(serverProject.data().areaExpenseSubcategoryBudgets || {})) {
          throw new Error('SUBCATEGORIES_CHANGED');
        }
        transaction.update(projectRef, {
          areaExpenseSubcategories: { ...(project?.areaExpenseSubcategories || {}), [area]: nextSubcategories },
          areaExpenseSubcategoryBudgets: nextBudgetMap,
          updatedAt: serverTimestamp(),
        });
      });

      setProject((current: any) => current ? {
        ...current,
        areaExpenseSubcategories: {
          ...(current.areaExpenseSubcategories || {}),
          [area]: nextSubcategories,
        },
        areaExpenseSubcategoryBudgets: nextBudgetMap,
      } : current);
      setSubcategoryBudgetDraft(null);
    } catch (error) {
      console.error('Error saving area expense subcategory:', error);
      alert(error instanceof Error && error.message === 'SUBCATEGORY_BUDGET_EXCEEDED'
        ? `El presupuesto disponible de ${area} cambió. Actualizá la página y revisá el importe antes de guardar.`
        : error instanceof Error && error.message === 'SUBCATEGORIES_CHANGED'
          ? 'El presupuesto o las subcategorias cambiaron. Actualizá la página y revisá los importes antes de guardar.'
          : areaStructureErrorMessage(error));
    } finally {
      setIsSavingSubcategoryBudget(false);
    }
  };

  const deleteAreaExpenseSubcategoryBudget = async () => {
    if (!id || !subcategoryBudgetDraft || subcategoryBudgetDraft.mode !== 'edit') return;
    const area = subcategoryBudgetDraft.area;
    if (!canManageSubcategoryBudget(area)) return;
    const subcategory = cleanAreaExpenseSubcategory(subcategoryBudgetDraft.originalSubcategory || subcategoryBudgetDraft.name);
    if (!subcategory) return;

    const affectedExpenses = areaExpenses.filter((expense) => (
      expense.area === area && cleanAreaExpenseSubcategory(expense.subcategory) === subcategory
    ));
    const firstConfirmation = confirm(
      `Eliminar la subcategoria "${subcategory}" de ${area}?\n\n` +
      `Sus ${affectedExpenses.length} gastos no se borran: quedaran en "Subcategoria".`
    );
    if (!firstConfirmation) return;
    const secondConfirmation = confirm(
      `Confirmacion final: queres eliminar "${subcategory}"?\n\n` +
      'Tambien se quitaran los permisos asignados a esta subcategoria.'
    );
    if (!secondConfirmation) return;
    if (!isProjectAdmin) {
      setIsSavingSubcategoryBudget(true);
      try {
        await changeAreaStructure({ kind: 'deleteSubcategory', fromArea: area, targetArea: area, fromSubcategory: subcategory, targetSubcategory: '' });
        setSubcategoryBudgetDraft(null);
      } catch (error) { alert(areaStructureErrorMessage(error)); }
      finally { setIsSavingSubcategoryBudget(false); }
      return;
    }

    const existing = getStoredAreaSubcategories(area);
    const nextSubcategories = existing.filter((item) => item.toLowerCase() !== subcategory.toLowerCase());
    const currentBudgetMap = project?.areaExpenseSubcategoryBudgets && typeof project.areaExpenseSubcategoryBudgets === 'object'
      ? { ...project.areaExpenseSubcategoryBudgets }
      : {};
    delete currentBudgetMap[areaSubcategoryKey(area, subcategory)];
    const permissionKey = areaSubcategoryKey(area, subcategory);
    const collaboratorsToUpdate = collaborators.filter((col) => (safeArray(col.allowedSubcategories).includes(permissionKey) || safeArray(col.excludedSubcategories).includes(permissionKey)));

    setIsSavingSubcategoryBudget(true);
    try {
      if (affectedExpenses.length > 450) throw new Error('TOO_MANY_EXPENSES');
      await runTransaction(db, async (transaction) => {
        const refs = affectedExpenses.map((expense) => doc(db, 'projects', id, 'areaExpenses', expense.id));
        const snapshots = await Promise.all(refs.map((expenseRef) => transaction.get(expenseRef)));
        snapshots.forEach((snapshot, index) => {
          if (!snapshot.exists() || hasRecordedPayment(snapshot.data())
            || !sameExpenseVersion(snapshot.data().updatedAt, affectedExpenses[index].updatedAt)
            || !samePaymentTarget(snapshot.data(), affectedExpenses[index])) throw new Error('EXPENSE_CHANGED');
        });
        transaction.update(doc(db, 'projects', id), {
          areaExpenseSubcategories: { ...(project?.areaExpenseSubcategories || {}), [area]: nextSubcategories },
          areaExpenseSubcategoryBudgets: currentBudgetMap,
          updatedAt: serverTimestamp(),
        });
        refs.forEach((expenseRef) => transaction.update(expenseRef, { subcategory: '', updatedAt: serverTimestamp() }));
        collaboratorsToUpdate.forEach((col) => transaction.update(
          doc(db, 'projects', id, 'collaborators', normalizeEmail(col.email)),
          {
            allowedSubcategories: safeArray(col.allowedSubcategories).filter((key) => key !== permissionKey),
            excludedSubcategories: safeArray(col.excludedSubcategories).filter((key) => key !== permissionKey),
            updatedAt: serverTimestamp(),
          },
        ));
      });

      setProject((current: any) => current ? {
        ...current,
        areaExpenseSubcategories: {
          ...(current.areaExpenseSubcategories || {}),
          [area]: nextSubcategories,
        },
        areaExpenseSubcategoryBudgets: currentBudgetMap,
      } : current);
      if (affectedExpenses.length > 0) {
        setAreaExpenses((current) => current.map((expense) => (
          expense.area === area && cleanAreaExpenseSubcategory(expense.subcategory) === subcategory
            ? { ...expense, subcategory: '' }
            : expense
        )));
      }
      if (collaboratorsToUpdate.length > 0) {
        setCollaborators((current) => current.map((col) => (
          (safeArray(col.allowedSubcategories).includes(permissionKey) || safeArray(col.excludedSubcategories).includes(permissionKey))
            ? {
                ...col,
                allowedSubcategories: safeArray(col.allowedSubcategories).filter((key) => key !== permissionKey),
                excludedSubcategories: safeArray(col.excludedSubcategories).filter((key) => key !== permissionKey),
                updatedAt: new Date(),
              }
            : col
        )));
      }
      setSubcategoryBudgetDraft(null);
    } catch (error) {
      console.error('Error deleting area expense subcategory:', error);
      alert('No se pudo eliminar la subcategoria.');
    } finally {
      setIsSavingSubcategoryBudget(false);
    }
  };

  const moveAreaExpense = async (expense: AreaExpense, nextArea: string, nextSubcategory: string, beforeExpenseId?: string) => {
    if (!id || !expense?.id || beforeExpenseId === expense.id || isSavingAreaStructure) return false;
    const sourceArea = expense.area, sourceSubcategory = cleanAreaExpenseSubcategory(expense.subcategory);
    const targetArea = nextArea || sourceArea, targetSubcategory = cleanAreaExpenseSubcategory(nextSubcategory);
    if (!canEditAreaExpense(expense) || !canEditAreaSubcategory(targetArea, targetSubcategory)) return false;
    const budgetWarning = getAreaExpenseBudgetWarning(targetArea, Number(expense.total) || 0, expense.id);
    const scope = loadScope;
    setIsSavingAreaStructure(true);
    setAreaExpenseSort('manual');
    setCollapsedCategories(current => ({ ...current, [targetArea]: false }));
    setCollapsedAreaSubcategories(current => ({ ...current, [`${targetArea}__${targetSubcategory}`]: false }));
    setSelectedAreaTabs(current => revealMovedExpenseArea(current, targetArea));
    setPendingAreaMove({ scope: loadScope, changes: optimisticAreaExpenseMove(areaExpenses, { kind: 'expense', itemId: expense.id,
      fromArea: sourceArea, fromSubcategory: sourceSubcategory, targetArea, targetSubcategory, ...(beforeExpenseId ? { beforeExpenseId } : {}) }) });
    try {
      await changeAreaStructure({ kind: 'expense', itemId: expense.id, fromArea: sourceArea, fromSubcategory: sourceSubcategory,
        targetArea, targetSubcategory, ...(beforeExpenseId ? { beforeExpenseId } : {}) });
      if (structureScope.current !== scope) return false;
      if (budgetWarning && (sourceArea !== targetArea || sourceSubcategory !== targetSubcategory)) showExpenseConfirmation(budgetWarning, 'warning');
      return true;
    } catch (error) {
      console.error('Error moving area expense:', error);
      if (structureScope.current === scope) alert(areaStructureErrorMessage(error));
      return false;
    } finally {
      if (structureScope.current === scope) { setPendingAreaMove(null); setIsSavingAreaStructure(false); }
    }
  };

  // Mismo comportamiento que Presu Ppal: la fila se arrastra desde el grip y se
  // suelta sobre otra subcategoría, otra área o una posición puntual.
  const onAreaExpenseDragEnd = async (result: any) => {
    const { destination, draggableId } = result || {};
    if (areaFiltering || !destination || !id) return;
    const target = parseAreaExpenseDroppableId(destination.droppableId);
    const expense = areaExpenses.find((item) => item.id === draggableId);
    if (!target || !expense || !canEditAreaExpense(expense)) return;
    if (!canEditAreaSubcategory(target.area, target.subcategory)) return;

    const targetExpenses = target.appendOnly
      ? []
      : areaDashboardRows
        .find((row) => row.area === target.area)
        ?.subcategoryGroups
        .find((group) => cleanAreaExpenseSubcategory(group.subcategory) === target.subcategory)
        ?.expenses || [];
    const remainingExpenses = targetExpenses.filter((item) => item.id !== expense.id);
    const beforeExpenseId = remainingExpenses[destination.index]?.id;

    setAreaExpenseSort('manual');
    await moveAreaExpense(expense, target.area, target.subcategory, beforeExpenseId);
  };

  const updateScheduledPaymentDate = async (item: any, collectionName: PaymentCollection, paymentDate: string) => {
    if (!item?.id) return;
    if (collectionName === 'budgetItems' && activeAreas.includes(item.area)) return;
    if (!canEditPaymentDateForItem(item, collectionName)) return;

    const currentDate = toDateInputValue(item.paymentDate);
    if (currentDate === paymentDate) return;

    try {
      await updateDoc(doc(db, 'projects', id!, collectionName, item.id), {
        paymentDate,
        updatedAt: serverTimestamp(),
      });

      if (collectionName === 'budgetItems') {
        setBudgetItems(items => items.map(current => current.id === item.id ? { ...current, paymentDate } : current));
      } else {
        setAreaExpenses(items => items.map(current => current.id === item.id ? { ...current, paymentDate } : current));
      }
    } catch (error) {
      console.error('Error updating payment date:', error);
    }
  };

  const renderPaymentScheduleCell = (item: any, collectionName: PaymentCollection, disabled: boolean) => (
    <PaymentDatePicker
      value={item.paymentDate}
      disabled={disabled}
      shootingDate={getShootingEndDate(project)}
      onChange={(nextDate) => updateScheduledPaymentDate(item, collectionName, nextDate)}
    />
  );

  const renderPaymentLeadTimeCell = (item: any) => (
    <div className={cn(
      "text-[10px] font-medium text-center px-1 py-1 rounded border",
      item.paymentDate ? "bg-slate-50 border-slate-100 text-slate-600" : "bg-white border-slate-100 text-slate-300"
    )}>
      {getPaymentLeadTimeLabel(item.paymentDate, getShootingEndDate(project))}
    </div>
  );

  const canManageItemFiles = (item: any, collectionName: PaymentCollection) => (
    !isInternalBudgetEstimate(item) && (collectionName === 'budgetItems'
      ? Boolean(isProjectAdmin && !activeAreas.includes(item?.area))
      : canUploadAreaFiles(item?.area, item?.subcategory))
  );

  const updateItemCollectionState = (collectionName: PaymentCollection, itemId: string, updates: any) => {
    if (collectionName === 'budgetItems') {
      setBudgetItems((current) => current.map((item) => item.id === itemId ? { ...item, ...updates } : item));
    } else {
      setAreaExpenses((current) => current.map((item) => item.id === itemId ? { ...item, ...updates } : item));
    }
  };

  const deleteAreaExpense = async (expenseId: string) => {
    if (areaDeletionPending.current) return;
    const currentExpense = areaExpenses.find(e => e.id === expenseId);
    if (!id || !currentExpense || !canDeleteAreaExpense(currentExpense)) {
      if (currentExpense) alert('Esta fila tiene pagos registrados o no tenés permiso para eliminarla.');
      return;
    }
    areaDeletionPending.current = true;
    const deletionScope = loadScope;
    try {
      const deleted = await deleteUnpaidExpenseWithConfirmation({ projectId: id, itemId: expenseId, request: providerFinanceRequest,
        confirm, isCurrent: () => areaDeletionScope.current === deletionScope });
      if (!deleted) return;
      setAreaExpenses(items => items.filter(e => e.id !== expenseId));
      showExpenseConfirmation('Gasto eliminado.');
    } catch (e) {
      console.error("Error deleting area expense:", e);
      if (areaDeletionScope.current === deletionScope) alert(unpaidExpenseDeletionErrorMessage(e));
    } finally { areaDeletionPending.current = false; }
  };

  const uploadInvoiceForExpense = async (expense: any, file?: File | null, collectionName: PaymentCollection = 'areaExpenses', reviewOnly = false) => {
    if (!id || !file || !canManageItemFiles(expense, collectionName)) return;

    const fileError = validateInvoiceFile(file);
    if (fileError) {
      alert(fileError);
      return;
    }

    const uploadKey = `${collectionName}-${expense.id}`;
    setUploadingInvoices(prev => ({ ...prev, [uploadKey]: true }));
    let fileUploaded = false;

    try {
      const areaFolder = sanitizeFileName(expense.area || 'sin-area') || 'sin-area';
      const invoiceId = globalThis.crypto?.randomUUID?.() || generateInvoiceUploadToken();
      const fileName = buildInvoiceFileName({
        ...expense,
        __invoiceDocumentId: invoiceId,
        __invoiceFileExtension: getInvoiceFileExtension(file),
      });
      const path = `projects/${id}/areas/${areaFolder}/facturas/${fileName}`;
      const storageRef = ref(storage, path);
      const contentType = getInvoiceContentType(file);
      const uploadAccessScope = isGlobalAdmin
        ? 'global_admin'
        : isOwner
          ? 'project_owner'
          : isProjectAdmin
            ? 'project_admin'
            : 'area_editor';

      const uploaded = await uploadBytes(storageRef, file, {
        contentType,
        customMetadata: {
          expenseLifecycle: 'exclusive-v1',
          projectId: id,
          expenseId: expense.id,
          collectionName,
          uploadAccessScope,
          invoiceReaderUpload: 'v1',
          ...(reviewOnly ? { invoiceReaderReviewOnly: 'true' } : {}),
          area: expense.area || '',
          areaFolder,
          originalFileName: file.name,
          uploaderUid: user?.uid || '',
          uploadedBy: user?.email || user?.uid || 'unknown',
        },
      });
      fileUploaded = true;

      if (!isProjectAdmin) {
        const result = await providerFinanceRequest({ action: 'attachScopedAreaExpenseFile', projectId: id, itemId: expense.id,
          kind: 'invoice', fileId: invoiceId, path }) as { expense: AreaExpense };
        setAreaExpenses(expenses => expenses.map(e => e.id === expense.id ? result.expense : e));
        return;
      }

      const url = projectAttachmentLink(id, collectionName, expense.id, 'invoices', invoiceId);
      const invoice = {
        id: invoiceId,
        storageGeneration: uploaded.metadata.generation,
        fileName,
        originalFileName: file.name,
        url,
        path,
        contentType,
        size: file.size,
        uploadedAt: Timestamp.now(),
        uploadedBy: user?.email || user?.uid || '',
      };

      const expenseRef = doc(db, 'projects', id, collectionName, expense.id);
      let nextInvoices: ExpenseInvoiceDocument[] = [];
      await runTransaction(db, async (transaction) => {
        const expenseSnapshot = await transaction.get(expenseRef);
        if (!expenseSnapshot.exists()) throw new Error('La fila de gasto ya no existe.');
        const expenseData = expenseSnapshot.data();
        const storedInvoices = Array.isArray(expenseData.invoices) ? expenseData.invoices : [];
        const nextStoredInvoices = [...storedInvoices, invoice];
        nextInvoices = getExpenseInvoices({ invoice: expenseData.invoice, invoices: nextStoredInvoices });
        transaction.update(expenseRef, {
          ...(!expenseData.invoice?.url && storedInvoices.length === 0 ? { invoice } : {}),
          invoices: nextStoredInvoices,
          invoiceStatus: 'pendiente',
          updatedAt: serverTimestamp(),
        });
      });

      updateItemCollectionState(collectionName, expense.id, {
        invoice: nextInvoices[0],
        invoices: nextInvoices,
        invoiceStatus: 'pendiente',
      });
    } catch (error: any) {
      console.error('Error uploading invoice:', error);
      if (error?.code === 'storage/unauthorized') {
        alert(fileUploaded
          ? 'La factura se subió, pero Firebase Storage no permitió leerla para vincularla a la fila. Avisá a un administrador con el nombre del archivo para evitar duplicados.'
          : 'Firebase Storage rechazó la factura por permisos. No se adjuntó a la fila. Avisá a un administrador para que revise las reglas de Storage.');
      } else if (error?.code === 'permission-denied') {
        alert('La factura se subió, pero Firestore no permitió vincularla a la fila. Avisá a un administrador con el nombre del archivo para evitar duplicados.');
      } else {
        alert(`No se pudo completar la carga de la factura${fileUploaded ? ' después de subir el archivo; verificá antes de reintentar para evitar duplicados' : ''}: ${error?.message || 'error desconocido'}`);
      }
    } finally {
      setUploadingInvoices(prev => ({ ...prev, [uploadKey]: false }));
    }
  };

  const removeInvoiceFromExpense = async (expense: any, invoiceToRemove: ExpenseInvoiceDocument, collectionName: PaymentCollection = 'areaExpenses') => {
    if (!id || !invoiceToRemove || !isProjectAdmin) return;
    const invoiceLabel = invoiceToRemove.originalFileName || invoiceToRemove.fileName || 'esta factura';
    if (!confirm(`¿Quitar "${invoiceLabel}" de este gasto?`)) return;

    const uploadKey = `${collectionName}-${expense.id}`;
    setUploadingInvoices(prev => ({ ...prev, [uploadKey]: true }));

    try {
      const expenseRef = doc(db, 'projects', id, collectionName, expense.id);
      let remainingInvoices: ExpenseInvoiceDocument[] = [];
      await runTransaction(db, async (transaction) => {
        const expenseSnapshot = await transaction.get(expenseRef);
        if (!expenseSnapshot.exists()) throw new Error('La fila de gasto ya no existe.');
        const latest = expenseSnapshot.data();
        const invoiceKey = getInvoiceDocumentKey(invoiceToRemove);
        const invoices = getExpenseInvoices(latest);
        const current = invoices.find(file => getInvoiceDocumentKey(file) === invoiceKey);
        const duplicate = Array.isArray(latest.invoices) && latest.invoices.filter((file: ExpenseInvoiceDocument) =>
          getInvoiceDocumentKey(file) === invoiceKey).length > 1;
        if (!invoiceKey || !current || duplicate || current.path !== invoiceToRemove.path ||
          current.storageGeneration !== invoiceToRemove.storageGeneration ||
          (latest.invoice && latest.invoices?.some((file: ExpenseInvoiceDocument) =>
            getInvoiceDocumentKey(file) === getInvoiceDocumentKey(latest.invoice) && file.path !== latest.invoice.path)))
          throw new Error('La factura cambió. Revisá la fila.');
        const history = latest.paymentHistory;
        if (current.path && Array.isArray(history) && history.some(payment => payment?.directInvoicePath === current.path))
          throw new Error('Esta factura respalda un pago registrado.');
        remainingInvoices = invoices.filter(invoice => getInvoiceDocumentKey(invoice) !== invoiceKey);
        transaction.update(expenseRef, {
          invoice: remainingInvoices[0] || null,
          invoices: remainingInvoices,
          invoiceStatus: remainingInvoices.length > 0 ? 'pendiente' : null,
          updatedAt: serverTimestamp(),
        });
      });


      updateItemCollectionState(collectionName, expense.id, {
        invoice: remainingInvoices[0] || null,
        invoices: remainingInvoices,
        invoiceStatus: remainingInvoices.length > 0 ? 'pendiente' : null,
      });
    } catch (error: any) {
      console.error('Error removing invoice:', error);
      handleFirestoreError(error, 'update', `projects/${id}/${collectionName}/${expense.id}`);
    } finally {
      setUploadingInvoices(prev => ({ ...prev, [uploadKey]: false }));
    }
  };

  const removeSharedInvoiceFile = async (expense: any, recordId: string, collectionName: PaymentCollection) => {
    if (!id || !isProjectAdmin || !confirm('¿Quitar esta factura de este gasto?')) return;
    const loadingKey = `${collectionName}-${expense.id}`;
    setUploadingInvoices(prev => ({ ...prev, [loadingKey]: true }));
    try {
      const result = await providerFinanceRequest({ action: 'removeExpenseInvoiceFile', projectId: id, collectionName, itemId: expense.id, recordId }) as { sharedInvoices: any[] };
      updateItemCollectionState(collectionName, expense.id, { sharedInvoices: result.sharedInvoices });
    } catch (error: any) {
      alert(error?.message || 'No se pudo quitar la factura. Actualizá la página y reintentá.');
    } finally { setUploadingInvoices(prev => ({ ...prev, [loadingKey]: false })); }
  };

  const createInvoiceUploadLink = async (expense: any, collectionName: PaymentCollection = 'areaExpenses') => {
    if (!id || !canManageItemFiles(expense, collectionName)) return;
    if (!expense.providerId || !expense.providerName) {
      alert('Asigná un proveedor a la fila antes de generar el link de factura.');
      return;
    }
    const loadingKey = `${collectionName}-${expense.id}`;
    setGeneratingInvoiceLinks(prev => ({ ...prev, [loadingKey]: true }));
    try {
      const token = generateInvoiceUploadToken();
      const link = getPublicInvoiceUploadLink(token);
      await setDoc(doc(db, 'invoiceUploadInvites', token), {
        token,
        projectId: id,
        projectName: project?.name || '',
        expenseId: expense.id,
        collectionName,
        area: expense.area || '',
        subcategory: cleanAreaExpenseSubcategory(expense.subcategory),
        providerId: expense.providerId || '',
        providerName: expense.providerName || '',
        description: expense.description || '',
        status: 'pending',
        used: false,
        createdBy: user?.uid || '',
        createdByEmail: currentUserEmail,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await navigator.clipboard?.writeText(link);
      alert(`Link para cargar factura copiado al portapapeles:\n\n${link}`);
    } catch (error) {
      console.error('Error creating invoice upload link:', error);
      alert('No se pudo generar el link para cargar factura.');
    } finally {
      setGeneratingInvoiceLinks(prev => ({ ...prev, [loadingKey]: false }));
    }
  };

  const detachProviderInviteForItem = async (item: any, collectionName: PaymentCollection) => {
    if (!id || !isProjectAdmin || !item?.providerInviteLink?.token || !window.confirm(DETACH_PROVIDER_INVITE_CONFIRMATION)) return false;
    try {
      await providerFinanceRequest({
        action: 'detachProviderInvite', projectId: id, collectionName, itemId: item.id, inviteToken: item.providerInviteLink.token,
      });
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'No se pudo desvincular el enlace. Actualizá la fila y reintentá.');
      return false;
    }
    showExpenseConfirmation('Enlace desvinculado del gasto.');
    return true;
  };

  const createProviderInviteForItem = async (item: any, collectionName: PaymentCollection) => {
    if (!id || !item?.id) return false;

    // Las filas que llegan desde búsquedas y ordenamientos son vistas derivadas.
    // Volvemos a la colección original para no crear links con una copia obsoleta.
    const currentItem = (collectionName === 'budgetItems' ? budgetItems : areaExpenses)
      .find((candidate) => candidate.id === item.id);
    if (!currentItem) {
      alert('No se encontró la fila de gasto. Actualizá la pantalla e intentá nuevamente.');
      return false;
    }
    if (!canManagePaymentForItem(currentItem, collectionName)) {
      alert('No tenés permisos para generar un link de alta de proveedor en esta fila.');
      return false;
    }
    const provisional = !!currentItem.providerId && expenseNeedsProviderRegistration(currentItem, providers, registrationEvidence);
    if ((currentItem.providerId || currentItem.providerName) && !provisional) {
      alert('Esta fila ya tiene un proveedor asignado.');
      return false;
    }

    const copyInviteLink = async (inviteLink: string) => {
      try {
        if (!navigator.clipboard?.writeText) return false;
        await navigator.clipboard.writeText(inviteLink);
        return true;
      } catch (error) {
        console.warn('Could not copy provider invite link:', error);
        return false;
      }
    };

    const existingInvite = provisional ? null : getPendingProviderInviteLink(currentItem);
    if (existingInvite?.link || existingInvite?.token) {
      const existingLink = existingInvite.link || getPublicProviderInviteLink(existingInvite.token);
      const copied = await copyInviteLink(existingLink);
      alert(`${copied ? 'Link de alta de proveedor pendiente copiado al portapapeles:' : 'Este es el link de alta de proveedor pendiente:'}\n\n${existingLink}`);
      return true;
    }

    const days = 7;
    const token = generateInvoiceUploadToken();
    const link = getPublicProviderInviteLink(token);
    const loadingKey = `${collectionName}-${currentItem.id}`;
    const expiresAt = Timestamp.fromDate(buildLinkedProviderInviteExpiration(days));

    setGeneratingProviderInviteLinks(prev => ({ ...prev, [loadingKey]: true }));
    try {
      const providerInviteRef = doc(db, 'providerInvites', token);
      const expenseRef = doc(db, 'projects', id, collectionName, currentItem.id);
      const batch = writeBatch(db);

      batch.set(providerInviteRef, {
        token,
        status: 'pending',
        used: false,
        mode: 'single_use',
        projectId: id,
        projectName: project?.name || '',
        collectionName,
        expenseId: currentItem.id,
        ...(provisional ? { provisionalProviderId: currentItem.providerId } : {}),
        area: currentItem.area || '',
        subcategory: cleanAreaExpenseSubcategory(collectionName === 'areaExpenses' ? (currentItem as AreaExpense).subcategory : ''),
        description: currentItem.description || '',
        expiresAt,
        expiresInDays: days,
        createdBy: user?.uid || '',
        createdByEmail: currentUserEmail,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const providerInviteLink = {
        token,
        link,
        status: 'pending',
        createdBy: user?.uid || '',
        createdByEmail: currentUserEmail,
        createdAt: new Date(),
        expiresAt: expiresAt.toDate(),
      };

      if (!provisional) batch.update(expenseRef, {
        providerInviteLink: {
          ...providerInviteLink,
          createdAt: serverTimestamp(),
          expiresAt,
        },
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      if (!provisional) updateItemCollectionState(collectionName, currentItem.id, { providerInviteLink });

      const copied = await copyInviteLink(link);
      alert(`${copied ? 'Link de alta de proveedor creado y copiado al portapapeles:' : 'Link de alta de proveedor creado:'}\n\n${link}\n\nEs de un solo uso y vence en ${days} días. ${provisional ? 'Completará la ficha provisoria sin cambiar sus gastos ni pagos.' : 'El alta quedará asignada a este gasto.'}`);
      return true;
    } catch (error) {
      console.error('Error creating provider invite for item:', error);
      alert('No se pudo generar el link de alta de proveedor.');
      return false;
    } finally {
      setGeneratingProviderInviteLinks(prev => ({ ...prev, [loadingKey]: false }));
    }
  };

  const uploadOtherReceiptForExpense = async (expense: any, file?: File | null, collectionName: PaymentCollection = 'areaExpenses') => {
    if (!id || !file || !canManageItemFiles(expense, collectionName)) return;

    const fileError = validateProjectDocumentFile(file);
    if (fileError) {
      alert(fileError);
      return;
    }

    const uploadKey = `other-${collectionName}-${expense.id}`;
    setUploadingInvoices(prev => ({ ...prev, [uploadKey]: true }));

    try {
      const receiptId = Math.random().toString(36).slice(2, 11);
      const fileName = buildOtherReceiptFileName(expense, file, receiptId);
      const path = `projects/${id}/${collectionName}/${expense.id}/comprobantes/${fileName}`;
      const storageRef = ref(storage, path);
      const uploadedByRole = currentProjectRole;

      const uploaded = await uploadBytes(storageRef, file, {
        contentType: file.type,
        customMetadata: {
          expenseLifecycle: 'exclusive-v1',
          projectId: id,
          expenseId: expense.id,
          itemId: expense.id,
          // Es un comprobante de la fila (por ejemplo una retención), no de un pago individual.
          paymentId: '',
          collectionName,
          uploadAccessScope: isGlobalAdmin ? 'global_admin'
            : isOwner ? 'project_owner' : isProjectAdmin ? 'project_admin' : 'area_editor',
          area: expense.area || '',
          originalFileName: file.name,
          uploaderUid: user?.uid || '',
          uploadedBy: user?.email || user?.uid || 'unknown',
          uploadedByRole,
        },
      });

      if (!isProjectAdmin) {
        const result = await providerFinanceRequest({ action: 'attachScopedAreaExpenseFile', projectId: id, itemId: expense.id,
          kind: 'other', fileId: receiptId, path }) as { expense: AreaExpense };
        setAreaExpenses(expenses => expenses.map(e => e.id === expense.id ? result.expense : e));
        return;
      }
      const url = projectAttachmentLink(id, collectionName, expense.id, 'other', receiptId);
      const receipt = {
        id: receiptId,
        storageGeneration: uploaded.metadata.generation,
        fileName,
        originalFileName: file.name,
        url,
        path,
        contentType: file.type,
        size: file.size,
        uploadedAt: Timestamp.now(),
        uploadedBy: user?.email || user?.uid || '',
        uploadedByEmail: currentUserEmail,
        uploadedByName: currentUserName,
        uploadedByRole,
      };
      const expenseRef = doc(db, 'projects', id, collectionName, expense.id);
      const nextReceipts = await runTransaction(db, async transaction => {
        const stored = (await transaction.get(expenseRef)).data();
        if (!stored) throw Error('La fila de gasto ya no existe.');
        const entries = [...(Array.isArray(stored.otherReceipts) ? stored.otherReceipts : []), receipt];
        transaction.update(expenseRef, { otherReceipts: entries, updatedAt: serverTimestamp() });
        return entries;
      });

      updateItemCollectionState(collectionName, expense.id, {
        otherReceipts: nextReceipts.map((entry) => entry.id === receiptId ? { ...entry, uploadedAt: new Date() } : entry),
      });
    } catch (error: any) {
      console.error('Error uploading other receipt:', error);
      alert('No se pudo subir el comprobante.');
    } finally {
      setUploadingInvoices(prev => ({ ...prev, [uploadKey]: false }));
    }
  };

  const removeOtherReceiptFromExpense = async (expense: any, receipt: any, collectionName: PaymentCollection = 'areaExpenses') => {
    if (!id || !receipt || !canDeleteOtherReceipt(receipt)) return;
    if (!confirm('¿Quitar este comprobante de la rendición?')) return;

    const uploadKey = `other-${collectionName}-${expense.id}`;
    setUploadingInvoices(prev => ({ ...prev, [uploadKey]: true }));

    try {
      const row = doc(db, 'projects', id, collectionName, expense.id);
      const nextReceipts = await runTransaction(db, async tx => {
        const snapshot = await tx.get(row);
        const stored = snapshot.data()?.otherReceipts;
        const receipts: any[] = Array.isArray(stored) ? stored : [];
        const matches = receipts.filter(file => receipt?.id && file?.id === receipt.id);
        const current = matches.length === 1 ? matches[0] : null;
        if (!snapshot.exists() || !current || current.path !== receipt.path || current.storageGeneration !== receipt.storageGeneration || !canDeleteOtherReceipt(current))
          throw new Error('El comprobante cambió. Revisá la fila.');
        const remaining = receipts.filter(file => file.id !== receipt.id);
        tx.update(row, { otherReceipts: remaining, updatedAt: serverTimestamp() });
        return remaining;
      });

      updateItemCollectionState(collectionName, expense.id, { otherReceipts: nextReceipts });
    } catch (error: any) {
      console.error('Error removing other receipt:', error);
      handleFirestoreError(error, 'update', `projects/${id}/${collectionName}/${expense.id}`);
    } finally {
      setUploadingInvoices(prev => ({ ...prev, [uploadKey]: false }));
    }
  };

  const uploadProjectDocument = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!id || !canUploadProjectDocuments) return;

    const formData = new FormData(event.currentTarget);
    const file = formData.get('file') as File | null;
    const fileError = validateProjectDocumentFile(file);
    if (fileError) {
      alert(fileError);
      return;
    }

    const family = String(formData.get('family') || 'contratos');
    if (family !== 'contratos' && family !== 'seguros') {
      alert('Elegí Contratos o Seguros para cargar el documento.');
      return;
    }
    const subtype = String(formData.get('subtype') || 'Otro');
    const providerId = String(formData.get('providerId') || '');
    const provider = providers.find((item) => item.id === providerId);
    const area = String(formData.get('area') || '');
    const title = String(formData.get('title') || '').trim() || subtype;
    const expirationDate = String(formData.get('expirationDate') || '');
    const notes = String(formData.get('notes') || '').trim();
    const docRef = doc(collection(db, 'projects', id, 'projectDocuments'));
    const cleanBase = sanitizeFileName(file!.name.replace(/\.[^.]+$/, '') || title).slice(0, 80) || 'documento';
    const extension = file!.name.includes('.') ? file!.name.split('.').pop() : 'pdf';
    const fileName = `${family}-${docRef.id}-${cleanBase}.${extension}`;
    const path = `projects/${id}/documents/${docRef.id}/${fileName}`;

    setIsUploadingProjectDocument(true);
    try {
      const storageRef = ref(storage, path);
      await uploadBytes(storageRef, file!, {
        contentType: file!.type,
        customMetadata: {
          projectId: id,
          family,
          subtype,
          uploadedBy: currentUserEmail,
        },
      });
      const url = projectAttachmentLink(id, 'projectDocuments', docRef.id, 'document');
      const payload = {
        family,
        type: subtype,
        subtype,
        title,
        providerId,
        providerName: provider ? providerDisplayName(provider) : '',
        area,
        expirationDate,
        notes,
        fileName,
        originalFileName: file!.name,
        url,
        path,
        contentType: file!.type,
        size: file!.size,
        source: 'Carga manual',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        uploadedBy: user?.email || '',
      };

      if (isProjectAdmin) await setDoc(docRef, payload);
      else await providerFinanceRequest({ action: 'projectCreateDocument', projectId: id, itemId: docRef.id,
        document: { ...payload, createdAt: undefined, updatedAt: undefined } });
      if (!isProjectAdmin) setManualProjectDocuments(current => [{ id: docRef.id, ...payload, createdAt: new Date(), updatedAt: new Date() }, ...current.filter(d => d.id !== docRef.id)]);
      setDocumentCategoryFilter(family);
      setDocumentSearch('');
      setShowDocumentUploadModal(false);
    } catch (error) {
      console.error('Error uploading project document:', error);
      alert('No se pudo subir el documento. Revisa permisos de Firebase Storage.');
    } finally {
      setIsUploadingProjectDocument(false);
    }
  };

  const handleInvoiceDrop = async (event: React.DragEvent<HTMLDivElement>, expense: any, collectionName: PaymentCollection = 'areaExpenses') => {
    event.preventDefault();
    event.stopPropagation();
    setDragOverExpenseId(null);

    if (uploadingInvoices[`${collectionName}-${expense.id}`]) return;
    const files: File[] = [];
    for (let index = 0; index < event.dataTransfer.files.length; index += 1) {
      const file = event.dataTransfer.files.item(index);
      if (file) files.push(file);
    }
    const invoiceFiles = files.filter(file => !validateInvoiceFile(file));

    if (invoiceFiles.length === 0) {
      alert(`Soltá un archivo ${INVOICE_FILE_LABEL} para adjuntarlo como factura.`);
      return;
    }

    for (const invoiceFile of invoiceFiles) {
      await uploadInvoiceForExpense(expense, invoiceFile, collectionName, invoiceFiles.length > 1);
    }
  };

  const renameCategory = async (oldName: string) => {
    if (!canEditMainBudget) return;
    const newName = prompt('Nuevo nombre para la categoría:', oldName);
    if (!newName || newName === oldName || !id) return;

    try {
      const projectRef = doc(db, 'projects', id);
      const baselineProject = await getDocFromServer(projectRef);
      if (!baselineProject.exists()) throw new Error('PROJECT_MISSING');
      if (safeArray(baselineProject.data().activeAreas).includes(oldName)) {
        alert('No se puede renombrar una categoría con gestión por área activa.');
        return;
      }
      const baselineCategories = safeArray(baselineProject.data().categories);
      const newCategories = resolveBudgetCategories(baselineProject.data()).map((category) => category === oldName ? newName : category);
      if (resolveBudgetCategories(baselineProject.data()).some(category => category !== oldName && normalizeText(category) === normalizeText(newName))) throw Error('CATEGORY_EXISTS');
      const nextCategoryBudgets = renamedCategoryBudgets(baselineProject.data(), oldName, newName);
      const budgetSnapshot = await getDocsFromServer(collection(db, 'projects', id, 'budgetItems'));
      const itemsInArea = budgetSnapshot.docs
        .map((entry) => ({ id: entry.id, ...entry.data() } as BudgetItem))
        .filter((item) => item.area === oldName);
      if (itemsInArea.length > 450) throw new Error('TOO_MANY_EXPENSES');
      const nextRevision = await runTransaction(db, async (transaction) => {
        const projectSnapshot = await transaction.get(projectRef);
        if (!projectSnapshot.exists()
          || (Number(projectSnapshot.data().budgetRevision) || 0) !== (Number(baselineProject.data().budgetRevision) || 0)
          || JSON.stringify(safeArray(projectSnapshot.data().categories)) !== JSON.stringify(baselineCategories)
          || projectSnapshot.data().executiveCategoryDefaultApplied !== baselineProject.data().executiveCategoryDefaultApplied
          || (itemsInArea.length > 0 && safeArray(projectSnapshot.data().activeAreas).includes(newName))) {
          throw new Error('AREA_CHANGED');
        }
        const refs = itemsInArea.map((item) => doc(db, 'projects', id, 'budgetItems', item.id));
        const snapshots = await Promise.all(refs.map((budgetRef) => transaction.get(budgetRef)));
        snapshots.forEach((snapshot, index) => {
          if (!snapshot.exists() || hasRecordedPayment(snapshot.data())
            || !sameExpenseVersion(snapshot.data().updatedAt, itemsInArea[index].updatedAt)
            || !samePaymentTarget(snapshot.data(), itemsInArea[index])) throw new Error('EXPENSE_CHANGED');
        });
        const revision = (Number(projectSnapshot.data().budgetRevision) || 0) + 1;
        transaction.update(projectRef, {
          categories: newCategories,
          categoryBudgets: nextCategoryBudgets,
          executiveCategoryDefaultApplied: true,
          budgetRevision: revision,
          updatedAt: serverTimestamp(),
        });
        refs.forEach((budgetRef) => transaction.update(budgetRef, { area: newName, updatedAt: serverTimestamp() }));
        return revision;
      });
      setProject((current: any) => current ? { ...current, categories: newCategories, categoryBudgets: nextCategoryBudgets, executiveCategoryDefaultApplied: true, budgetRevision: nextRevision } : current);
      setCategories(newCategories);
      setBudgetItems((current) => current.map((item) => item.area === oldName ? { ...item, area: newName } : item));
    } catch (e) {
      console.error("Error renaming category:", e);
      alert('No se pudo cambiar la categoría. Revisá si alguna partida recibió un pago o cambió.');
    }
  };

  const toggleCategory = (area: string) => {
    setCollapsedCategories(prev => ({
      ...prev,
      [area]: !prev[area]
    }));
  };

  const openPaymentModal = (item: any, type: PaymentCollection) => {
    if (!canViewPaymentForItem(item, type)) return;
    setSelectedItemForPayment({ ...item, __paymentCollection: type });
    setPaymentType(type);
    setIsDeletingPayment(null);
    setPaymentModalOpen(true);
  };

  const openCashMovementExpense = (movement: CashMovement) => {
    const target = resolveCashMovementTarget(movement, budgetItems, areaExpenses);
    if (target.status !== 'found') return;

    if (target.collectionName === 'areaExpenses') {
      const expense = target.item as AreaExpense;
      const subcategoryKey = `${expense.area}__${cleanAreaExpenseSubcategory(expense.subcategory)}`;
      setAreaExpenseSearch('');
      setAreaFilter('all');
      setSelectedAreaTabs([expense.area]);
      setCollapsedAreas((current) => ({ ...current, [expense.area]: false }));
      setCollapsedAreaSubcategories((current) => ({ ...current, [subcategoryKey]: false }));
      setActiveTab('areas');
    } else {
      const item = target.item as BudgetItem;
      setBudgetSearch('');
      setBudgetFilter('all');
      setCollapsedBudgetCategories((current) => ({ ...current, [item.area]: false }));
      setActiveTab('presupuesto');
    }

    openPaymentModal(target.item, target.collectionName);
  };

  const updatePaymentState = (
    itemId: string,
    collectionName: PaymentCollection,
    updatedHistory: Payment[],
    isFullyPaid: boolean,
    audit?: { paymentLocked: boolean; paymentAuthorIds: string[] }
  ) => {
    const updates = { paymentHistory: updatedHistory, paid: isFullyPaid, ...(audit || {}) };

    if (collectionName === 'budgetItems') {
      setBudgetItems(prev => prev.map(i => i.id === itemId ? { ...i, ...updates } : i));
    } else {
      setAreaExpenses(prev => prev.map(i => i.id === itemId ? { ...i, ...updates } : i));
    }

    setSelectedItemForPayment((prev: any) => {
      if (!prev || prev.id !== itemId) return prev;
      return { ...prev, ...updates, __paymentCollection: collectionName };
    });
  };

  const deletePaymentFromSelectedItem = async (paymentIndex: number) => {
    if (!id || !selectedItemForPayment || !isProjectAdmin) return;
    const collectionName: PaymentCollection = selectedItemForPayment.__paymentCollection || paymentType;
    if (!canManagePaymentForItem(selectedItemForPayment, collectionName)) return;
    if (collectionName === 'areaExpenses' && !isProjectAdmin && selectedItemForPayment.paymentLocked !== true) {
      alert('Por seguridad, los pagos históricos sin autor identificado sólo pueden ser eliminados por un administrador.');
      return;
    }

    if (!window.confirm('¿Borrar definitivamente este registro de pago?')) return;

    setIsDeletingPayment(paymentIndex);

    try {
      const currentItemId = selectedItemForPayment.id;
      if (!currentItemId) throw new Error('No se pudo identificar el ítem. ID faltante.');

      const currentHistory = Array.isArray(selectedItemForPayment.paymentHistory)
        ? [...selectedItemForPayment.paymentHistory]
        : [];
      const paymentToDelete = currentHistory[paymentIndex];

      if (!paymentToDelete) throw new Error('Índice de pago no válido.');
      if (!canEditPaymentRecord(paymentToDelete)) {
        alert('No tenés permiso para eliminar este pago.');
        return;
      }

      const itemRef = doc(db, 'projects', id, collectionName, currentItemId);
      const auditRef = doc(collection(db, 'projects', id, 'activityLog'));
      const result = await runTransaction(db, async (transaction) => {
        const latestSnapshot = await transaction.get(itemRef);
        if (!latestSnapshot.exists() || !samePaymentTarget(selectedItemForPayment, latestSnapshot.data())) {
          throw new Error('EXPENSE_CHANGED');
        }
        const latest = latestSnapshot.data();
        const history = Array.isArray(latest.paymentHistory) ? latest.paymentHistory as Payment[] : [];
        const { payment, index } = findCurrentPayment(history, paymentToDelete, paymentIndex);
        if (payment.reimbursements?.length) throw new Error('REIMBURSEMENTS_EXIST');
        const movementRef = payment.cashMovementId
          ? doc(db, 'projects', id, 'cashMovements', payment.cashMovementId) : null;
        if (movementRef) {
          const movementSnapshot = await transaction.get(movementRef);
          if (!movementSnapshot.exists()) throw new Error('CASH_LINK_MISMATCH');
          assertCashPaymentLink(movementSnapshot.data(), { collectionName, itemId: currentItemId, payment });
          assertCanChangePaymentCash(payment, currentUserEmail, movementSnapshot.data());
        }
        const updatedHistory = history.filter((_, currentIndex) => currentIndex !== index);
        const totalPaid = getPaymentTotal({ paymentHistory: updatedHistory });
        const isFullyPaid = totalPaid >= ((Number(latest.total) || 0) - 0.01);
        transaction.update(itemRef, {
          paymentHistory: updatedHistory,
          paid: isFullyPaid,
          paymentLocked: true,
          lastFinancialAuditId: auditRef.id,
          updatedAt: serverTimestamp(),
        });
        if (movementRef) transaction.delete(movementRef);
        transaction.set(auditRef, {
          action: 'payment_deleted',
          ...(payment.receipt?.path ? { previousReceiptPath: payment.receipt.path } : {}),
        collectionName,
        itemId: currentItemId,
        itemLabel: latest.description || latest.providerName || '',
        paymentId: payment.id || '',
        paymentIndex: index,
        amount: Number(payment.amount) || 0,
        cashMovementId: payment.cashMovementId || '',
        deletedCashMovementCount: payment.cashMovementId ? 1 : 0,
        deletedBy: user?.uid || '',
        deletedByEmail: currentUserEmail,
        deletedByName: currentUserName,
        deletedByRole: currentProjectRole,
        createdAt: serverTimestamp(),
        });
        return { payment, updatedHistory, isFullyPaid };
      });

      if (result.payment.cashMovementId) {
        setCashMovements((current) => current.filter((movement) => movement.id !== result.payment.cashMovementId));
      }

      updatePaymentState(currentItemId, collectionName, result.updatedHistory, result.isFullyPaid);
    } catch (error: any) {
      console.error('Error deleting payment:', error);
      alert('Error al eliminar el pago: ' + (error.message || 'Error desconocido'));
    } finally {
      setIsDeletingPayment(null);
    }
  };

  const addCategory = async () => {
    if (!canEditMainBudget) return;
    setCategoryBudgetDraft({ create: true, area: '', amount: null });
  };

  const editCategoryBudget = (area: string) => {
    if (canEditMainBudget) setCategoryBudgetDraft({ create: false, area, amount: directCategoryBudget(project, area) });
  };

  const saveMainCategoryBudget = async (area: string, amount: number | null) => {
    if (!id || !canEditMainBudget || !categoryBudgetDraft) throw Error('No tenés permiso para asignar este presupuesto.');
    const saved = await saveCategoryBudget(db, id, { area, create: categoryBudgetDraft.create, amount, expectedAmount: categoryBudgetDraft.amount }, currentUserEmail);
    setProject((current: any) => current ? { ...current, ...saved } : current);
    setCategories(saved.categories);
    showExpenseConfirmation(categoryBudgetDraft.create ? 'Categoría creada' : `Presupuesto de ${area} actualizado`);
  };

  const downloadTemplate = async () => {
    const templateData = [
      {
        Area: 'Producción',
        Proveedor: 'Juan Pérez',
        Descripción: 'Servicios de Fotografía',
        'P Unitario': 500,
        Cantidad: 2
      },
      {
        Area: 'Arte',
        Proveedor: 'María García',
        Descripción: 'Escenografía principal',
        'P Unitario': 1200,
        Cantidad: 1
      }
    ];

    await downloadXlsx(templateData, 'Plantilla Presupuesto', 'plantilla_presupuesto_gb_goat.xlsx');
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    if (!canEditMainBudget) return;
    const file = event.target.files?.[0];
    if (!file || !id) return;
    const fileError = validateSpreadsheetImport(file);
    if (fileError) {
      alert(fileError);
      event.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = async (e) => {
      const data = e.target?.result;
      let jsonData: any[] = [];

      try {
        if (file.name.endsWith('.csv')) {
          const { default: Papa } = await import('papaparse');
          const results = Papa.parse(data as string, { header: true, skipEmptyLines: true });
          jsonData = results.data;
        } else {
          const XLSX = await import('xlsx');
          const workbook = XLSX.read(data, { type: 'binary' });
          const globalSheet = workbook.Sheets['Asignaciones globales'];
          if (globalSheet && XLSX.utils.sheet_to_json(globalSheet).length) {
            alert('Para traer asignaciones globales, usá Copiar presupuesto desde el proyecto de origen. La importación de archivos carga partidas.');
            return;
          }
          const sheetName = workbook.SheetNames[0];
          const worksheet = workbook.Sheets[sheetName];
          jsonData = XLSX.utils.sheet_to_json(worksheet);
        }

        if (jsonData.some(row => row.Tipo === 'Asignación global')) {
          alert('Para traer asignaciones globales, usá Copiar presupuesto desde el proyecto de origen. La importación de archivos carga partidas.');
          return;
        }
        if (jsonData.length === 0) {
          alert('El archivo parece estar vacío.');
          return;
        }

        // Process and save items
        const newItems: any[] = [];
        const currentCategories = [...categories];
        let categoriesChanged = false;

        for (const row of jsonData) {
          const providerName = row.Proveedor || row.PROVEEDOR || '';
          const description = row.Descripción || row.DESCRIPCIÓN || row.Descripcion || '';
          const unitPrice = Number(row['P Unitario'] || row['PRECIO UNITARIO'] || row.Price || 0);
          const quantity = Number(row.Cantidad || row.CANTIDAD || row.Quantity || 0);
          const area = row.Area || row.AREA || row.Categoría || row.CATEGORÍA || categories[0] || 'Producción';
          
          // Add category if it doesn't exist
          if (!currentCategories.includes(area)) {
            currentCategories.push(area);
            categoriesChanged = true;
          }

          // Find provider match
          const matchedProvider = providers.find(p => 
            `${p.name} ${p.lastName}`.toLowerCase() === providerName.toLowerCase() ||
            p.name.toLowerCase() === providerName.toLowerCase()
          );

          const newItem = {
            projectId: id,
            area: area,
            providerId: matchedProvider?.id || '',
            providerName: providerName,
            description: description,
            unit: 'Unidad',
            quantity: quantity,
            unitPrice: unitPrice,
            total: quantity * unitPrice,
            order: budgetItems.length + newItems.length,
            createdAt: serverTimestamp()
          };

          const docRef = await createBudgetItem(newItem);
          newItems.push({ id: docRef.id, ...newItem });
        }

        if (categoriesChanged) {
          setCategories(currentCategories);
          await updateDoc(doc(db, 'projects', id), { categories: currentCategories, executiveCategoryDefaultApplied: true });
        }

        setBudgetItems([...budgetItems, ...newItems]);
        alert(`${newItems.length} partidas importadas correctamente.`);
      } catch (error) {
        console.error("Error importing file:", error);
        alert("Hubo un error al procesar el archivo. Asegúrate de que el formato sea correcto.");
      }
    };

    if (file.name.endsWith('.csv')) {
      reader.readAsText(file);
    } else {
      reader.readAsBinaryString(file);
    }
  };

  const copyBudgetFromProject = async () => {
    if (!id || !canEditMainBudget || !selectedSourceProjectId) return;

    const sourceProject = sourceProjects.find((item) => item.id === selectedSourceProjectId);
    if (!sourceProject) return;

    const shouldReplace = budgetItems.length > 0 || Object.keys(categoryBudgetMap(project)).length > 0
      ? window.confirm('Este proyecto ya tiene partidas o asignaciones en el presupuesto principal. ¿Querés reemplazarlas por el presupuesto copiado?')
      : true;
    if (!shouldReplace) return;

    setIsCopyingBudget(true);
    try {
      const sourceRef = doc(db, 'projects', selectedSourceProjectId);
      const sourceSnapshot = await getDocFromServer(sourceRef);
      if (!sourceSnapshot.exists()) throw Error('PROJECT_MISSING');
      const sourceItemsSnap = await getDocsFromServer(collection(db, 'projects', selectedSourceProjectId, 'budgetItems'));
      const sourceCategories = resolveBudgetCategories(sourceSnapshot.data());
      if (sourceSnapshot.data().shootBudgetAreas?.length || project?.shootBudgetAreas?.length) {
        alert('No se puede copiar o reemplazar un presupuesto que tiene partidas distribuidas entre videos.');
        return;
      }
      const copiedCategoryBudgets = categoryBudgetMap(sourceSnapshot.data());
      const sourceItems = sourceItemsSnap.docs
        .map((itemDoc) => ({ id: itemDoc.id, ...itemDoc.data() } as any))
        .sort((a, b) => {
          const areaDiff = sourceCategories.indexOf(a.area) - sourceCategories.indexOf(b.area);
          if (areaDiff !== 0) return areaDiff;
          return (a.order || 0) - (b.order || 0);
        });

      if (sourceItems.length === 0 && !Object.keys(copiedCategoryBudgets).length) {
        alert('El proyecto elegido no tiene partidas ni presupuestos asignados.');
        return;
      }

      const projectRef = doc(db, 'projects', id);
      const baselineProject = await getDocFromServer(projectRef);
      if (!baselineProject.exists()) throw new Error('PROJECT_MISSING');
      const baselineCategories = safeArray(baselineProject.data().categories);
      const targetSnapshot = await getDocsFromServer(collection(db, 'projects', id, 'budgetItems'));
      const targetItems = targetSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as BudgetItem));
      if (budgetItems.length === 0 && targetItems.length > 0) throw new Error('EXPENSE_CHANGED');

      if (sourceItems.length + targetItems.length + (targetItems.length > 0 ? 2 : 1) > 500) {
        alert('El presupuesto es demasiado grande para copiarlo en una sola operación segura.');
        return;
      }

      await assertNoLinkedCashMovements(targetItems, 'budgetItems');

      const copiedItems = sourceItems.map((item, index) => {
        const docRef = doc(collection(db, 'projects', id, 'budgetItems'));
        const payload = {
          projectId: id,
          ...(isInternalBudgetEstimate(item) ? { economicNature: 'internal_estimate' } : {}),
          area: item.area || 'Producción',
          providerId: item.providerId || '',
          ...restrictedProviderBinding(item.providerId, canReadFullProviderCatalog && !item.providerIdentityOnly),
          providerName: item.providerName || '',
          description: item.description || '',
          unit: item.unit || 'Unidad',
          quantity: Number(item.quantity) || 0,
          unitPrice: Number(item.unitPrice) || 0,
          total: Number(item.total) || ((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0)),
          paymentDate: item.paymentDate || '',
          order: typeof item.order === 'number' ? item.order : index,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        return { ref: docRef, payload };
      });

      const copiedCategories = Array.from(new Set([
        ...sourceCategories,
        ...sourceItems.map((item) => item.area).filter(Boolean),
      ]));
      const nextCategories = copiedCategories.length > 0 ? copiedCategories : BUDGET_AREAS;
      const nextRevision = await runTransaction(db, async (transaction) => {
        const projectSnapshot = await transaction.get(projectRef);
        const currentSource = await transaction.get(sourceRef);
        if (!currentSource.exists() || (Number(currentSource.data().budgetRevision) || 0) !== (Number(sourceSnapshot.data().budgetRevision) || 0)) throw Error('AREA_CHANGED');
        if (!projectSnapshot.exists()
          || (Number(projectSnapshot.data().budgetRevision) || 0) !== (Number(baselineProject.data().budgetRevision) || 0)
          || JSON.stringify(safeArray(projectSnapshot.data().categories)) !== JSON.stringify(baselineCategories)
          || copiedItems.some(({ payload }) => safeArray(projectSnapshot.data().activeAreas).includes(payload.area))) {
          throw new Error('AREA_CHANGED');
        }
        validateCategoryBudgetReplacement(projectSnapshot.data(), copiedItems.map(item => item.payload), copiedCategoryBudgets);
        const revision = (Number(projectSnapshot.data().budgetRevision) || 0) + 1;
        if (targetItems.length > 0) {
          await queueExpenseRowsDeletion(transaction, targetItems, 'budgetItems', 'budget_replaced');
        }
        copiedItems.forEach(({ ref, payload }) => transaction.set(ref, payload));
        transaction.update(projectRef, {
          categories: nextCategories,
          categoryBudgets: copiedCategoryBudgets,
          executiveCategoryDefaultApplied: true,
          budgetRevision: revision,
          updatedAt: serverTimestamp(),
        });
        return revision;
      });
      setProject((current: any) => current ? { ...current, categoryBudgets: copiedCategoryBudgets, budgetRevision: nextRevision } : current);
      setBudgetItems(copiedItems.map(({ ref, payload }) => ({ id: ref.id, ...payload })) as BudgetItem[]);
      setCategories(nextCategories);
      setShowCopyBudgetModal(false);
      setSelectedSourceProjectId('');
      setCopyBudgetSearch('');
      alert(`Presupuesto copiado desde ${sourceProject.name || 'otro proyecto'}: ${copiedItems.length} partidas y ${Object.keys(copiedCategoryBudgets).length} asignaciones globales.`);
    } catch (error) {
      console.error('Error copying budget:', error);
      alert('No se pudo copiar el presupuesto. Revisá permisos o conexión.');
    } finally {
      setIsCopyingBudget(false);
    }
  };

  const deleteCategory = async (area: string) => {
    if (!id || !canEditMainBudget || !confirm(`¿Eliminar la categoría "${area}" y todos sus ítems?`)) return;
    
    try {
      const projectRef = doc(db, 'projects', id);
      const baselineProject = await getDocFromServer(projectRef);
      if (!baselineProject.exists()) throw new Error('PROJECT_MISSING');
      const baselineCategories = safeArray(baselineProject.data().categories);
      const baselineActiveAreas = safeArray(baselineProject.data().activeAreas);
      if (baselineActiveAreas.includes(area)) {
        alert('No se puede borrar una categoría con gestión por área activa. Los gastos de esa área deben seguir visibles.');
        return;
      }
      const deletionPlan = categoryDeletionPlan(baselineProject.data(), area);
      const newCategories = deletionPlan.categories;
      const newActiveAreas = baselineActiveAreas.filter((activeArea) => activeArea !== area);
      const budgetSnapshot = await getDocsFromServer(collection(db, 'projects', id, 'budgetItems'));
      const itemsToDelete = budgetSnapshot.docs
        .map((entry) => ({ id: entry.id, ...entry.data() } as BudgetItem))
        .filter((item) => item.area === area);
      const collaboratorSnapshot = await getDocsFromServer(collection(db, 'projects', id, 'collaborators'));
      const collaboratorsToUpdate = collaboratorSnapshot.docs.filter(entry => safeArray(entry.data().allowedCategories).includes(area)
        || safeArray(entry.data().allowedSubcategories).some(key => areaFromSubcategoryKey(key) === area)
        || safeArray(entry.data().excludedSubcategories).some(key => areaFromSubcategoryKey(key) === area));
      await assertNoLinkedCashMovements(itemsToDelete, 'budgetItems');
      const nextRevision = await runTransaction(db, async (transaction) => {
        const projectSnapshot = await transaction.get(projectRef);
        if (!projectSnapshot.exists()
          || (Number(projectSnapshot.data().budgetRevision) || 0) !== (Number(baselineProject.data().budgetRevision) || 0)
          || JSON.stringify(safeArray(projectSnapshot.data().categories)) !== JSON.stringify(baselineCategories)
          || projectSnapshot.data().executiveCategoryDefaultApplied !== baselineProject.data().executiveCategoryDefaultApplied
          || JSON.stringify(safeArray(projectSnapshot.data().activeAreas)) !== JSON.stringify(baselineActiveAreas)) {
          throw new Error('AREA_CHANGED');
        }
        const currentCollaborators = await Promise.all(collaboratorsToUpdate.map(entry => transaction.get(entry.ref)));
        if (itemsToDelete.length + currentCollaborators.length > 450) throw new Error('TOO_MANY_EXPENSES');
        if (itemsToDelete.length > 0) {
          await queueExpenseRowsDeletion(transaction, itemsToDelete, 'budgetItems', 'category_deleted');
        }
        const revision = (Number(projectSnapshot.data().budgetRevision) || 0) + 1;
        transaction.update(projectRef, {
          ...deletionPlan,
          activeAreas: newActiveAreas,
          budgetRevision: revision,
          updatedAt: serverTimestamp(),
        });
        currentCollaborators.forEach(entry => {
          if (!entry.exists()) return;
          transaction.update(entry.ref, {
            allowedCategories: safeArray(entry.data().allowedCategories).filter(cat => cat !== area),
            allowedSubcategories: safeArray(entry.data().allowedSubcategories).filter(key => areaFromSubcategoryKey(key) !== area),
            excludedSubcategories: safeArray(entry.data().excludedSubcategories).filter(key => areaFromSubcategoryKey(key) !== area),
            updatedAt: serverTimestamp(),
          });
        });
        return revision;
      });
      setProject((current: any) => current ? { ...current, ...deletionPlan, activeAreas: newActiveAreas, budgetRevision: nextRevision } : current);

      setCategories(newCategories);
      setActiveAreas(newActiveAreas);
      setSelectedAreaTabs(current => current === null ? null : current.filter(tab => tab !== area));
      setBudgetItems(prev => prev.filter(i => i.area !== area));
      setCollaborators(prev => prev.map(col => ({
        ...col,
        allowedCategories: safeArray(col.allowedCategories).filter(cat => cat !== area),
        allowedSubcategories: safeArray(col.allowedSubcategories).filter(key => areaFromSubcategoryKey(key) !== area),
        excludedSubcategories: safeArray(col.excludedSubcategories).filter(key => areaFromSubcategoryKey(key) !== area),
      })));
    } catch (e) {
      console.error("Error deleting category:", e);
      alert(e instanceof Error && e.message === 'PAID_EXPENSE_LOCKED'
        ? 'No se puede eliminar la categoría porque tiene partidas con pagos o historial financiero. Revisá primero Gestión de pagos; el presupuesto no fue modificado.'
        : e instanceof Error && e.message === 'EXPENSE_HAS_CASH_MOVEMENT'
          ? 'No se puede eliminar la categoría porque tiene movimientos de caja asociados. El presupuesto no fue modificado.'
          : 'No se pudo eliminar la categoría. El presupuesto no fue modificado. Actualizá la página y volvé a intentarlo.');
    }
  };

  const userAllowedSubcategories = safeArray(userPermissions?.allowedSubcategories);
  const canSeeAssignedSubcategoryInArea = (area?: string | null) => (
    Boolean(area)
    && userAllowedSubcategories.some((key) => areaFromSubcategoryKey(key) === area && canViewProjectSubcategory(false, userPermissions, area, key.split('||')[1]))
    && safeArray(userPermissions?.allowedTabs).includes('areas')
  );
  const canSeeFullArea = (area?: string | null) => hasFullProjectAreaAccess(isProjectAdmin, userPermissions, area);
  const canSeeAreaSubcategory = (area?: string | null, subcategory?: string | null) => canViewProjectSubcategory(isProjectAdmin, userPermissions, area, subcategory);

  const visibleCategories = categories.filter(cat => {
    if (activeTab === 'areas') {
       // In areas tab, we only show active ones or what user is allowed
       return activeAreas.includes(cat) && (isProjectAdmin || safeArray(userPermissions?.allowedCategories).includes(cat) || canSeeAssignedSubcategoryInArea(cat));
    }
    if (isProjectAdmin) return true;
    return safeArray(userPermissions?.allowedCategories).includes(cat);
  });

  const visibleBudgetItems = budgetItems.filter(item => {
    if (isProjectAdmin) return true;
    return safeArray(userPermissions?.allowedCategories).includes(item.area);
  });
  const linkedId = searchParams.get('gasto');
  const linkedBudget = requestedTab === 'presupuesto' && linkedId;
  const linkedExpense = requestedTab === 'areas' && linkedId;
  const clearLinked = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('gasto');
    setSearchParams(next, { replace: true });
  };
  const budgetQuery = linkedBudget ? '#' + linkedBudget : normalizeText(budgetSearch);
  const budgetFiltering = Boolean(budgetQuery || budgetFilter !== 'all');
  const areaExpenseSearchTerm = linkedExpense ? '#' + linkedExpense : normalizeText(areaExpenseSearch);
  const areaFiltering = Boolean(areaExpenseSearchTerm || areaFilter !== 'all');
  const filteredBudgetItems = visibleBudgetItems.filter(item => linkedBudget ? item.id === linkedBudget :
    matchesExpenseFilter(item, budgetFilter, isProjectAdmin && !activeAreas.includes(item.area)) &&
    (!budgetQuery || normalizeText([
      item.providerName, item.description, item.area, item.unit, item.total, formatDate(item.paymentDate),
    ].filter(Boolean).join(' ')).includes(budgetQuery)));
  const incomingBudget = shootCosts(project, 'budgetItems');
  const filteredIncomingBudget = budgetFilter === 'all' ? incomingBudget.filter(row => matchesShootCost(row, budgetQuery)) : [];
  const filteredBudgetCategories = visibleCategories.filter(area =>
    filteredIncomingBudget.some(cost => cost.area === area) ||
    (budgetFilter === 'all' && (!budgetQuery || normalizeText(area).includes(budgetQuery))) ||
    filteredBudgetItems.some(item => item.area === area));

  const visibleCategoryKey = visibleCategories.join('|');
  const selectedVisibleAreas = resolveAreaSelection(visibleCategories, selectedAreaTabs);
  const areaExpenseSubcategoriesByArea = React.useMemo(() => {
    const map: Record<string, string[]> = {};
    const stored = project?.areaExpenseSubcategories && typeof project.areaExpenseSubcategories === 'object'
      ? project.areaExpenseSubcategories
      : {};
    const budgetMap = project?.areaExpenseSubcategoryBudgets && typeof project.areaExpenseSubcategoryBudgets === 'object'
      ? project.areaExpenseSubcategoryBudgets
      : {};

    visibleCategories.forEach((area) => {
      const storedList = Array.isArray(stored[area]) ? stored[area] : [];
      const expenseList = areaExpenses
        .filter((expense) => expense.area === area)
        .map((expense) => normalizeAreaExpenseSubcategory(expense.subcategory));
      const budgetList = Object.entries(budgetMap)
        .filter(([key, entry]: [string, any]) => {
          const entryArea = entry && typeof entry === 'object' ? entry.area : areaFromSubcategoryKey(key);
          return entryArea === area;
        })
        .map(([key, entry]: [string, any]) => {
          if (entry && typeof entry === 'object' && entry.subcategory) return normalizeAreaExpenseSubcategory(entry.subcategory);
          return normalizeAreaExpenseSubcategory(key.split('||')[1] || '');
        });
      map[area] = Array.from(new Set([
        ...storedList.map(normalizeAreaExpenseSubcategory),
        ...expenseList,
        ...budgetList,
      ])).filter(hasAreaExpenseSubcategory);
    });

    return map;
  }, [areaExpenses, project?.areaExpenseSubcategories, project?.areaExpenseSubcategoryBudgets, visibleCategoryKey]);

  const saveSelectedAreaTabs = (areas: string[]) => {
    const selection = visibleCategories.filter((area) => areas.includes(area));
    setSelectedAreaTabs(selection);
  };

  const areaDashboardRows = React.useMemo(() => (
    visibleCategories.map((area) => {
      const hasFullAreaAccess = canSeeFullArea(area);
      const searchTerm = areaExpenseSearchTerm;
      const matchesAreaExpenseSearch = (item: AreaExpense) => {
        if (linkedExpense) return item.id === linkedExpense;
        if (!searchTerm) return true;
        return normalizeText([
          item.providerName,
          item.description,
          item.area,
          item.subcategory,
          item.unit,
          item.total,
          formatDate(item.paymentDate),
        ].filter(Boolean).join(' ')).includes(searchTerm);
      };
      const assigned = getCategoryBudget(project, budgetItems, area);
      const allExpenses = displayedAreaExpenses
        .filter((item) => item.area === area)
        .filter((item) => hasFullAreaAccess || canSeeAreaSubcategory(item.area, item.subcategory))
        .sort((a, b) => getDateTimestamp(b.updatedAt || b.createdAt) - getDateTimestamp(a.updatedAt || a.createdAt));
      const expenses = allExpenses.filter(matchesAreaExpenseSearch);
      const incoming = shootCosts(project).filter(cost => cost.area === area);
      const spent = allExpenses.reduce((acc, item) => acc + expenseCost(item), incomingCost(project, area));
      const visibleAssigned = hasFullAreaAccess ? assigned : 0;
      const balance = visibleAssigned - spent;
      const usedPercent = visibleAssigned > 0 ? Math.min(100, (spent / visibleAssigned) * 100) : 0;
      const knownSubcategories = (areaExpenseSubcategoriesByArea[area] || [])
        .filter((subcategory) => hasFullAreaAccess || canSeeAreaSubcategory(area, subcategory));
      const subcategoryBudgetByName = new Map<string, { budget: number; assignBudget: boolean }>(knownSubcategories.map((subcategory) => [
        subcategory,
        getAreaSubcategoryBudgetEntry(area, subcategory),
      ]));
      // Compute balances from every authorized expense, even when a search hides some rows.
      const subtotals = new Map<string, number>();
      for (const cost of incoming) {
        const key = normalizeAreaExpenseSubcategory(cost.subcategory);
        subtotals.set(key, (subtotals.get(key) || 0) + cost.amount);
      }
      for (const expense of allExpenses) {
        const key = normalizeAreaExpenseSubcategory(expense.subcategory);
        subtotals.set(key, (subtotals.get(key) || 0) + expenseCost(expense));
      }
      const unassignedTotal = subtotals.get(normalizeAreaExpenseSubcategory('')) || 0;
      const unassignedExpenses = sortAreaExpenses(
        canSeeAreaSubcategory(area, '') ? expenses.filter((expense) => !hasAreaExpenseSubcategory(expense.subcategory)) : [],
        areaExpenseSort
      );
      const namedSubcategoryGroups = knownSubcategories
        .map((subcategory) => {
          const groupExpenses = sortAreaExpenses(
            expenses.filter((expense) => normalizeAreaExpenseSubcategory(expense.subcategory) === subcategory),
            areaExpenseSort
          );

          const subtotal = subtotals.get(subcategory) || 0;
          const allocation = subcategoryBudgetByName.get(subcategory);
          const budget = allocation?.budget || 0;
          return {
            subcategory,
            expenses: groupExpenses,
            subtotal,
            budget,
            hasBudget: allocation?.assignBudget || false,
            balance: budget - subtotal,
            usedPercent: budget > 0 ? Math.min(100, subtotal / budget * 100) : 0,
          };
        })
        .filter((group) => group.expenses.length > 0 || !searchTerm
          || normalizeText(area).includes(searchTerm) || normalizeText(group.subcategory).includes(searchTerm));
      const visibleSubcategoryBudget = knownSubcategories.reduce((acc, subcategory) => acc + (subcategoryBudgetByName.get(subcategory)?.budget || 0), 0);
      const subcategoryGroups = [
        ...(unassignedExpenses.length > 0
          ? [{
              subcategory: '',
              expenses: unassignedExpenses,
              subtotal: unassignedTotal,
              budget: 0,
               hasBudget: false,
              balance: -unassignedTotal,
              usedPercent: 0,
            }]
          : []),
        ...namedSubcategoryGroups,
      ];
      const storedOrder = Array.isArray(project?.areaExpenseSubcategories?.[area])
        ? project.areaExpenseSubcategories[area].map(normalizeAreaExpenseSubcategory)
        : [];
      const orderedNames = storedOrder.includes(DEFAULT_AREA_EXPENSE_SUBCATEGORY)
        ? storedOrder
        : [DEFAULT_AREA_EXPENSE_SUBCATEGORY, ...storedOrder];
      subcategoryGroups.sort((left, right) => {
        const leftName = normalizeAreaExpenseSubcategory(left.subcategory);
        const rightName = normalizeAreaExpenseSubcategory(right.subcategory);
        const leftIndex = orderedNames.indexOf(leftName);
        const rightIndex = orderedNames.indexOf(rightName);
        return (leftIndex < 0 ? orderedNames.length : leftIndex) - (rightIndex < 0 ? orderedNames.length : rightIndex);
      });

      const delegatedAssigned = hasFullAreaAccess ? visibleAssigned : visibleSubcategoryBudget;
      const delegatedBalance = delegatedAssigned - spent;
      const delegatedUsedPercent = delegatedAssigned > 0 ? Math.min(100, (spent / delegatedAssigned) * 100) : 0;

      return {
        area,
        incoming: incoming.filter(cost => matchesShootCost(cost, searchTerm)),
        assigned: delegatedAssigned,
        areaAssigned: visibleAssigned,
        subcategoryAssigned: visibleSubcategoryBudget,
        expenses,
        subcategoryGroups,
        spent,
        balance: delegatedBalance,
        usedPercent: delegatedUsedPercent,
        hasSubcategories: knownSubcategories.length > 0,
      };
    })
  ), [linkedExpense, areaExpenseSearchTerm, areaExpenseSearch, areaExpenseSort, areaExpenseSubcategoriesByArea, displayedAreaExpenses, budgetItems, isProjectAdmin, project?.shootCosts, project?.categoryBudgets, project?.areaExpenseSubcategories, project?.areaExpenseSubcategoryBudgets, userAllowedSubcategories, userPermissions, visibleCategoryKey]);

  const searchedRows = searchedExpenseAreas<(typeof areaDashboardRows)[number]>(areaDashboardRows, selectedVisibleAreas, areaExpenseSearchTerm);
  // Filter only the visible lists. Keep area budgets and their balances independent of payment status.
  const selectedAreaDashboardRows = areaFilter === 'all' || linkedExpense ? searchedRows : searchedRows.map(row => {
    const expenses = row.expenses.filter(item => matchesExpenseFilter(item, areaFilter));
    const matches = new Set(expenses);
    const subcategoryGroups = row.subcategoryGroups.map(group => ({
      ...group, expenses: group.expenses.filter(item => matches.has(item)),
    })).filter(group => group.expenses.length);
    return { ...row, expenses, subcategoryGroups };
  }).filter(row => row.expenses.length);
  const visibleExpenseCount = selectedAreaDashboardRows.reduce((count, row) => count + row.expenses.length + (areaFilter === 'all' ? row.incoming.length : 0), 0);
  const areaDashboardTotals = searchedRows.reduce((acc, row) => ({
    assigned: acc.assigned + row.assigned,
    spent: acc.spent + row.spent,
    balance: acc.balance + row.balance,
  }), { assigned: 0, spent: 0, balance: 0 });
  const subcategoryBudgetCapacity = subcategoryBudgetDraft
    ? getSubcategoryBudgetCapacity(
        getCategoryBudget(project, budgetItems, subcategoryBudgetDraft.area),
        project?.areaExpenseSubcategoryBudgets || {},
        subcategoryBudgetDraft.area,
        subcategoryBudgetDraft.originalSubcategory === DEFAULT_AREA_EXPENSE_SUBCATEGORY
          ? areaSubcategoryKey(subcategoryBudgetDraft.area, '')
          : subcategoryBudgetDraft.originalSubcategory
            ? areaSubcategoryKey(subcategoryBudgetDraft.area, subcategoryBudgetDraft.originalSubcategory)
            : '',
      )
    : null;
  const subcategoryBudgetExceeds = Boolean(
    subcategoryBudgetDraft?.assignBudget
    && (isProjectAdmin || userPermissions?.role === 'jefe_produccion')
    && canEditProjectArea(isProjectAdmin, userPermissions, subcategoryBudgetDraft.area)
    && subcategoryBudgetCapacity?.exceeds(Number(subcategoryBudgetDraft.budget) || 0),
  );

  const onAreaStructureDragEnd = async (result: any) => {
    const { source, destination, type } = result || {};
    if (areaFiltering || !destination || !id || isSavingAreaStructure) return;
    if (source.droppableId === destination.droppableId && source.index === destination.index) return;

    if (type === 'area-category') {
      if (!isProjectAdmin) return;
      const displayedCategories = selectedAreaDashboardRows.map((row) => row.area);
      const nextCategories = reorderDisplayedCategories(categories, displayedCategories, source.index, destination.index);
      if (!nextCategories) return;
      setIsSavingAreaStructure(true);
      try {
        await runTransaction(db, async (transaction) => {
          const projectRef = doc(db, 'projects', id);
          const snapshot = await transaction.get(projectRef);
          if (!snapshot.exists() || JSON.stringify(resolveBudgetCategories(snapshot.data())) !== JSON.stringify(categories)) {
            throw new Error('AREA_CHANGED');
          }
          transaction.update(projectRef, { categories: nextCategories, updatedAt: serverTimestamp() });
        });
        setCategories(nextCategories);
      } catch (error) {
        console.error('Error reordering areas:', error);
        alert('Las categorias cambiaron. Actualizá la página antes de reordenarlas.');
      } finally {
        setIsSavingAreaStructure(false);
      }
      return;
    }

    if (type !== 'area-subcategory') return;
    const prefix = 'area-subcategories|';
    if (!source.droppableId.startsWith(prefix) || !destination.droppableId.startsWith(prefix)) return;
    const sourceArea = decodeURIComponent(source.droppableId.slice(prefix.length));
    const targetArea = decodeURIComponent(destination.droppableId.slice(prefix.length));
    if (!activeAreas.includes(sourceArea) || !activeAreas.includes(targetArea)) return;
    const sourceGroups = selectedAreaDashboardRows.find(row => row.area === sourceArea)?.subcategoryGroups || [];
    const targetGroups = selectedAreaDashboardRows.find(row => row.area === targetArea)?.subcategoryGroups || [];
    const move = moveAreaSubcategory(sourceGroups.map(group => group.subcategory), targetGroups.map(group => group.subcategory),
      source.index, destination.index, sourceArea === targetArea);
    if (!move) {
      alert('No se puede mover a esa posición. Revisá si ya existe una subcategoría con ese nombre en el destino.');
      return;
    }
    if (!canOrganizeSubcategory(sourceArea, move.subcategory) || !canOrganizeSubcategory(targetArea, move.subcategory)) return;
    const subcategory = move.subcategory, oldKey = areaSubcategoryKey(sourceArea, subcategory), newKey = areaSubcategoryKey(targetArea, subcategory);
    const entry = project?.areaExpenseSubcategoryBudgets?.[oldKey];
    const assignedBudget = typeof entry === 'number' ? entry : entry?.budgetAssigned === false ? 0 : Number(entry?.budget) || 0;
    const movedExpenses = areaExpenses.filter(row => row.area === sourceArea && cleanAreaExpenseSubcategory(row.subcategory) === subcategory);
    if (sourceArea !== targetArea && !confirm(`Mover «${subcategory || DEFAULT_AREA_EXPENSE_SUBCATEGORY_LABEL}» de ${sourceArea} a ${targetArea}?\n\nSe moverán ${movedExpenses.length} gastos con sus pagos y comprobantes. Los permisos específicos seguirán a la subcategoría. El acceso por área se ajustará al destino.\n\nPresupuesto asignado: $${assignedBudget.toLocaleString('es-AR')}.`)) return;
    setIsSavingAreaStructure(true);
    try {
      await changeAreaStructure({ kind: 'subcategory', fromArea: sourceArea, fromSubcategory: subcategory,
        targetArea, targetSubcategory: subcategory, beforeSubcategory: move.target[destination.index + 1] ?? null });
      if (sourceArea !== targetArea) setCollapsedAreaSubcategories(current => {
        const next = { ...current }, oldCollapseKey = `${sourceArea}__${subcategory}`;
        if (oldCollapseKey in next) { next[`${targetArea}__${subcategory}`] = next[oldCollapseKey]; delete next[oldCollapseKey]; }
        return next;
      });
    } catch (error) {
      console.error('Error moving area subcategory:', error);
      alert(areaStructureErrorMessage(error));
    } finally {
      setIsSavingAreaStructure(false);
    }
  };

  const onAreaDragEnd = (result: any) => {
    setStructureDragKind(null);
    setStructureDragLayout(null);
    if (result?.type === 'area-category' || result?.type === 'area-subcategory') {
      void onAreaStructureDragEnd(result);
      return;
    }
    void onAreaExpenseDragEnd(result);
  };

  const isProductionLead = userPermissions?.role === 'jefe_produccion';
  const browseExpenseProviders = !isProjectAdmin && profile?.canSelectExpenseProviders === true
    && (isProductionLead || userPermissions?.role === 'jefe_area');
  const canEditProjectOperations = isProjectAdmin || isProductionLead;
  const canManageProjectRoles = isProjectAdmin;
  const canAssignProjectAreas = isProjectAdmin || isProductionLead && activeTab === 'permisos';
  const canManageProjectAccess = canAssignProjectAreas;
  const uploadDocumentAreas = isProjectAdmin ? categories : safeArray(userPermissions?.allowedCategories)
    .filter(area => hasFullProjectAreaAccess(false, userPermissions, area));
  const canUploadProjectDocuments = isProjectAdmin || (isProductionLead && uploadDocumentAreas.length > 0
    && safeArray(userPermissions?.allowedTabs).includes('documentos'));
  const canManageProjectSignatures = isProjectAdmin || safeArray(userPermissions?.allowedTabs).includes('documentos');
  const canSeeFullPayroll = isProjectAdmin || isProductionLead;
  const roleOptionsForCurrentUser = isProjectAdmin ? PROJECT_ADMIN_ROLE_OPTIONS : PRODUCTION_LEAD_ROLE_OPTIONS;
  const assignableAreaOptions = isProjectAdmin ? categories : safeArray(userPermissions?.allowedCategories);
  const currentUserEmail = normalizeEmail(user?.email);
  const currentUserName = profile?.displayName || user?.displayName || currentUserEmail;
  const currentProjectRole = isProjectAdmin ? 'admin' : userPermissions?.role || profile?.role || 'colaborador';
  const canEditMainBudget = isProjectAdmin;
  const canEditArea = (area?: string | null) => canEditProjectArea(isProjectAdmin, userPermissions, area);
  const canEditAreaSubcategory = (area?: string | null, subcategory?: string | null) => (
    canEditProjectSubcategory(isProjectAdmin, userPermissions, area, cleanAreaExpenseSubcategory(subcategory))
  );
  const canManageSubcategoryBudget = (area?: string | null) => (
    Boolean(area)
    && (isProjectAdmin || isProductionLead)
    && canEditArea(area)
  );
  const canEditAreaExpense = (expense?: any | null) => canEditAreaSubcategory(expense?.area, expense?.subcategory);
  const invoiceMoveTargets = activeAreas.flatMap(area => {
    if (area === AI_INVOICE_REVIEW_AREA) return [];
    const subcategories = [...new Set(['', ...(areaExpenseSubcategoriesByArea[area] || []).map(cleanAreaExpenseSubcategory)])]
      .filter(subcategory => canEditAreaSubcategory(area, subcategory));
    return subcategories.length ? [{ area, subcategories }] : [];
  });
  const invoiceMoveRow = invoiceMove?.scope === loadScope ? areaExpenses.find(item => item.id === invoiceMove.itemId
    && item.area === AI_INVOICE_REVIEW_AREA && item.invoiceIntakeSource === 'ai' && canEditAreaExpense(item)) : undefined;
  const renderInvoiceMove = (item: AreaExpense) => item.area === AI_INVOICE_REVIEW_AREA && item.invoiceIntakeSource === 'ai'
    && canEditAreaExpense(item) && invoiceMoveTargets.length > 0 && (
      <button type="button" disabled={isSavingAreaStructure}
        onClick={() => setInvoiceMove({ scope: loadScope, itemId: item.id, area: '', subcategory: '' })}
        className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:border-indigo-400 hover:text-indigo-700 disabled:opacity-50">
        Mover gasto
      </button>
    );
  const areaExpenseDetailsBlock = (expense: AreaExpense, amount = false, provider = false) => {
    if (expense.shootShare && !provider) return 'El importe y el concepto se comparten entre proyectos.';
    if (!canEditAreaExpense(expense)) return 'Tu cuenta tiene acceso de sólo lectura para esta fila.';
    if (!isProjectAdmin) return canEditScopedExpenseDetails(expense, user?.uid || '', currentUserEmail)
      ? undefined : 'La fila tiene pagos de otra persona o sin autoría verificable.';
    if (!hasRecordedPayment(expense) || amount && isUnpaidAmountCorrection(expense, { total: expense.total }, true)) return undefined;
    return 'El historial de pagos bloquea este campo.';
  };
  const canOrganizeArea = (area: string) => canOrganizeProjectArea(isProjectAdmin, userPermissions, area);
  const canOrganizeSubcategory = (area: string, subcategory: string) => canOrganizeProjectSubcategory(isProjectAdmin, userPermissions, area, subcategory);
  const canDeleteAreaExpense = (expense?: any | null) => {
    if (!expense || expense.shootShare || !canEditAreaExpense(expense)) return false;
    return canDeleteUnpaidAreaExpense(expense, isProjectAdmin);
  };
  const canEditPaymentDateForItem = (item?: any | null, collectionName?: PaymentCollection) => {
    if (!item || !collectionName) return false;
    if (isInternalBudgetEstimate(item)) return false;
    if (collectionName === 'budgetItems' && activeAreas.includes(item.area)) return false;
    return isProjectAdmin || canEditAreaSubcategory(item.area, item.subcategory);
  };
  const canViewPaymentForItem = (item?: any | null, collectionName?: PaymentCollection) => {
    if (!item || !collectionName || isInternalBudgetEstimate(item)) return false;
    if (collectionName === 'budgetItems') return isProjectAdmin && !activeAreas.includes(item.area);
    return collectionName === 'areaExpenses' && canSeeAreaSubcategory(item.area, item.subcategory);
  };
  const canManagePaymentForItem = (item?: any | null, collectionName?: PaymentCollection) => {
    if (!item || !collectionName) return false;
    if (isInternalBudgetEstimate(item)) return false;
    if (collectionName === 'budgetItems') return isProjectAdmin && !activeAreas.includes(item.area);
    if (isProjectAdmin) return true;
    return collectionName === 'areaExpenses' && canEditAreaSubcategory(item.area, item.subcategory);
  };
  const canEditPaymentRecord = (payment?: Payment | null) => {
    if (!payment || payment.sharedRecordId || payment.cashDeliveryId) return false;
    return (isProjectAdmin || canManagePaymentForItem(selectedItemForPayment, selectedItemForPayment?.__paymentCollection || paymentType))
      && canEditExistingPayment(isProjectAdmin, payment, user?.uid || '', currentUserEmail) && canChangePaymentCash(payment, currentUserEmail,
      cashMovements.find(movement => movement.id === payment.cashMovementId));
  };
  const canUploadAreaFiles = (area?: string | null, subcategory?: string | null) => canEditAreaSubcategory(area, subcategory);
  const canDeleteOtherReceipt = (receipt?: any | null) => {
    return Boolean(receipt && isProjectAdmin);
  };
  const renderExpenseInvoiceCell = (item: any, collectionName: PaymentCollection) => (
    <ExpenseInvoiceCell
      scope={id ? { projectId: id, collectionName, itemId: item.id } : null}
      item={item}
      canManage={canManageItemFiles(item, collectionName)}
      canRemove={isProjectAdmin}
      uploadingInvoice={!!uploadingInvoices[`${collectionName}-${item.id}`]}
      generatingLink={!!generatingInvoiceLinks[`${collectionName}-${item.id}`]}
      onUploadInvoice={(file) => uploadInvoiceForExpense(item, file, collectionName)}
      onRemoveInvoice={(invoice) => removeInvoiceFromExpense(item, invoice, collectionName)}
      onRemoveSharedInvoice={(recordId) => removeSharedInvoiceFile(item, recordId, collectionName)}
      onCreateInvoiceLink={() => createInvoiceUploadLink(item, collectionName)}
    />
  );
  const renderExpenseReceiptsCell = (item: any, collectionName: PaymentCollection) => (
    <ExpenseReceiptsCell
      item={item}
      canManage={canManageItemFiles(item, collectionName)}
      uploadingReceipt={!!uploadingInvoices[`other-${collectionName}-${item.id}`]}
      onUploadReceipt={(file) => uploadOtherReceiptForExpense(item, file, collectionName)}
      onRemoveReceipt={(receipt) => removeOtherReceiptFromExpense(item, receipt, collectionName)}
      canRemoveReceipt={canDeleteOtherReceipt}
      onReceiptDragEnter={() => setDragOverExpenseId(null)}
    />
  );
  const renderMobileExpenseDocuments = (item: any, collectionName: PaymentCollection) => (
    <MobileExpenseDocuments
      scope={id ? { projectId: id, collectionName, itemId: item.id } : null}
      item={item}
      canManage={canManageItemFiles(item, collectionName)}
      canRemove={isProjectAdmin}
      uploadingInvoice={!!uploadingInvoices[`${collectionName}-${item.id}`]}
      uploadingReceipt={!!uploadingInvoices[`other-${collectionName}-${item.id}`]}
      generatingLink={!!generatingInvoiceLinks[`${collectionName}-${item.id}`]}
      onUploadInvoice={(file) => uploadInvoiceForExpense(item, file, collectionName)}
      onUploadReceipt={(file) => uploadOtherReceiptForExpense(item, file, collectionName)}
      onRemoveInvoice={(invoice) => removeInvoiceFromExpense(item, invoice, collectionName)}
      onRemoveSharedInvoice={(recordId) => removeSharedInvoiceFile(item, recordId, collectionName)}
      onRemoveReceipt={(receipt) => removeOtherReceiptFromExpense(item, receipt, collectionName)}
      onCreateInvoiceLink={() => createInvoiceUploadLink(item, collectionName)}
    />
  );
  const renderDistribution = (item: AreaExpense, collectionName: PaymentCollection) => {
    if (!project?.shootRevision || isInternalBudgetEstimate(item)) return null;
    const budget = collectionName === 'budgetItems';
    const editable = budget ? canEditMainBudget && !activeAreas.includes(item.area)
      : canEditAreaExpense(item) && (isProjectAdmin || canEditScopedExpenseDetails(item, user?.uid || '', currentUserEmail));
    const state = { scope: loadScope, area: item.area, subcategory: item.subcategory, collectionName };
    if (item.shootShare) return <LocalShare item={item}
      edit={editable ? () => setShootDialog({ ...state, existing: item, editDescription: true }) : undefined}
      modify={(budget ? editable : canEditAreaExpense(item)) ? () => setShootDialog({ ...state, existing: item }) : undefined}
      correct={editable ? () => setShootDialog({ ...state, correction: item }) : undefined} />;
    return editable && Number(item.total) > 0 && <button type="button"
      className="mt-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-1 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
      onClick={() => setShootDialog({ ...state, existing: item })}>Distribuir</button>;
  };

  const renderMobileExpenseCard = ({
    item,
    collectionName,
    onUpdate,
    onDelete,
    canEdit,
    canDelete,
    canCopyProviderInfo,
  }: {
    item: any;
    collectionName: PaymentCollection;
    onUpdate: (itemId: string, updates: any) => Promise<void>;
    onDelete: (itemId: string) => Promise<void>;
    canEdit: boolean;
    canDelete: boolean;
    canCopyProviderInfo: boolean;
  }) => (
    <div
      key={`mobile-${collectionName}-${item.id}`}
      onDragEnter={(event) => {
        if (!isFileDrag(event) || !canManageItemFiles(item, collectionName)) return;
        event.preventDefault();
        setDragOverExpenseId(item.id);
      }}
      onDragOver={(event) => {
        if (!isFileDrag(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = canManageItemFiles(item, collectionName) ? 'copy' : 'none';
        if (canManageItemFiles(item, collectionName)) setDragOverExpenseId(item.id);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragOverExpenseId(null);
      }}
      onDrop={(event) => {
        if (isFileDrag(event) && canManageItemFiles(item, collectionName)) {
          handleInvoiceDrop(event, item, collectionName);
        }
      }}
      className={cn(
        'expense-card relative rounded-xl border bg-white p-3 transition-colors',
        expenseNeedsProviderRegistration(item, providers, registrationEvidence) && '!border-amber-200 !bg-amber-50/60',
        dragOverExpenseId === item.id
          ? 'border-emerald-400 bg-emerald-50 ring-2 ring-emerald-300'
          : 'border-slate-300',
      )}
    >
      {dragOverExpenseId === item.id && <InvoiceDropOverlay />}
      <div className="flex items-start justify-between gap-1.5">
        <div className="min-w-0 flex-1">
          <BudgetRowCell
            item={item}
            providers={providers} registrationEvidence={registrationEvidence}
            onUpdate={onUpdate}
            onDelete={onDelete}
            type="provider" collectionName={collectionName}
            canCopyProviderInfo={canCopyProviderInfo}
            onCreateProviderInvite={(row) => createProviderInviteForItem(row, collectionName)}
            onDetachProviderInvite={isProjectAdmin ? row => detachProviderInviteForItem(row, collectionName) : undefined}
            creatingProviderInvite={!!generatingProviderInviteLinks[`${collectionName}-${item.id}`]}
            disabled={!canEdit}
          />
          <div className="mt-0.5">
            <BudgetRowCell item={item} onUpdate={saveBudgetDetails} type="description" disabled={!canEdit || !!item.shootShare} />
            {renderDistribution(item, collectionName)}
          </div>
        </div>
        <MobileExpenseAmount item={item} paidAmount={getPaymentTotal(item)}
          canEdit={canEdit && !item.shootShare && (!hasRecordedPayment(item) || isUnpaidAmountCorrection(item, { total: item.total }, isProjectAdmin))}
          onUpdate={(rowId, updates) => collectionName === 'budgetItems' ? updateBudgetItem(rowId, updates, true) : updateAreaExpense(rowId, updates, true)} />
      </div>

      <InvoiceNotice item={item} />
      <div className="expense-actions">
        <div className="expense-date">
          {renderPaymentScheduleCell(item, collectionName, !canEditPaymentDateForItem(item, collectionName))}
        </div>
        {renderMobileExpenseDocuments(item, collectionName)}
        <ExpensePayment item={item} disabled={!canViewPaymentForItem(item, collectionName)} onClick={() => openPaymentModal(item, collectionName)} />
        {canDelete && (
          <button
            type="button"
            onClick={() => onDelete(item.id)}
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-red-100 bg-red-50 text-red-600"
            aria-label="Eliminar gasto" title="Eliminar gasto"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
  const collaboratorEmails = collaborators.map((col) => normalizeEmail(col.email));
  const ownerEmail = normalizeEmail(project?.createdByEmail);
  const visiblePermissionCollaborators = isProjectAdmin
    ? collaborators
    : collaborators.filter((col) => col.role === 'jefe_area' || col.role === 'jefe_produccion');
  const [scopedTeamCandidate, setScopedTeamCandidate] = useState<any>(null);
  useEffect(() => {
    setScopedTeamCandidate(null);
    const email = normalizeEmail(newCollaboratorSearch);
    if (!id || isProjectAdmin || !showAddCollaborator || !canManageProjectAccess || !email.includes('@')) return;
    let stopped = false;
    const timer = window.setTimeout(() => {
      void providerFinanceRequest({ action: 'projectTeamCandidate', projectId: id, email }).then(result => {
        if (!stopped) setScopedTeamCandidate((result as { candidate: any }).candidate);
      }).catch(() => { if (!stopped) setScopedTeamCandidate(null); });
    }, 300);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [id, isProjectAdmin, showAddCollaborator, canManageProjectAccess, newCollaboratorSearch]);
  const filteredAvailableUsers = (isProjectAdmin ? availableUsers : scopedTeamCandidate ? [scopedTeamCandidate] : [])
    .filter((candidate) => {
      const email = normalizeEmail(candidate.email);
      if (!email) return false;
      if (email === ownerEmail) return false;
      if (collaboratorEmails.includes(email)) return false;
      return matchesSmartSearch(newCollaboratorSearch, candidate.displayName, candidate.email);
    })
    .slice(0, 8);

  const assignableSubcategoryOptions = React.useMemo(() => {
    const allowedParentAreas = isProjectAdmin ? categories : safeArray(userPermissions?.allowedCategories);
    const delegatedSubcategories = safeArray(userPermissions?.allowedSubcategories);

    const options = activeAreas.flatMap((area) => (
      (areaExpenseSubcategoriesByArea[area] || [])
        .map(cleanAreaExpenseSubcategory)
        .filter(Boolean)
        .map((subcategory) => ({
          key: areaSubcategoryKey(area, subcategory),
          area,
          subcategory,
          budget: getAreaSubcategoryBudgetEntry(area, subcategory).budget,
        }))
    ));
    return Array.from(new Map(options.map((item) => [item.key, item])).values())
      .filter((item: any) => (
        isProjectAdmin
          ? allowedParentAreas.includes(item.area)
          : canViewProjectSubcategory(false, userPermissions, item.area, item.subcategory)
      ))
      .sort((a: any, b: any) => `${a.area} ${a.subcategory}`.localeCompare(`${b.area} ${b.subcategory}`, 'es'));
  }, [activeAreas, areaExpenseSubcategoriesByArea, categories, isProjectAdmin, project?.areaExpenseSubcategoryBudgets, userPermissions]);

  const filteredSourceProjects = React.useMemo(() => {
    const term = normalizeSearchText(copyBudgetSearch);
    if (!term) return sourceProjects;
    return sourceProjects.filter((sourceProject) => normalizeSearchText(
      [sourceProject.name, sourceProject.clientName, sourceProject.status].filter(Boolean).join(' ')
    ).includes(term));
  }, [copyBudgetSearch, sourceProjects]);

  const cashResponsibles = React.useMemo(() => {
    const recipients = new Map<string, Collaborator>();

    collaborators
      .filter((col) => col.role === 'admin' || col.role === 'jefe_produccion' || col.role === 'jefe_area')
      .forEach((col) => {
        const email = normalizeEmail(col.email);
        if (!email) return;
        recipients.set(email, {
          ...col,
          email,
          displayName: col.displayName || col.email,
        });
      });

    // Los administradores generales tienen acceso a todos los proyectos aunque no
    // necesariamente exista para ellos un documento en collaborators.
    availableUsers
      .filter((candidate) => candidate.role === 'admin')
      .forEach((candidate) => {
        const email = normalizeEmail(candidate.email);
        if (!email || recipients.has(email)) return;
        recipients.set(email, {
          uid: candidate.id,
          email,
          displayName: candidate.displayName || candidate.email,
          role: 'admin',
          allowedTabs: [...PROJECT_TAB_IDS],
          allowedCategories: categories,
        });
      });

    const ownerEmail = normalizeEmail(project?.createdByEmail);
    if (ownerEmail && recipients.get(ownerEmail)?.role !== 'admin') {
      recipients.set(ownerEmail, {
        uid: project?.createdBy,
        email: ownerEmail,
        displayName: availableUsers.find((candidate) => normalizeEmail(candidate.email) === ownerEmail)?.displayName || ownerEmail,
        role: 'admin',
        allowedTabs: [...PROJECT_TAB_IDS],
        allowedCategories: categories,
      });
    }

    return Array.from(recipients.values())
      .sort((a, b) => (a.displayName || a.email).localeCompare(b.displayName || b.email, 'es'));
  }, [availableUsers, categories, collaborators, project?.createdBy, project?.createdByEmail]);

  const cashBalanceByEmail = React.useMemo(() => calculateCashBalances(cashMovements), [cashMovements]);
  const cashSummaryByEmail = React.useMemo(() => calculateCashBoxSummaries(cashMovements), [cashMovements]);

  const currentCashBalance = cashSummaryByEmail.get(currentUserEmail)?.balance || 0;
  const currentAvailableCashBalance = cashSummaryByEmail.get(currentUserEmail)?.available || 0;
  const hasAssignedCashBox = cashBalanceByEmail.has(currentUserEmail);
  const availableReturnBalance = Math.max(0, currentAvailableCashBalance);
  const paymentCashBoxOptions = React.useMemo(() => buildPaymentCashBoxOptions({
    isProjectAdmin,
    hasPersonalCashBox: hasAssignedCashBox,
    personalBalance: currentAvailableCashBalance,
    currentUserEmail,
    currentUserName,
  }), [hasAssignedCashBox, currentAvailableCashBalance, currentUserEmail, currentUserName, isProjectAdmin]);
  const generalCashSummary = React.useMemo(() => calculateGeneralCashSummary(cashMovements), [cashMovements]);
  const generalCashMovements = React.useMemo(() => (
    [...generalCashSummary.movements].sort((a, b) => {
      const ad = a.createdAt?.seconds ? a.createdAt.seconds : new Date(a.date || 0).getTime() / 1000;
      const bd = b.createdAt?.seconds ? b.createdAt.seconds : new Date(b.date || 0).getTime() / 1000;
      return bd - ad;
    })
  ), [generalCashSummary.movements]);
  const pendingCashDeliveries = React.useMemo(() => (
    cashMovements
      .filter((movement) => (
        isPendingCashReceipt(movement)
        && normalizeEmail(movement.toUserEmail) === currentUserEmail
      ))
      .sort((a, b) => {
        const ad = a.createdAt?.seconds ? a.createdAt.seconds : new Date(a.date || 0).getTime() / 1000;
        const bd = b.createdAt?.seconds ? b.createdAt.seconds : new Date(b.date || 0).getTime() / 1000;
        return bd - ad;
      })
  ), [cashMovements, currentUserEmail]);
  const pendingCashReturns = React.useMemo(() => (
    cashMovements.filter((movement) => canConfirmGeneralCashReturn(movement, currentUserEmail, isProjectAdmin))
  ), [cashMovements, currentUserEmail, isProjectAdmin]);
  const cashTransferOpen = cashMovementDialog === 'transferencia';
  const cashRecipientState = cashRecipients?.scope === loadScope ? cashRecipients : undefined;
  const transferRecipients = cashRecipientState?.entries?.transfers || [];
  const selectedTransferRecipient = transferRecipients.find(person => person.email === cashTransferTargetEmail)?.email || '';

  useEffect(() => {
    if (!id || !cashTransferOpen) return;
    let active = true;
    setCashRecipients({ scope: loadScope });
    void readProjectCashRecipients(db, id).then(entries => {
      if (active) setCashRecipients({ scope: loadScope, entries });
    }).catch(() => {
      if (active) setCashRecipients({ scope: loadScope, error: 'No pudimos cargar los destinatarios. Cerrá y volvé a abrir el formulario.' });
    });
    return () => { active = false; };
  }, [id, cashTransferOpen, loadScope]);

  const visibleCashRows = React.useMemo(() => (
    cashLedgerPeople(cashResponsibles, cashMovements)
      .filter((responsible) => (
        canViewGeneralCash
        || normalizeEmail(responsible.email) === currentUserEmail
      ))
      .map((responsible) => {
        const email = normalizeEmail(responsible.email);
        const movements = cashMovements
          .filter((movement) => (
            (normalizeEmail(movement.fromUserEmail) === email
              || (movement.type !== 'devolucion' && normalizeEmail(movement.toUserEmail) === email))
            && !((movement.type === 'pago' || movement.type === 'reintegro') && movement.cashAccount === GENERAL_CASH_ACCOUNT)
          ))
          .sort((a, b) => {
            const ad = a.createdAt?.seconds ? a.createdAt.seconds : new Date(a.date || 0).getTime() / 1000;
            const bd = b.createdAt?.seconds ? b.createdAt.seconds : new Date(b.date || 0).getTime() / 1000;
            return bd - ad;
          });
        return {
          responsible,
          email,
          movements,
          balance: cashSummaryByEmail.get(email)?.balance || 0,
          availableBalance: cashSummaryByEmail.get(email)?.available || 0,
          pendingOutgoing: cashSummaryByEmail.get(email)?.pendingOutgoing || 0,
          pendingIncoming: cashSummaryByEmail.get(email)?.pendingIncoming || 0,
        };
      })
      .filter(row => row.movements.length > 0 || row.balance !== 0 || row.email === currentUserEmail)
  ), [cashSummaryByEmail, cashMovements, cashResponsibles, currentUserEmail, canViewGeneralCash]);
  const activeCashBox = resolveCashBoxSelection(selectedCashBox, canViewGeneralCash, currentUserEmail, visibleCashRows.map(row => row.email));

  useEffect(() => {
    if (!cashRecipientEmail && cashResponsibles.length > 0) {
      setCashRecipientEmail(cashResponsibles[0].email);
    }
  }, [cashRecipientEmail, cashResponsibles]);

  useEffect(() => {
    setCashTransferTargetEmail('');
    setCashMovementDialog(null);
    setIsCreatingOwnCashMovement(false);
  }, [loadScope]);

  const providerSaldosByArea = React.useMemo(() => {
    const allowedCategories = isProjectAdmin ? categories : safeArray(userPermissions?.allowedCategories);
    const canSeeArea = (area?: string) => isProjectAdmin || allowedCategories.includes(area || '');
    const providerById = new Map(providers.map((provider) => [provider.id, provider]));
    const providersByName = new Map<string, any[]>();

    providers.forEach((provider) => {
      const key = normalizeText(providerDisplayName(provider));
      if (!key) return;
      providersByName.set(key, [...(providersByName.get(key) || []), provider]);
    });

    const resolveProvider = (providerId?: string, providerName?: string) => {
      const provider = providerId ? providerById.get(providerId) : null;
      if (provider) return provider;

      const matches = providersByName.get(normalizeText(providerName));
      return matches?.length === 1 ? matches[0] : null;
    };

    const saldosMap = new Map<string, { 
      id: string, 
      area: string,
      provider: any | null,
      name: string, 
      cuit: string,
      cbu: string, 
      budgeted: number, 
      spent: number, 
      paid: number,
      debt: number,
      entries: Array<{
        id: string;
        collectionName: PaymentCollection;
        item: any;
        description: string;
        total: number;
        paid: number;
        invoice?: any;
        invoices: ExpenseInvoiceDocument[];
        otherReceipts?: any[];
      }>;
    }>();

    const ensureSaldo = (area: string, providerId?: string, providerName?: string) => {
      const provider = resolveProvider(providerId, providerName);
      const canonicalProviderId = provider?.id || providerId || normalizeText(providerName) || 'sin_proveedor';
      const key = `${area}__${canonicalProviderId}`;
      if (!saldosMap.has(key)) {
        saldosMap.set(key, {
          id: key,
          area,
          provider: provider || null,
          name: providerName || (provider ? providerDisplayName(provider) : 'Sin proveedor'),
          cuit: normalizeDigits(provider?.cuit || provider?.cuitNormalized || ''),
          cbu: provider?.bankAccount_cbu || provider?.bankAccount || '',
          budgeted: 0,
          spent: 0,
          paid: 0,
          debt: 0,
          entries: []
        });
      }

      return saldosMap.get(key)!;
    };

    budgetItems.forEach(item => {
      if (!canSeeArea(item.area)) return;
      const s = ensureSaldo(item.area || 'Sin area', item.providerId, item.providerName);
      s.budgeted += item.total || 0;

      if (!activeAreas.includes(item.area) && !isInternalBudgetEstimate(item)) {
        s.spent += item.total || 0;
        const itemPaid = getPaymentTotal(item);
        s.paid += itemPaid;
        s.entries.push({
          id: item.id,
          collectionName: 'budgetItems',
          item,
          description: item.description || 'Partida de presupuesto',
          total: Number(item.total) || 0,
          paid: itemPaid,
          invoice: getExpenseInvoices(item)[0],
          invoices: getExpenseInvoices(item),
          otherReceipts: Array.isArray(item.otherReceipts) ? item.otherReceipts : [],
        });
      }
    });

    areaExpenses.forEach(item => {
      if (!canSeeAreaSubcategory(item.area, item.subcategory)) return;
      const s = ensureSaldo(item.area || 'Sin area', item.providerId, item.providerName);
      s.spent += item.total || 0;
      
      const itemPaid = getPaymentTotal(item);
      s.paid += itemPaid;
      s.entries.push({
        id: item.id,
        collectionName: 'areaExpenses',
        item,
        description: item.description || 'Gasto de area',
        total: Number(item.total) || 0,
        paid: itemPaid,
        invoice: getExpenseInvoices(item)[0],
        invoices: getExpenseInvoices(item),
        otherReceipts: Array.isArray(item.otherReceipts) ? item.otherReceipts : [],
      });
    });

    const rows = Array.from(saldosMap.values())
      .map(s => ({
        ...s,
        debt: s.spent - s.paid
      }))
      .filter(s => s.spent > 0 || s.paid > 0)
      .sort((a, b) => {
        const areaDiff = categories.indexOf(a.area) - categories.indexOf(b.area);
        if (areaDiff !== 0) return areaDiff;
        return b.debt - a.debt;
      });

    const orderedAreas = Array.from(new Set([...categories, ...rows.map(row => row.area)]));

    return orderedAreas
      .map(area => ({
        area,
        rows: rows.filter(row => row.area === area),
      }))
      .filter(group => group.rows.length > 0);
  }, [activeAreas, areaExpenses, budgetItems, categories, isProjectAdmin, providers, userPermissions]);

  const providerSaldos = providerSaldosByArea.flatMap(group => group.rows);

  const thirdPartyBalances = React.useMemo(() => {
    const allowedCategories = isProjectAdmin ? categories : safeArray(userPermissions?.allowedCategories);
    const rows: Array<{ key: string; name: string; area: string; description: string; amount: number; reimbursed: number; debt: number; item: any; collectionName: PaymentCollection }> = [];
    const collect = (item: any, collectionName: PaymentCollection) => {
      if (collectionName === 'areaExpenses' ? !canSeeAreaSubcategory(item.area, item.subcategory) : !isProjectAdmin && !allowedCategories.includes(item.area || '')) return;
      (Array.isArray(item.paymentHistory) ? item.paymentHistory : []).forEach((payment: Payment, index: number) => {
        if (!isThirdPartyPayment(payment)) return;
        const reimbursed = getRecordedReimbursedCents(payment);
        rows.push({
          key: `${collectionName}-${item.id}-${payment.id || index}`,
          name: payment.thirdPartyPayerName || 'Persona sin identificar',
          area: item.area || 'Sin area', description: item.description || 'Gasto',
          amount: Number(payment.amount) || 0,
          reimbursed: reimbursed / 100,
          debt: Math.max(0, Math.round((Number(payment.amount) || 0) * 100) - reimbursed) / 100,
          item, collectionName,
        });
      });
    };
    areaExpenses.forEach((item) => collect(item, 'areaExpenses'));
    budgetItems.filter((item) => !activeAreas.includes(item.area)).forEach((item) => collect(item, 'budgetItems'));
    return rows;
  }, [activeAreas, areaExpenses, budgetItems, categories, isProjectAdmin, userPermissions]);

  const filteredProviderSaldosByArea = React.useMemo(() => filterProviderBalances(providerSaldosByArea, financeSearch, financeStatusFilter),
    [financeSearch, financeStatusFilter, providerSaldosByArea]);

  const paymentScheduleLines = React.useMemo<ProjectPaymentScheduleLine[]>(() => (
    providerSaldos.flatMap(saldo => saldo.entries.flatMap(entry => (
      expensePayableEntries(entry.item).map(({ onlyReimbursement, ...line }) => ({
        ...line,
        id: entry.collectionName + '-' + line.id,
        collectionName: entry.collectionName,
        item: entry.item,
        projectId: project?.id,
        projectName: project?.name || 'Proyecto actual',
        area: saldo.area,
        providerName: onlyReimbursement ? line.providerName || 'Persona sin identificar' : saldo.name,
        providerCuit: onlyReimbursement ? '' : saldo.cuit,
        cbu: onlyReimbursement ? '' : saldo.cbu,
        paymentDate: onlyReimbursement ? entry.item?.paymentDate : line.paymentDate,
        source: onlyReimbursement ? 'Reintegro a tercero' : entry.collectionName === 'areaExpenses' ? 'Gestion por Areas' : 'Presupuesto Principal',
        invoice: onlyReimbursement ? undefined : entry.invoice,
      }))
    )))
    .filter(line => line.debt > 0.01)
    .sort((a, b) => a.providerName.localeCompare(b.providerName, 'es'))
  ), [project?.id, project?.name, providerSaldos]);

  const paymentScheduleCalendarDays = React.useMemo(() => (
    buildPaymentCalendarDays(paymentScheduleLines, paymentScheduleAnchor)
  ), [paymentScheduleAnchor, paymentScheduleLines]);

  const selectedPaymentBucket = React.useMemo(() => {
    if (paymentScheduleCalendarDays.length === 0) return null;
    return paymentScheduleCalendarDays.find((bucket) => bucket.key === selectedPaymentBucketKey)
      || paymentScheduleCalendarDays.find((bucket) => bucket.isToday)
      || paymentScheduleCalendarDays.find((bucket) => bucket.isCurrentMonth)
      || paymentScheduleCalendarDays[0];
  }, [paymentScheduleCalendarDays, selectedPaymentBucketKey]);

  const paymentScheduleStats = React.useMemo(() => {
    const periodLines = paymentScheduleCalendarDays
      .filter((bucket) => bucket.isCurrentMonth)
      .flatMap((bucket) => bucket.lines);
    const todayLines = getTodayLines(paymentScheduleLines);
    const overdueLines = getOverdueLines(paymentScheduleLines);
    const unscheduledLines = getUnscheduledLines(paymentScheduleLines);

    return {
      periodLines,
      periodDebt: sumDebt(periodLines),
      todayLines,
      todayDebt: sumDebt(todayLines),
      overdueLines,
      overdueDebt: sumDebt(overdueLines),
      unscheduledLines,
      unscheduledDebt: sumDebt(unscheduledLines),
    };
  }, [paymentScheduleCalendarDays, paymentScheduleLines]);

  const paymentScheduleMaxDayTotal = React.useMemo(() => (
    Math.max(
      0,
      ...paymentScheduleCalendarDays
        .filter((bucket) => bucket.isCurrentMonth && bucket.total > 0)
        .map((bucket) => bucket.total)
    )
  ), [paymentScheduleCalendarDays]);

  const projectDocuments = React.useMemo(() => {
    const docs: Array<{
      id: string;
      family: 'contratos' | 'seguros' | 'locaciones';
      type: string;
      area: string;
      providerName: string;
      providerId?: string;
      description: string;
      fileName: string;
      url: string;
      amount: number;
      source: string;
      uploadedAt?: any;
      paymentDate?: string;
      expirationDate?: string;
      sourceDocumentId?: string;
      contentType?: string;
    }> = [];

    manualProjectDocuments.forEach((document) => {
      if (documentCategory(document) === null) return;
      docs.push({
        id: `manual-${document.id}`,
        sourceDocumentId: document.id,
        contentType: document.contentType,
        family: document.family || 'contratos',
        type: document.type || document.subtype || 'Documento',
        area: document.area || 'General',
        providerName: document.providerName || 'Sin proveedor',
        providerId: document.providerId || '',
        description: document.title || document.notes || document.subtype || 'Documento',
        fileName: document.originalFileName || document.fileName || 'Documento',
        url: document.url,
        amount: 0,
        source: document.expirationDate ? `Carga manual / vence ${document.expirationDate}` : 'Carga manual',
        expirationDate: document.expirationDate,
        uploadedAt: document.createdAt,
      });
    });

    return docs.sort((a, b) => {
      const typeDiff = a.type.localeCompare(b.type);
      if (typeDiff !== 0) return typeDiff;
      return a.providerName.localeCompare(b.providerName, 'es');
    });
  }, [manualProjectDocuments]);

  const allProjectAreaProviderRows = React.useMemo(() => {
    const byProvider = new Map<string, { provider: any; areas: Set<string>; concepts: Set<string> }>();

    budgetItems.forEach((item) => {
      if (!item.providerId) return;
      const provider = providers.find(candidate => candidate.id === item.providerId);
      if (!provider) return;

      if (!byProvider.has(item.providerId)) {
        byProvider.set(item.providerId, {
          provider,
          areas: new Set<string>(),
          concepts: new Set<string>(),
        });
      }

      const row = byProvider.get(item.providerId)!;
      if (item.area) row.areas.add(item.area);
      if (item.description) row.concepts.add(item.description);
    });

    areaExpenses.forEach((expense) => {
      if (!canSeeAreaSubcategory(expense.area, expense.subcategory) || !expense.providerId) return;
      const provider = providers.find(item => item.id === expense.providerId);
      if (!provider) return;

      if (!byProvider.has(expense.providerId)) {
        byProvider.set(expense.providerId, {
          provider,
          areas: new Set<string>(),
          concepts: new Set<string>(),
        });
      }

      const row = byProvider.get(expense.providerId)!;
      if (expense.area) row.areas.add(expense.area);
      if (expense.description) row.concepts.add(expense.description);
    });

    return Array.from(byProvider.values())
      .map(row => ({
        provider: row.provider,
        areas: Array.from(row.areas).sort(),
        concepts: Array.from(row.concepts).sort(),
      }))
      .sort((a, b) => providerDisplayName(a.provider).localeCompare(providerDisplayName(b.provider), 'es'));
  }, [areaExpenses, budgetItems, providers, isProjectAdmin, userPermissions]);

  const canExportPayroll = canSeeFullPayroll || safeArray(userPermissions?.allowedCategories).some(isProductionArea);
  const hasExportOptions = isProjectAdmin || canExportPayroll;

  const exportNomina = (format: 'xlsx' | 'csv') => {
    const rows = allProjectAreaProviderRows.map(row => {
      const { Categoria, Origen, ...nominaRow } = providerExportRow(row.provider, {
        Areas: row.areas.join(', '),
      });
      return nominaRow;
    });

    if (rows.length === 0) {
      alert('No hay proveedores cargados en Gestion por Areas para exportar.');
      return;
    }

    if (format === 'csv') {
      downloadCsv(rows, `nomina_proveedores_${project?.name || 'proyecto'}.csv`);
    } else {
      downloadXlsx(rows, 'Nomina', `nomina_proveedores_${project?.name || 'proyecto'}.xlsx`);
    }
  };

  const exportMainBudget = (format: 'xlsx' | 'csv') => {
    const rows: Record<string, any>[] = budgetItems.map(item => {
      const providerPaid = getPaymentTotal(item);
      const reimbursementDebt = getItemReimbursementBalance(item);
      return {
      Tipo: 'Partida',
      'Presupuesto asignado': '',
      Area: item.area || '',
      Proveedor: item.providerName || '',
      Descripcion: item.description || '',
      Unidad: item.unit || '',
      Cantidad: item.quantity || 0,
      'P Unitario': item.unitPrice || 0,
      Total: expenseCost(item),
      'Total compartido': item.shootShare ? item.total : '',
      'Fecha Pago': item.paymentDate ? formatDate(item.paymentDate) : '',
      'Rodaje a Pago': getPaymentLeadTimeLabel(item.paymentDate, getShootingEndDate(project)),
      Pagado: item.paid ? 'Si' : 'No',
      'Pagado por empresa': getCompanyPaid(item),
      'Deuda proveedor': Math.max(0, (Number(item.total) || 0) - providerPaid),
      'Reintegros pendientes': reimbursementDebt,
      Deuda: Math.max(0, (Number(item.total) || 0) - providerPaid) + reimbursementDebt,
      Orden: item.order || 0,
      };
    });

    for (const cost of incomingBudget) rows.push({
      Tipo: 'Rodaje compartido', 'Presupuesto asignado': '', Area: cost.area, Descripcion: cost.description || 'Rodaje compartido',
      Total: cost.amount, 'Total compartido': cost.total ?? '', 'Pagado por empresa': 0, 'Deuda proveedor': 0, Deuda: 0,
    });
    const allocations = categoryBudgetExportRows(project);
    if (format === 'csv') {
      const emptyDetail = Object.fromEntries(Object.keys(rows[0] || { Area: '', Total: '', Descripcion: '' }).map(key => [key, '']));
      downloadCsv([...rows, ...allocations.map(row => ({ ...emptyDetail, ...row }))], `presupuesto_principal_${project?.name || 'proyecto'}.csv`);
    } else {
      downloadXlsx(rows, 'Presupuesto Principal', `presupuesto_principal_${project?.name || 'proyecto'}.xlsx`, allocations.length ? [{ name: 'Asignaciones globales', rows: allocations }] : []);
    }
  };

  const exportAreaBudget = (format: 'xlsx' | 'csv') => {
    const rows = areaExpenses.filter(item => canSeeAreaSubcategory(item.area, item.subcategory)).map(item => {
      const paid = getPaymentTotal(item);
      const reimbursementDebt = getItemReimbursementBalance(item);
      return {
        Area: item.area || '',
        Subcategoria: cleanAreaExpenseSubcategory(item.subcategory),
        Proveedor: item.providerName || '',
        Descripcion: item.description || '',
        Unidad: item.unit || '',
        Cantidad: item.quantity || 0,
        'P Unitario': item.unitPrice || 0,
        Total: expenseCost(item),
        'Total compartido': item.shootShare ? item.total : '',
        'Fecha Pago': item.paymentDate ? formatDate(item.paymentDate) : '',
        'Rodaje a Pago': getPaymentLeadTimeLabel(item.paymentDate, getShootingEndDate(project)),
        Pagado: paid,
        'Pagado por empresa': getCompanyPaid(item),
        'Deuda proveedor': Math.max(0, (Number(item.total) || 0) - paid),
        'Reintegros pendientes': reimbursementDebt,
        Deuda: Math.max(0, (Number(item.total) || 0) - paid) + reimbursementDebt,
        Factura: getExpenseInvoices(item).map((invoice) => invoice.url).filter(Boolean).join(' | '),
        Actualizado: formatExportDate(item.updatedAt),
      };
    });

    const exportRows = [...rows, ...shootCosts(project).map(cost => ({
      Area: cost.area, Subcategoria: cost.subcategory, Descripcion: cost.description || 'Rodaje compartido',
      Total: cost.amount, 'Total compartido': cost.total ?? '', Pagado: 0, Deuda: 0,
    }))];
    if (format === 'csv') {
      downloadCsv(exportRows, `gestion_por_areas_${project?.name || 'proyecto'}.csv`);
    } else {
      downloadXlsx(exportRows, 'Gestion por Areas', `gestion_por_areas_${project?.name || 'proyecto'}.xlsx`);
    }
  };

  const resultIncidences = React.useMemo(() => resolveResultIncidences(project?.resultIncidences), [project?.resultIncidences]);

  const projectResult = React.useMemo(
    () => calculateProjectResult(project, budgetItems, areaExpenses),
    [areaExpenses, budgetItems, project],
  );
  const resultCategoryTotals = projectResult.categoryTotals;

  const executiveTotal = resultCategoryTotals
    .filter((item) => isExecutiveArea(item.area))
    .reduce((acc, item) => acc + item.total, 0);
  const postProductionTotal = resultCategoryTotals
    .filter((item) => isPostProductionArea(item.area))
    .reduce((acc, item) => acc + item.total, 0);
  const executiveCategoryRows = resultCategoryTotals.filter((item) => isExecutiveArea(item.area));
  const postProductionCategoryRows = resultCategoryTotals.filter((item) => isPostProductionArea(item.area));
  const productionCategoryTotals = resultCategoryTotals.filter((item) => !isExecutiveArea(item.area) && !isPostProductionArea(item.area));
  const productionTotal = productionCategoryTotals.reduce((acc, item) => acc + item.total, 0);
  const directCostTotal = projectResult.directCostTotal;
  const saleValue = projectResult.saleValue;
  const incidenceRows = RESULT_INCIDENCES.map((incidence) => {
    const percent = Number(resultIncidences[incidence.id]) || 0;
    return {
      ...incidence,
      percent,
      amount: saleValue * (percent / 100),
    };
  });
  const expenseIncidenceRows = incidenceRows.filter((item) => item.id !== 'margen');
  const incidenceTotal = projectResult.expenseIncidenceTotal;
  const totalCost = projectResult.totalCost;
  const estimatedMargin = projectResult.estimatedMargin;
  const margin = projectResult.margin;

  const updateResultIncidence = async (incidenceId: string, value: number) => {
    if (!id || !isProjectAdmin) return;
    const nextIncidences = {
      ...resultIncidences,
      [incidenceId]: Math.max(0, Number(value) || 0),
    };
    await updateDoc(doc(db, 'projects', id), {
      resultIncidences: nextIncidences,
      updatedAt: serverTimestamp(),
    });
    setProject({ ...project, resultIncidences: nextIncidences });
  };

  const projectKeyPeople = React.useMemo(() => {
    const assignments = project?.keyPeople || {};
    return PROJECT_KEY_PEOPLE.map((role) => {
      const providerId = assignments?.[role.id]?.providerId || '';
      const provider = providers.find((item) => item.id === providerId) || null;
      return {
        ...role,
        providerId,
        provider,
      };
    });
  }, [project?.keyPeople, providers]);

  const updateProjectKeyPerson = async (roleId: string, providerId: string) => {
    if (!id || !isProjectAdmin) return;
    const provider = providers.find((item) => item.id === providerId);
    const nextKeyPeople = {
      ...(project?.keyPeople || {}),
      [roleId]: provider
        ? { providerId: provider.id, providerName: providerDisplayName(provider) }
        : { providerId: '', providerName: '' },
    };

    await updateDoc(doc(db, 'projects', id), {
      keyPeople: nextKeyPeople,
      updatedAt: serverTimestamp(),
    });
    setProject({ ...project, keyPeople: nextKeyPeople });
  };

  const areaSummaryRows = React.useMemo(() => {
    const targetAreas = isProjectAdmin
      ? categories
      : categories.filter((area) => (
          safeArray(userPermissions?.allowedCategories).includes(area)
          || userAllowedSubcategories.some((key) => areaFromSubcategoryKey(key) === area && canViewProjectSubcategory(false, userPermissions, area, key.split('||')[1]))
        ));

    return targetAreas
      .map((area) => {
        const canReadWholeArea = canSeeFullArea(area);
        const areaAssigned = canReadWholeArea ? getCategoryBudget(project, budgetItems, area) : 0;
        const subcategoryAssigned = canReadWholeArea
          ? 0
          : (areaExpenseSubcategoriesByArea[area] || []).filter(sub => canSeeAreaSubcategory(area, sub)).map(sub => areaSubcategoryKey(area, sub))
              .filter((key) => areaFromSubcategoryKey(key) === area)
              .reduce((acc, key) => {
                const subcategory = key.split('||')[1] || '';
                return acc + (Number(getAreaSubcategoryBudgetEntry(area, subcategory).budget) || 0);
              }, 0);
        const assigned = canReadWholeArea ? areaAssigned : subcategoryAssigned;
        const spent = areaExpenses
          .filter((item) => (
            item.area === area
            && (
              canReadWholeArea
              || canSeeAreaSubcategory(item.area, item.subcategory)
            )
          ))
          .reduce((acc, item) => acc + expenseCost(item), incomingCost(project, area) + (canReadWholeArea ? sharedBudgetSpent(project, budgetItems, area) : 0));
        const balance = assigned - spent;
        const usedPercent = assigned > 0 ? Math.min(100, (spent / assigned) * 100) : 0;

        return { area, assigned, spent, balance, usedPercent, actualCost: isProjectAdmin && useAssignedEstimate(area, spent, budgetItems, areaExpenses) ? assigned : spent };
      })
      .filter((row) => row.assigned > 0 || row.spent > 0 || !isProjectAdmin);
  }, [areaExpenses, areaExpenseSubcategoriesByArea, budgetItems, categories, isProjectAdmin, project?.shootCosts, project?.categoryBudgets, project?.areaExpenseSubcategoryBudgets, userAllowedSubcategories, userPermissions]);

  const areaSummaryTotals = React.useMemo(() => {
    const totals = areaSummaryRows.reduce((acc, row) => ({
      assigned: acc.assigned + row.assigned,
      spent: acc.spent + row.spent,
      balance: acc.balance + row.balance,
      actualCost: acc.actualCost + row.actualCost,
    }), { assigned: 0, spent: 0, balance: 0, actualCost: 0 });

    return {
      ...totals,
      projectedBalance: totals.assigned - totals.actualCost,
    };
  }, [areaSummaryRows]);

  const pendingUsdBudget = project?.controlTotalContractCurrency === 'USD' && Number(project?.budgetTotal) === 0;
  const summaryBudgetTotal = isProjectAdmin
    ? (pendingUsdBudget ? 0 : Number(project?.budgetTotal) || areaSummaryTotals.assigned)
    : areaSummaryTotals.assigned;
  const summaryIncidenceTotal = isProjectAdmin ? incidenceTotal : 0;
  const summaryProjectedCost = areaSummaryTotals.actualCost + summaryIncidenceTotal;
  const summaryProjectedBalance = summaryBudgetTotal - summaryProjectedCost;
  const summaryUsedPercent = summaryBudgetTotal > 0
    ? Math.min(100, (summaryProjectedCost / summaryBudgetTotal) * 100)
    : 0;
  const summaryBudgetItemCount = isProjectAdmin
    ? budgetItems.length + incomingBudget.length
    : budgetItems.filter((item) => safeArray(userPermissions?.allowedCategories).includes(item.area)).length
      + userAllowedSubcategories.length;
  const summaryAreaExpenseCount = shootCosts(project).length + (isProjectAdmin
    ? areaExpenses.length
    : areaExpenses.filter((item) => (
        canSeeAreaSubcategory(item.area, item.subcategory)
      )).length);
  const locationValue = locationDraft || project?.location || '';
  const mapsSearchUrl = buildGoogleMapsLink(locationValue);
  const mapsEmbedUrl = buildGoogleMapsEmbedLink(locationValue);

  const createCashDelivery = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!id || !canDeliverGeneralCash || isCreatingCashDelivery) return;

    const form = event.currentTarget;
    const formData = new FormData(form);
    const toEmail = normalizeEmail(formData.get('toUserEmail') as string);
    const amount = Number(formData.get('amount'));
    const date = parseProjectDate(String(formData.get('date') || ''));
    const notes = String(formData.get('notes') || '').trim();
    const recipient = cashResponsibles.find((item) => normalizeEmail(item.email) === toEmail);

    if (!recipient || !amount || amount <= 0 || !date) {
      alert('Completá una fecha y un monto válidos.');
      return;
    }

    const payload = {
      type: 'entrega',
      cashAccount: GENERAL_CASH_ACCOUNT,
      status: 'pending',
      amount,
      date,
      ...(recipient.uid ? { toUserId: recipient.uid } : {}),
      toUserEmail: recipient.email,
      toUserName: recipient.displayName || recipient.email,
      notes,
      createdBy: user?.uid || '',
      createdByEmail: currentUserEmail,
      createdByName: currentUserName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    setIsCreatingCashDelivery(true);
    try {
      const docRef = await addDoc(collection(db, 'projects', id, 'cashMovements'), payload);
      setCashMovements((current) => [{ id: docRef.id, ...payload, createdAt: new Date(), updatedAt: new Date() } as CashMovement, ...current]);
      form.reset();
      const message = `Entrega de $${amount.toLocaleString()} registrada. Queda pendiente de confirmación por ${recipient.displayName || recipient.email}.`;
      setSelectedCashBox(normalizeEmail(recipient.email));
      setCashMovementDialog(null);
      showExpenseConfirmation(message, 'warning');
    } catch (error) {
      console.error('Error creating cash delivery:', error);
      alert('No se pudo registrar la entrega de caja. Intentá nuevamente.');
    } finally {
      setIsCreatingCashDelivery(false);
    }
  };

  const confirmCashDelivery = async (movement: CashMovement) => {
    if (
      !id
      || !user?.uid
      || !isPendingCashReceipt(movement)
      || normalizeEmail(movement.toUserEmail) !== currentUserEmail
      || confirmingCashDeliveryId
    ) return;

    const sender = movement.createdByName || movement.createdByEmail || 'la persona que generó la entrega';
    const amount = Number(movement.amount) || 0;
    const accepted = window.confirm(
      `Confirmación de recepción de caja\n\n`
      + `Confirmás que recibiste de ${sender} la suma de $${amount.toLocaleString()} `
      + `el ${formatDate(movement.date || movement.createdAt)}, en efectivo o mediante el medio acordado.\n\n`
      + `Al aceptar, el dinero se incorporará a tu saldo de caja. No confirmes si todavía no lo recibiste.`
    );
    if (!accepted) return;

    setConfirmingCashDeliveryId(movement.id);
    try {
      const updates = {
        status: 'confirmed' as const,
        confirmedAt: serverTimestamp(),
        confirmedBy: user.uid,
        confirmedByEmail: currentUserEmail,
        confirmedByName: currentUserName,
        updatedAt: serverTimestamp(),
      };
      if (movement.type === 'transferencia') {
        await httpsCallable(getFunctions(auth.app, 'us-central1'), 'createCashSubdelivery')({ action: 'confirm', projectId: id, movementId: movement.id });
      } else {
        await updateDoc(doc(db, 'projects', id, 'cashMovements', movement.id), updates);
      }
      setCashMovements((current) => current.map((item) => (
        item.id === movement.id
          ? { ...item, ...updates, confirmedAt: new Date(), updatedAt: new Date() }
          : item
      )));
      showExpenseConfirmation(`Recepción confirmada. Se sumaron $${amount.toLocaleString()} a tu caja.`);
    } catch (error) {
      console.error('Error confirming cash delivery:', error);
      alert('No se pudo confirmar la recepción. Intentá nuevamente.');
    } finally {
      setConfirmingCashDeliveryId('');
    }
  };

  const createOwnCashMovement = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!id || !user?.uid || !hasAssignedCashBox || isCreatingOwnCashMovement) return;
    const returning = cashMovementDialog === 'devolucion';
    const form = event.currentTarget;
    const formData = new FormData(form);
    const toEmail = normalizeEmail(formData.get('toUserEmail') as string);
    const recipient = transferRecipients.find(item => item.email === toEmail);
    const amount = Number(formData.get('amount'));
    const notes = String(formData.get('notes') || '').trim();
    const date = returning ? parseProjectDate(String(formData.get('date') || '')) : new Date();
    if ((!returning && !recipient) || !Number.isFinite(amount) || amount <= 0 || !date) {
      alert(returning ? 'Ingresá una fecha y un monto válidos para la devolución.' : 'Elegí una persona e ingresá un monto válido.');
      return;
    }
    const key = JSON.stringify([loadScope, returning, toEmail, amount, notes, returning ? date.toISOString() : null]);
    if (cashMovementAttempt.current?.key !== key) cashMovementAttempt.current = { key, requestId: crypto.randomUUID() };
    const { requestId } = cashMovementAttempt.current;
    setIsCreatingOwnCashMovement(true);
    try {
      const call = httpsCallable<unknown, { id: string; repeated: boolean }>(getFunctions(auth.app, 'us-central1'), 'createCashSubdelivery');
      const { data: result } = await call({
        projectId: id, requestId, amount, notes, receiptVersion: 1,
        ...(returning ? { action: 'createReturn', date: date.toISOString() } : { toUserEmail: toEmail }),
      });
      if (cashMovementAttempt.current?.requestId === requestId) cashMovementAttempt.current = null;
      if (cashUiScope.current !== loadScope) return;
      const movement: CashMovement = {
        id: result.id, type: returning ? 'devolucion' : 'transferencia',
        ...(returning ? { cashAccount: GENERAL_CASH_ACCOUNT } : { cashAccount: 'personal', subdelivery: true, receiptVersion: 1 }),
        status: 'pending', amount, date, fromUserEmail: currentUserEmail, fromUserName: currentUserName,
        ...(recipient && !returning ? { toUserEmail: toEmail, toUserName: recipient.displayName } : {}), notes,
        createdBy: user.uid, createdByEmail: currentUserEmail, createdByName: currentUserName, createdAt: new Date(),
      };
      if (!result.repeated) setCashMovements(current => current.some(row => row.id === result.id) ? current : [movement, ...current]);
      form.reset();
      showExpenseConfirmation(result.repeated
        ? 'El movimiento ya estaba registrado. Podés consultar su estado en Cajas.'
        : returning ? 'Devolución a Caja General pendiente de confirmación.'
          : `Entrega pendiente de confirmación por ${recipient?.displayName || toEmail}.`, 'warning');
      setSelectedCashBox(currentUserEmail);
      setCashMovementDialog(null);
      setCashTransferTargetEmail('');
    } catch (error: any) {
      if (cashUiScope.current === loadScope) alert(error.message || 'No pudimos verificar el registro. Reintentá con los mismos datos para evitar duplicados.');
    } finally {
      if (cashUiScope.current === loadScope) setIsCreatingOwnCashMovement(false);
    }
  };

  const confirmCashReturn = async (movement: CashMovement) => {
    if (!id || !user?.uid || !canConfirmGeneralCashReturn(movement, currentUserEmail, isProjectAdmin) || confirmingCashReturnId) return;
    const amount = Number(movement.amount) || 0;
    if (!window.confirm(`¿Confirmás que recibiste $${amount.toLocaleString()} de ${movement.fromUserName || movement.fromUserEmail} para Caja General? La caja asignada a esa persona se reducirá al confirmar.`)) return;
    setConfirmingCashReturnId(movement.id);
    try {
      await httpsCallable(getFunctions(auth.app, 'us-central1'), 'createCashSubdelivery')({ action: 'confirmReturn', projectId: id, movementId: movement.id });
      if (cashUiScope.current !== loadScope) return;
      const updates = {
        status: 'confirmed' as const, confirmedAt: new Date(),
        confirmedBy: user.uid, confirmedByEmail: currentUserEmail,
        confirmedByName: currentUserName, updatedAt: new Date(),
      };
      setCashMovements((current) => current.map((entry) => entry.id === movement.id
        ? { ...entry, ...updates } : entry));
      showExpenseConfirmation(`Recibiste $${amount.toLocaleString()} y se descontaron de la caja de ${movement.fromUserName || movement.fromUserEmail}.`);
    } catch (error: any) {
      console.error('Error confirming cash return:', error);
      if (cashUiScope.current === loadScope) alert(error?.message || 'No se pudo confirmar la devolución. Revisá el estado en Cajas antes de volver a intentar.');
    } finally {
      setConfirmingCashReturnId('');
    }
  };

  const cancelCashReturn = async (movement: CashMovement) => {
    if (!id || !user?.uid || movement.type !== 'devolucion' || movement.status !== 'pending'
      || normalizeEmail(movement.fromUserEmail) !== currentUserEmail || cancellingCashReturnId) return;
    if (!window.confirm(`¿Cancelar la devolución pendiente de $${Number(movement.amount).toLocaleString()}? Quedará en el historial, sin modificar tu saldo.`)) return;
    setCancellingCashReturnId(movement.id);
    try {
      const updates = {
        status: 'cancelled' as const, cancelledAt: serverTimestamp(),
        cancelledBy: user.uid, cancelledByEmail: currentUserEmail, updatedAt: serverTimestamp(),
      };
      await updateDoc(doc(db, 'projects', id, 'cashMovements', movement.id), updates);
      setCashMovements((current) => current.map((entry) => entry.id === movement.id
        ? { ...entry, ...updates, cancelledAt: new Date(), updatedAt: new Date() } : entry));
      showExpenseConfirmation('Devolución pendiente cancelada. Tu saldo no cambió.');
    } catch (error) {
      console.error('Error cancelling cash return:', error);
      alert('No se pudo cancelar la devolución. Intentá nuevamente.');
    } finally {
      setCancellingCashReturnId('');
    }
  };

  const editCashDelivery = async (movement: CashMovement) => {
    const canEditDelivery = canDeliverGeneralCash || (!isProjectAdmin && normalizeEmail(movement.createdByEmail) === currentUserEmail);
    if (!id || !canEditDelivery || movement.type !== 'entrega' || movement.status === 'confirmed') return;
    const amountText = window.prompt('Nuevo monto de la entrega:', String(Number(movement.amount) || 0));
    if (amountText === null) return;
    const amount = Number(amountText);
    if (!amount || amount <= 0) {
      alert('Ingresá un monto válido.');
      return;
    }

    const currentDate = toProjectDateInputValue(movement.date || movement.createdAt);
    const dateText = window.prompt('Fecha de la entrega (AAAA-MM-DD):', currentDate);
    if (dateText === null) return;
    const date = parseProjectDate(dateText);
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(dateText) || toProjectDateInputValue(date) !== dateText) {
      alert('Ingresá una fecha válida con formato AAAA-MM-DD.');
      return;
    }

    const notesPrompt = window.prompt('Nota de la entrega:', movement.notes || '');
    const notes = notesPrompt === null ? movement.notes || '' : notesPrompt;
    const updates = {
      amount,
      date,
      notes,
      updatedAt: serverTimestamp(),
    };

    try {
      await updateDoc(doc(db, 'projects', id, 'cashMovements', movement.id), updates);
      setCashMovements((current) => current.map((item) => (
        item.id === movement.id ? { ...item, amount, date, notes, updatedAt: new Date() } : item
      )));
    } catch (error) {
      console.error('Error editing cash delivery:', error);
      alert('No se pudo editar la entrega de caja.');
    }
  };

  const deleteCashDelivery = async (movement: CashMovement) => {
    if (!id || !canDeliverGeneralCash || movement.type !== 'entrega' || deletingCashDeliveryId) return;
    if (!window.confirm('¿Eliminar definitivamente esta entrega de caja?')) return;
    setDeletingCashDeliveryId(movement.id);
    try {
      await httpsCallable(getFunctions(auth.app, 'us-central1'), 'createCashSubdelivery')({
        action: 'deleteDelivery', projectId: id, movementId: movement.id,
      });
      setCashMovements((current) => current.filter((item) => item.id !== movement.id));
      showExpenseConfirmation('Entrega de caja eliminada.');
    } catch (error: any) {
      console.error('Error deleting cash delivery:', error);
      alert(['functions/failed-precondition', 'functions/permission-denied', 'functions/not-found'].includes(error?.code)
        ? error.message : 'No se pudo eliminar la entrega de caja. Actualizá la página y volvé a intentar.');
    } finally {
      setDeletingCashDeliveryId('');
    }
  };

  const reviewEnabledForInvite = project?.aiInvoiceReviewEnabled === true && activeAreas.includes(AI_INVOICE_REVIEW_AREA);
  const defaultInviteAreas = newCollaboratorRole === 'jefe_area' && reviewEnabledForInvite
    ? assignableAreaOptions.filter(area => area !== AI_INVOICE_REVIEW_AREA) : assignableAreaOptions;
  const defaultArea = activeAreas.find(area => defaultInviteAreas.includes(area)) || defaultInviteAreas[0];
  const inviteCategories = newCollaboratorRole === 'admin'
    ? categories
    : newCollaboratorCategories.length
      ? newCollaboratorCategories
      : defaultArea ? [defaultArea] : [];

  const addCollaborator = async (selectedUser: any) => {
    if (!id || !selectedUser?.email || !canManageProjectAccess || addingCollaborator) return;
    if (!isProjectAdmin && newCollaboratorRole === 'admin') return;

    const email = normalizeEmail(selectedUser.email);
    const selectedCategories = inviteCategories;
    if (!isProjectAdmin && selectedCategories.some((category) => !assignableAreaOptions.includes(category))) return;
    const defaults = getDefaultCollaboratorPermissions(newCollaboratorRole, assignableAreaOptions.length ? assignableAreaOptions : categories,
      selectedCategories, reviewEnabledForInvite);

    const newCol: Collaborator = {
      uid: selectedUser.uid || selectedUser.id,
      email,
      displayName: selectedUser.displayName || selectedUser.email,
      photoURL: selectedUser.photoURL || '',
      role: newCollaboratorRole,
      ...defaults,
      excludedSubcategories: isProjectAdmin ? [] : safeArray(userPermissions?.excludedSubcategories),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    try {
      setAddingCollaborator(true);
      if (!isProjectAdmin) {
        const { collaborator } = await providerFinanceRequest({ action: 'projectAssignCollaborator', projectId: id, email,
          uid: newCol.uid, role: newCollaboratorRole, categories: selectedCategories }) as { collaborator: Collaborator };
        setCollaborators(current => [...current, collaborator]);
      } else {
      const newEmails = Array.from(new Set([...(project?.collaboratorEmails || []), email].map(normalizeEmail).filter(Boolean)));
      const batch = writeBatch(db);
      batch.set(doc(db, 'projects', id, 'collaborators', email), newCol);
      batch.update(doc(db, 'projects', id), {
        collaboratorEmails: newEmails,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      setCollaborators([...collaborators, { ...newCol, createdAt: new Date(), updatedAt: new Date() }]);
      setProject({ ...project, collaboratorEmails: newEmails });
      }
      setSelectedUserToAdd(null);
      setNewCollaboratorSearch('');
      setNewCollaboratorRole('jefe_area');
      setNewCollaboratorCategories([]);
      setShowAddCollaborator(false);
    } catch (e) {
      console.error("Error adding collaborator:", e);
      alert("Error al añadir colaborador. Verificá permisos o que el usuario exista en la plataforma.");
    } finally {
      setAddingCollaborator(false);
    }
  };

  const updateCollaboratorRole = async (col: Collaborator, role: Collaborator['role']) => {
    if (!id || !isProjectAdmin) return;

    const invoiceReviewEnabled = project?.aiInvoiceReviewEnabled === true && activeAreas.includes(AI_INVOICE_REVIEW_AREA);
    const keepArea = (area: string) => !invoiceReviewEnabled || role !== 'jefe_area' || area !== AI_INVOICE_REVIEW_AREA;
    const previousAreas = safeArray(col.allowedCategories).filter(keepArea);
    const defaults = getDefaultCollaboratorPermissions(role, categories,
      previousAreas.length ? previousAreas : [activeAreas.find(area => categories.includes(area) && keepArea(area)) || categories.find(keepArea)].filter(Boolean) as string[],
      invoiceReviewEnabled);
    const updates: Partial<Collaborator> = {
      role,
      ...defaults,
      allowedSubcategories: role === 'admin' ? [] : safeArray(col.allowedSubcategories).filter(key => keepArea(areaFromSubcategoryKey(key))),
      excludedSubcategories: role === 'admin' ? [] : safeArray(col.excludedSubcategories).filter(key => keepArea(areaFromSubcategoryKey(key))),
      updatedAt: serverTimestamp(),
    };

    try {
      await updateDoc(doc(db, 'projects', id, 'collaborators', normalizeEmail(col.email)), updates);
      setCollaborators(current => current.map(c => normalizeEmail(c.email) === normalizeEmail(col.email) ? { ...c, ...updates, updatedAt: new Date() } : c));
    } catch (error) {
      console.error('Error updating collaborator role:', error);
      alert('No se pudo actualizar el rol del colaborador.');
    }
  };

  const updateCollaboratorPermissions = async (col: Collaborator, updates: Partial<Collaborator>) => {
    if (!id) return;
    if (!isProjectAdmin) {
      if (!canAssignProjectAreas || !col.scopeEditable || col.role !== 'jefe_area' && col.role !== 'jefe_produccion') return;
      const updateKeys = Object.keys(updates);
      if (updateKeys.some((key) => key !== 'allowedCategories' && key !== 'allowedSubcategories' && key !== 'excludedSubcategories')) return;
      updates = { ...updates, excludedSubcategories: Array.from(new Set([...safeArray(updates.excludedSubcategories === undefined ? col.excludedSubcategories : updates.excludedSubcategories), ...safeArray(userPermissions?.excludedSubcategories)])) };
      const nextCategories = safeArray(updates.allowedCategories);
      const ownCategories = safeArray(userPermissions?.allowedCategories);
      if (updates.allowedCategories && nextCategories.some((category) => !ownCategories.includes(category))) return;
      const nextSubcategories = safeArray(updates.allowedSubcategories);
      const assignableKeys = assignableSubcategoryOptions.map((item) => item.key);
      if (updates.allowedSubcategories && nextSubcategories.some((key) => !assignableKeys.includes(key))) return;
    }

    try {
      const payload = { ...updates, updatedAt: serverTimestamp() };
      await updateDoc(doc(db, 'projects', id, 'collaborators', normalizeEmail(col.email)), payload);
      setCollaborators(current => current.map(c => normalizeEmail(c.email) === normalizeEmail(col.email) ? { ...c, ...updates, updatedAt: new Date() } : c));
    } catch (error) {
      console.error('Error updating collaborator permissions:', error);
      alert('No se pudieron actualizar los permisos.');
    }
  };

  const removeCollaborator = async (col: Collaborator) => {
    if (!id || !canManageProjectAccess || (!isProjectAdmin && col.role === 'admin') || !confirm('¿Quitar acceso a ' + col.email + '?')) return;
    const email = normalizeEmail(col.email);

    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'projects', id, 'collaborators', email));
      const newEmails = (project?.collaboratorEmails || []).map(normalizeEmail).filter((item: string) => item !== email);
      batch.update(doc(db, 'projects', id), {
        collaboratorEmails: newEmails,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setCollaborators(current => current.filter(c => normalizeEmail(c.email) !== email));
      setProject({ ...project, collaboratorEmails: newEmails });
    } catch (error) {
      console.error('Error removing collaborator:', error);
      alert('No se pudo quitar el acceso.');
    }
  };

  const handleDeleteProject = async () => {
    if (!id || !project) return;

    if (!isGlobalAdmin) {
      alert('Solo usuarios con rol global de administrador pueden borrar proyectos.');
      return;
    }

    const confirmed = window.confirm(
      `ADVERTENCIA: vas a borrar definitivamente el proyecto "${project.name}".\n\n` +
      'Se eliminará el proyecto y sus datos internos conocidos: presupuesto, gastos, pagos, equipo, colaboradores, hitos y facturas registradas. Esta acción no se puede deshacer.\n\n' +
      '¿Querés continuar?'
    );

    if (!confirmed) return;

    const typedName = window.prompt(
      `Para confirmar el borrado definitivo, escribí el nombre exacto del proyecto:\n\n${project.name}`
    );

    if (typedName !== project.name) {
      alert('Borrado cancelado: el nombre ingresado no coincide.');
      return;
    }

    setIsDeletingProject(true);
    try {
      const financialCollections = ['budgetItems', 'areaExpenses', 'expenses', 'payments', 'invoices', 'activityLog', 'projectDocuments'];
      const cashCheck = await httpsCallable(getFunctions(), 'manageProviderFinance')({ action: 'checkCashLinks', projectId: id, checkAnyCash: true });
      if ((cashCheck.data as { hasLinkedCash: boolean }).hasLinkedCash) { alert('Este proyecto tiene movimientos de caja. No se puede borrar desde la aplicación.'); return; }
      const financialSnapshots = await Promise.all(financialCollections.map((name) => (
        getDocsFromServer(query(collection(db, 'projects', id, name), limit(1)))
      )));
      if (financialSnapshots.some((snapshot) => !snapshot.empty)) {
        alert('Este proyecto tiene documentos, registros financieros o auditoría. Podés archivarlo para conservarlos.');
        return;
      }
      const administrationSnapshot = await getDocFromServer(doc(db, 'projectAdministration', id));
      if (administrationSnapshot.exists() && (
        (administrationSnapshot.data().invoices || []).length > 0
        || (administrationSnapshot.data().collections || []).length > 0
      )) {
        alert('Este proyecto tiene facturas o cobros de clientes registrados. No se puede borrar desde la aplicación.');
        return;
      }
      const subcollections = ['milestones', 'teamMembers', 'collaborators'];

      for (const subcollection of subcollections) {
        const snap = await getDocs(collection(db, 'projects', id, subcollection));
        await Promise.all(snap.docs.map((childDoc) => deleteDoc(childDoc.ref)));
      }

      const deletion = writeBatch(db);
      deletion.delete(doc(db, 'projectAdministration', id));
      deletion.delete(doc(db, 'projectCommercial', id));
      deletion.delete(doc(db, 'projects', id));
      await deletion.commit();
      navigate('/proyectos');
    } catch (error) {
      console.error('Error deleting project:', error);
      alert('No se pudo borrar el proyecto. Revisá permisos o conexión.');
    } finally {
      setIsDeletingProject(false);
    }
  };

  const updateShootingRange = async (updates: { shootingStartDate?: string; shootingEndDate?: string }) => {
    if (!id || !canEditProjectOperations) return;

    const nextStart = updates.shootingStartDate ?? getShootingStartDate(project);
    const nextEnd = updates.shootingEndDate ?? (project.shootingEndDate || '');
    const payload = {
      ...updates,
      shootingDate: nextStart,
      shootingEndDate: nextEnd,
      updatedAt: serverTimestamp(),
    };

    try {
      await updateDoc(doc(db, 'projects', id), payload);
      setProject({ ...project, ...payload, updatedAt: new Date() });
    } catch (error) {
      console.error('Error updating shooting range:', error);
      alert('No se pudo guardar el rango de rodaje.');
    }
  };

  const saveLocation = async () => {
    const nextLocation = locationDraft.trim();
    if (!id || !canEditProjectOperations || nextLocation === (project.location || '')) return;

    setIsSavingLocation(true);
    try {
      await updateDoc(doc(db, 'projects', id), { location: nextLocation, updatedAt: serverTimestamp() });
      setProject({ ...project, location: nextLocation });
      setLocationDraft(nextLocation);
    } catch (error) {
      console.error('Error updating location:', error);
      alert('No se pudo guardar la locacion.');
    } finally {
      setIsSavingLocation(false);
    }
  };

  const renderShootingRangeControls = (expanded = false) => (
    <>
    {!expanded && <button type="button" onClick={() => setShowMobileProjectDetails(true)}
      aria-label="Editar rodaje y locación"
      className="inline-flex h-7 min-w-0 max-w-[190px] items-center gap-1 rounded-full border border-slate-200 bg-white px-2 text-[9px] font-bold text-slate-700 sm:hidden">
      <Calendar className="h-3 w-3 shrink-0" />
      <span className="truncate">{formatShootingRange(project)}</span>
      <MapPin className="h-3 w-3 shrink-0 text-slate-400" />
    </button>}
    <div className={cn(expanded ? 'flex flex-wrap' : 'hidden sm:inline-flex', 'min-h-9 max-w-full items-center gap-1 rounded-full border border-slate-200 bg-white px-2 sm:gap-1.5 sm:px-3')}>
      <Calendar className="w-3.5 h-3.5 text-slate-500" />
      <span className="text-[10px] font-black uppercase tracking-wider text-slate-500">Rodaje</span>
      <ShootingDateButton
        label="Inicio"
        value={getShootingStartDate(project)}
        title="Inicio de rodaje"
        onChange={(newStart) => {
          const currentEnd = toDateInputValue(project.shootingEndDate);
          updateShootingRange({
            shootingStartDate: newStart,
            shootingEndDate: currentEnd && currentEnd < newStart ? newStart : currentEnd,
          });
        }}
      />
      <span className="text-slate-300">a</span>
      <ShootingDateButton
        label="Fin"
        value={project.shootingEndDate}
        min={toDateInputValue(getShootingStartDate(project))}
        title="Fin de rodaje"
        onChange={(newEnd) => updateShootingRange({ shootingEndDate: newEnd })}
      />
    </div>
    </>
  );

  const sharedItems = React.useMemo(() => [
    ...budgetItems.map(item => ({ ...item, __invoiceCollectionName: 'budgetItems' })),
    ...areaExpenses.map(item => ({ ...item, __invoiceCollectionName: 'areaExpenses' })),
  ], [budgetItems, areaExpenses]);
  if (loading || loadedProjectScope !== loadScope || !project && !projectLoadError) return <div className="p-8 text-center text-slate-500 font-mono text-xs uppercase tracking-widest">Analizando proyecto...</div>;
  if (projectLoadError) return <div role="alert" className="p-8 text-center text-sm text-slate-600">
    <p>{projectLoadError}</p>
    <button type="button" onClick={retryProjectLoad} className="mt-3 rounded-lg border border-slate-300 px-4 py-2 font-bold">Volver a intentar</button>
  </div>;
  if (!project) return <div className="p-8 text-center text-slate-900 font-bold uppercase tracking-widest">Proyecto no encontrado</div>;
  const catalogLoad = isProjectAdmin && needsCatalog && catalogLoaded !== loadScope
    ? { ...auxiliaryLoad, ready: false } : auxiliaryLoad;
  const sectionLoad = activeTab === 'administracion'
    ? { scope: loadScope, ready: true, error: '' }
    : projectLoadStatus(financialLoad, loadScope) !== 'ready' || activeTab === 'resumen' ? financialLoad
    : needsDocuments && projectLoadStatus(catalogLoad, loadScope) === 'ready' ? documentLoad : catalogLoad;

  return (
    <SharedInvoiceRecordsProvider scopeKey={loadScope} projectId={id!} items={needsCatalog ? sharedItems : []} providers={providers}>
    <div className="mx-auto max-w-[1600px] text-[11px] sm:text-xs">
      <AnimatePresence>
        {expenseConfirmation && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className={cn(
              "fixed right-4 top-4 z-[300] max-w-md rounded border bg-white px-4 py-2 text-[10px] font-black uppercase tracking-widest shadow-xl",
              expenseConfirmation.tone === 'warning'
                ? "border-amber-200 text-amber-700"
                : "border-emerald-200 text-emerald-700"
            )}
          >
            {expenseConfirmation.message}
          </motion.div>
        )}
      </AnimatePresence>

      {id && shootDialog?.scope === loadScope && <ShootDialog projectId={id} projectName={project.name} state={shootDialog}
        addLocal={() => {
          if (!shootDialog.area || shootDialog.existing || shootDialog.correction) return;
          setShootDialog(null);
          if (shootDialog.collectionName === 'budgetItems') void addEmptyRow(shootDialog.area, true);
          else void addAreaExpense(shootDialog.area, shootDialog.subcategory, true);
        }}
        close={() => setShootDialog(null)} saved={source => {
          setShootDialog(null);
          if (linkedId) clearLinked();
          setAreaFilter('all');
          setAreaExpenseSearch('');
          const budget = shootDialog.collectionName === 'budgetItems';
          if (budget) { setBudgetSearch(''); setBudgetFilter('all'); }
          if (source !== id) navigate('/proyectos/' + source + '?tab=' + (budget ? 'presupuesto' : 'areas'));
          else if (shouldRefreshAfterShootSave(isProjectAdmin, shootDialog.area)) setReloadAttempt(attempt => attempt + 1);
        }} />}
      {showMobileProjectDetails && canEditProjectOperations && <ProjectDialog title="Rodaje y locación" onClose={() => setShowMobileProjectDetails(false)}>
        <div className="space-y-4">
          {renderShootingRangeControls(true)}
          <label className="block text-xs font-bold text-slate-600">Locación o link de Google Maps
            <input type="text" value={locationDraft} onChange={event => setLocationDraft(event.target.value)} onBlur={saveLocation}
              className="mt-2 w-full rounded-lg border border-slate-200 p-3 text-base font-normal" placeholder="Dirección o link" />
          </label>
          <p className="text-xs text-slate-400">Las fechas se guardan al elegirlas; la locación al salir del campo.</p>
          {isSavingLocation && <p className="text-xs text-slate-500">Guardando locación…</p>}
        </div>
      </ProjectDialog>}
      {invoiceMove && invoiceMoveRow && <ProjectDialog title="Mover gasto" onClose={() => { if (!isSavingAreaStructure) setInvoiceMove(null); }}>
        <p className="mb-4 text-sm text-slate-600">{invoiceMoveRow.description}</p>
        <form className="space-y-3" onSubmit={async event => {
          event.preventDefault();
          const target = invoiceMoveTargets.find(option => option.area === invoiceMove.area);
          if (target?.subcategories.includes(invoiceMove.subcategory)
            && await moveAreaExpense(invoiceMoveRow, target.area, invoiceMove.subcategory)) setInvoiceMove(null);
        }}>
          <label className="block text-sm font-medium">Área de destino
            <select required value={invoiceMove.area} disabled={isSavingAreaStructure}
              className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2"
              onChange={event => {
                const area = event.target.value;
                setInvoiceMove({ ...invoiceMove, area, subcategory: invoiceMoveTargets.find(option => option.area === area)?.subcategories[0] || '' });
              }}>
              <option value="">Elegí un área</option>
              {invoiceMoveTargets.map(({ area }) => <option key={area} value={area}>{area}</option>)}
            </select>
          </label>
          {invoiceMove.area && <label className="block text-sm font-medium">Subcategoría
            <select value={invoiceMove.subcategory} disabled={isSavingAreaStructure}
              className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2"
              onChange={event => setInvoiceMove({ ...invoiceMove, subcategory: event.target.value })}>
              {invoiceMoveTargets.find(option => option.area === invoiceMove.area)?.subcategories.map(subcategory =>
                <option key={subcategory} value={subcategory}>{subcategory || 'Sin subcategoría'}</option>)}
            </select>
          </label>}
          <button type="submit" disabled={!invoiceMove.area || isSavingAreaStructure}
            className="rounded-lg bg-slate-950 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
            {isSavingAreaStructure ? 'Moviendo…' : 'Mover gasto'}
          </button>
        </form>
      </ProjectDialog>}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white/95 shadow-[0_10px_28px_rgba(15,23,42,0.10)] ring-1 ring-white backdrop-blur-sm sm:rounded-2xl sm:shadow-[0_16px_45px_rgba(15,23,42,0.12)]">
        <header className="relative px-3 py-2 md:px-5 md:py-4">
          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0">
              <div className="mb-1 flex min-h-7 items-center gap-2 text-[10px] font-semibold text-slate-500 sm:mb-2 sm:min-h-0 sm:text-[11px]">
                <Link to="/proyectos" className="inline-flex items-center gap-1 hover:text-blue-700 transition-colors">
                  <ChevronLeft className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  Proyectos
                </Link>
              </div>

              <div className="flex items-center gap-3">
                <div className="min-w-0">
                  <h1 className="truncate text-lg font-black text-slate-950 sm:text-3xl md:text-4xl md:tracking-[-0.06em] leading-none">{project.name}</h1>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] font-semibold text-slate-600 sm:mt-2 sm:gap-2 sm:text-[11px]">
                    {isProjectAdmin ? (
                      <>
                        <div className="relative group">
                          <select
                            aria-label="Estado del proyecto"
                            value={project.status || 'Presupuesto'}
                            onChange={async (e) => {
                              const newStatus = e.target.value;
                              await updateDoc(doc(db, 'projects', id!), { status: newStatus, updatedAt: serverTimestamp() });
                              setProject({ ...project, status: newStatus });
                            }}
                            className={cn(
                              "h-7 max-w-[160px] appearance-none rounded-full border px-2.5 pr-7 text-[9px] font-black uppercase tracking-wider outline-none transition-all cursor-pointer shadow-sm hover:shadow-md focus:ring-2 focus:ring-blue-100 sm:h-8 sm:max-w-[180px] sm:px-3 sm:pr-8 sm:text-[10px]",
                              statusColors[project.status || 'Presupuesto'] || 'bg-slate-100 text-slate-600 border-slate-200'
                            )}
                          >
                            {PROJECT_STATUSES.map(status => (
                              <option key={status} value={status} className="bg-white text-slate-900">{status}</option>
                            ))}
                          </select>
                          <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 opacity-60" />
                        </div>

                        {renderShootingRangeControls()}

                        <label className="hidden h-7 w-full min-w-0 max-w-full flex-1 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 shadow-sm transition-all hover:border-blue-200 hover:shadow-md sm:inline-flex sm:h-8 sm:min-w-[260px] sm:max-w-[430px] sm:px-3">
                          <MapPin className="w-3.5 h-3.5 flex-none text-slate-500" />
                          <input
                            type="text"
                            aria-label="Link de Google Maps"
                            placeholder="Link de Google Maps o dirección"
                            value={locationDraft}
                            onChange={(e) => setLocationDraft(e.target.value)}
                            onBlur={saveLocation}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') event.currentTarget.blur();
                            }}
                            className="min-w-0 flex-1 bg-transparent text-[10px] font-bold text-slate-900 outline-none placeholder:text-slate-400 sm:text-[11px]"
                          />
                          {isSavingLocation && <span className="text-[9px] font-black uppercase tracking-widest text-slate-400">Guardando</span>}
                        </label>

                        {mapsSearchUrl && (
                          <a
                            href={mapsSearchUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex h-7 items-center gap-1.5 rounded-full border border-blue-100 bg-blue-50 px-2.5 text-[9px] font-black uppercase tracking-wider text-blue-700 transition-all hover:border-blue-200 hover:bg-blue-100 sm:h-8 sm:px-3 sm:text-[10px]"
                          >
                            <LinkIcon className="w-3.5 h-3.5" /> Maps
                          </a>
                        )}
                      </>
                    ) : (
                      <>
                        <span className={cn("px-2.5 py-0.5 rounded-full border text-[9px] font-black uppercase tracking-wider", statusColors[project.status || 'Presupuesto'] || 'bg-emerald-100 text-emerald-700 border-emerald-200')}>
                          {project.status || 'En producción'}
                        </span>
                        {canEditProjectOperations ? (
                          <>
                            {renderShootingRangeControls()}
                            <label className="hidden h-7 w-full min-w-0 max-w-full flex-1 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 shadow-sm transition-all hover:border-blue-200 hover:shadow-md sm:inline-flex sm:h-8 sm:min-w-[260px] sm:max-w-[430px] sm:px-3">
                              <MapPin className="w-3.5 h-3.5 flex-none text-slate-500" />
                              <input
                                type="text"
                                aria-label="Link de Google Maps"
                                placeholder="Link de Google Maps o dirección"
                                value={locationDraft}
                                onChange={(e) => setLocationDraft(e.target.value)}
                                onBlur={saveLocation}
                                onKeyDown={(event) => {
                                  if (event.key === 'Enter') event.currentTarget.blur();
                                }}
                                className="min-w-0 flex-1 bg-transparent text-[10px] font-bold text-slate-900 outline-none placeholder:text-slate-400 sm:text-[11px]"
                              />
                              {isSavingLocation && <span className="text-[9px] font-black uppercase tracking-widest text-slate-400">Guardando</span>}
                            </label>
                            {mapsSearchUrl && (
                              <a
                                href={mapsSearchUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex h-7 items-center gap-1.5 rounded-full border border-blue-100 bg-blue-50 px-2.5 text-[9px] font-black uppercase tracking-wider text-blue-700 transition-all hover:border-blue-200 hover:bg-blue-100 sm:h-8 sm:px-3 sm:text-[10px]"
                              >
                                <LinkIcon className="w-3.5 h-3.5" /> Maps
                              </a>
                            )}
                          </>
                        ) : (
                          <>
                            <span className="inline-flex items-center gap-1.5"><Calendar className="w-3.5 h-3.5 text-slate-500" /> {formatShootingRange(project)}</span>
                            <span className="hidden sm:inline text-slate-300">•</span>
                            {mapsSearchUrl ? (
                              <a href={mapsSearchUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-blue-700 hover:underline">
                                <MapPin className="w-3.5 h-3.5 text-slate-500" /> Ver locación
                              </a>
                            ) : (
                              <span className="inline-flex items-center gap-1.5"><MapPin className="w-3.5 h-3.5 text-slate-500" /> Locación sin definir</span>
                            )}
                          </>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="absolute right-3 top-2 flex gap-1.5 sm:static lg:gap-2 lg:pt-0">
              <span key={id}><ControlTotalSync projectId={id!} /></span>
              {isProjectAdmin && (
                <button 
                  onClick={() => setShowEditProjectModal(true)}
                  aria-label="Editar proyecto"
                  className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[10px] font-bold shadow-md shadow-slate-200/70 transition-all hover:border-slate-400 hover:bg-slate-50 sm:px-3.5 sm:py-2 sm:text-[11px]"
                >
                  <Settings className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  <span className="hidden sm:inline">Editar proyecto</span>
                </button>
              )}
              <button
                onClick={() => { setCatalogRequested(loadScope); setShowExportModal(true); }}
                aria-label="Exportar reportes del proyecto"
                disabled={!hasExportOptions || projectLoadStatus(financialLoad, loadScope) !== 'ready' || projectLoadStatus(auxiliaryLoad, loadScope) !== 'ready'}
                className="flex items-center gap-1.5 rounded-lg border border-slate-950 bg-slate-950 px-2.5 py-1.5 text-[10px] font-bold text-white shadow-lg shadow-slate-900/20 transition-all hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40 sm:px-3.5 sm:py-2 sm:text-[11px]"
                title={hasExportOptions ? 'Exportar reportes del proyecto' : 'No tenes reportes disponibles para exportar'}
              >
                <Download className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                <span className="hidden sm:inline">Exportar</span>
                <ChevronDown className="hidden h-4 w-4 opacity-70 sm:block" />
              </button>
            </div>
          </div>
        </header>

      </div>

      <nav ref={projectNav} aria-label="Secciones del proyecto" className="relative z-[120] mb-2 mt-2 flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white/95 px-2 py-1.5 text-xs font-semibold shadow-sm backdrop-blur scrollbar-hide sm:mb-4 sm:gap-1.5 sm:px-4 sm:py-2 sm:text-xs lg:sticky lg:top-0">
        {visibleTabs.map((tab) => (
          <button
            key={tab.id}
            aria-current={activeTab === tab.id ? "page" : undefined}
            onClick={() => setActiveTab(tab.id)}
            className={cn(
              "flex min-h-10 items-center gap-1 rounded-lg border px-2 py-1.5 whitespace-nowrap transition-colors sm:gap-1.5 sm:px-2 sm:py-2",
              activeTab === tab.id
                ? "bg-slate-900 border-slate-900 text-white"
                : "border-transparent text-slate-600 hover:text-slate-950 hover:bg-white/70"
            )}
          >
            <tab.icon className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
            {tab.label}
          </button>
        ))}
      </nav>

      {pendingCashDeliveries.length > 0 && activeTab !== 'cajas' && (
        <section className="mb-4 overflow-hidden rounded-xl border-2 border-amber-300 bg-amber-50 shadow-lg shadow-amber-100">
          <div className="flex items-center gap-3 border-b border-amber-200 px-5 py-4">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-500 text-white">
              <Clock3 className="h-5 w-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-black text-amber-950">Tenés {pendingCashDeliveries.length} entrega{pendingCashDeliveries.length === 1 ? '' : 's'} de caja pendiente{pendingCashDeliveries.length === 1 ? '' : 's'} de confirmar</span>
              <span className="mt-1 block text-[10px] font-bold uppercase tracking-widest text-amber-700">El saldo no se acredita hasta que confirmes la recepción</span>
            </span>
          </div>
          <div className="divide-y divide-amber-200">
            {pendingCashDeliveries.map((movement) => (
              <div key={`global-pending-${movement.id}`} className="flex flex-col gap-3 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-xs font-bold text-amber-950">
                  <span className="font-mono text-base font-black">${Number(movement.amount || 0).toLocaleString()}</span>
                  {' · '}{movement.createdByName || movement.createdByEmail || 'Responsable sin identificar'} · {formatDate(movement.date || movement.createdAt)}
                </div>
                <button
                  type="button"
                  disabled={confirmingCashDeliveryId === movement.id}
                  onClick={() => confirmCashDelivery(movement)}
                  className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-lg bg-amber-950 px-4 py-2 text-[10px] font-black uppercase tracking-widest text-white hover:bg-black disabled:bg-amber-300"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {confirmingCashDeliveryId === movement.id ? 'Confirmando...' : 'Confirmar recepción'}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {pendingCashReturns.length > 0 && activeTab !== 'cajas' && (
        <section className="mb-4 rounded-xl border-2 border-amber-300 bg-amber-50 p-4">
          <h3 className="text-sm font-black text-amber-950">Devoluciones de caja para confirmar</h3>
          {pendingCashReturns.map((movement) => (
            <div key={movement.id} className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs font-bold text-amber-900">
              <span>${Number(movement.amount).toLocaleString()} de {movement.fromUserName || movement.fromUserEmail} · {formatDate(movement.date)}</span>
              <button type="button" disabled={Boolean(confirmingCashReturnId)} onClick={() => confirmCashReturn(movement)}
                className="rounded-lg bg-amber-950 px-4 py-2 text-white disabled:opacity-50">
                {confirmingCashReturnId === movement.id ? 'Confirmando...' : 'Confirmar que recibí el dinero'}
              </button>
            </div>
          ))}
        </section>
      )}

      <ProjectDataBoundary state={sectionLoad} scope={loadScope} onRetry={retryProjectLoad}>
      <motion.div
        key={activeTab}
        initial={{ opacity: 0, y: 5 }}
        animate={{ opacity: 1, y: 0 }}
      >
        {activeTab === 'resumen' && (
          <div className="space-y-3 pb-20">
            <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
              <div>
                <div className="space-y-2 p-2.5 sm:space-y-3 sm:p-4">
                  <div className="space-y-2">
                    <h2 className="text-base font-bold text-slate-900">Resumen</h2>
                    <ProjectCommercialSummary project={project} isProjectAdmin={isProjectAdmin} />
                    {pendingUsdBudget && isProjectAdmin && (
                      <p className="text-xs font-semibold text-amber-800">Contrato en USD: presupuesto GOAT pendiente en ARS. El resultado todavía no es comparable.</p>
                    )}
                    {isProjectAdmin && Number(project.controlTotalContractArs) > 0 && Number(project.controlTotalContractUsd) > 0 && (
                      <p className="text-xs font-semibold text-amber-800">Contrato mixto ARS/USD: revisá el presupuesto operativo en ARS antes de comparar resultados. GOAT no convierte el componente USD.</p>
                    )}
                  </div>

                  <ProjectSummaryMetrics isProjectAdmin={isProjectAdmin} budget={summaryBudgetTotal}
                    cost={areaSummaryTotals.actualCost} incidences={summaryIncidenceTotal} balance={summaryProjectedBalance} />

                  <div>
                    <div className="mb-1 flex items-center justify-between text-[8px] font-black uppercase tracking-wide text-slate-400 sm:mb-2 sm:text-[9px] sm:tracking-widest">
                      <span>Uso proyectado del presupuesto</span>
                      <span>{summaryUsedPercent.toFixed(0)}%</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={cn("h-full rounded-full", summaryProjectedBalance < 0 ? "bg-rose-500" : summaryUsedPercent >= 85 ? "bg-yellow-400" : "bg-emerald-500")}
                        style={{ width: `${summaryUsedPercent}%` }}
                      />
                    </div>
                    <div className="mt-1.5 grid grid-cols-2 gap-x-2 gap-y-1 text-[9px] font-bold text-slate-500 sm:mt-3 sm:grid-cols-4 sm:gap-2 sm:text-[10px]">
                      <div>Asignado: <span className="font-black text-slate-900">${areaSummaryTotals.assigned.toLocaleString()}</span></div>
                      <div>Gastado: <span className="font-black text-slate-900">${areaSummaryTotals.spent.toLocaleString()}</span></div>
                      <div>Principal: <span className="font-black text-slate-900">{summaryBudgetItemCount} filas</span></div>
                      <div>Areas: <span className="font-black text-slate-900">{summaryAreaExpenseCount} gastos</span></div>
                    </div>
                  </div>

                  {project.description && <p className="text-sm leading-relaxed text-slate-600">{project.description}</p>}
                </div>
              </div>
            </section>

            <section className="grid grid-cols-1 gap-3 xl:grid-cols-[1fr_0.7fr]">
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="grid grid-cols-1 gap-3 border-b border-slate-100 p-3 sm:grid-cols-2">
                  <div><div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-slate-500">
                    <Calendar className="h-3.5 w-3.5" />
                    Rodaje
                  </div>
                  <div className="mt-1 text-sm font-bold text-slate-900">{formatShootingRange(project)}</div></div>
                  <div><div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-slate-500">
                    <MapPin className="h-3.5 w-3.5" />
                    Locacion
                  </div>
                  <div className="mt-1 text-sm font-bold text-slate-900">{locationValue || 'Locación sin definir'}</div></div>
                </div>
                <div className="p-3">
                  <div className="overflow-hidden rounded-lg border border-slate-100 bg-slate-50">
                    {mapsEmbedUrl ? (
                      <iframe
                        title="Mapa de locacion de rodaje"
                        src={mapsEmbedUrl}
                        className="h-[180px] w-full border-0 sm:h-[220px]"
                        loading="lazy"
                        referrerPolicy="no-referrer-when-downgrade"
                      />
                    ) : (
                      <div className={cn('flex items-center justify-center px-4 text-center text-xs text-slate-500', locationValue ? 'h-[180px] sm:h-[220px]' : 'py-3')}>
                        {locationValue ? 'Abrir Maps para ver esta locacion' : 'Carga una direccion para ver el mapa'}
                      </div>
                    )}
                  </div>
                  {mapsSearchUrl && (
                    <a
                      href={mapsSearchUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2 inline-flex items-center gap-1.5 rounded border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                    >
                      <LinkIcon className="h-3.5 w-3.5" />
                      Abrir en Maps
                    </a>
                  )}
                </div>
              </div>

              <ProjectDataBoundary state={auxiliaryLoad} scope={loadScope} onRetry={retryProjectLoad} label="Cargando contactos del proyecto…">
                <ProjectKeyContacts onSearch={() => setCatalogRequested(loadScope)} people={projectKeyPeople} providers={providers} canEdit={isProjectAdmin} onAssign={updateProjectKeyPerson} />
              </ProjectDataBoundary>

            </section>
          </div>
        )}

        {false && activeTab === 'resumen' && (
          <div className="grid grid-cols-12 gap-3 lg:gap-5">
            <div className="col-span-12 space-y-4">
              <section className="bg-white rounded-xl border border-slate-200 shadow-[0_12px_32px_rgba(15,23,42,0.10)] ring-1 ring-white overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex justify-between items-center bg-gradient-to-r from-slate-100 to-white">
                  <div>
                    <h3 className="font-black text-lg tracking-[-0.02em] text-slate-950">Dirección & Producción</h3>
                    <p className="text-xs font-medium text-slate-500 mt-0.5">Responsables clave del proyecto</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowKeyPeopleData((current) => !current)}
                    className="px-3 py-2 bg-white border border-slate-200 rounded text-[10px] font-black uppercase tracking-widest text-slate-600 hover:border-black hover:text-black transition-all"
                  >
                    {showKeyPeopleData ? 'Ocultar datos' : 'Ver datos'}
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200">
                  {projectKeyPeople.map(({ id: roleId, label, provider }) => (
                      <div key={roleId} className="p-4 space-y-3">
                        <div className="text-[9px] font-black uppercase tracking-[0.16em] text-slate-500">{label}</div>
                        {isProjectAdmin && (
                          <select
                            value={provider?.id || ''}
                            onChange={(event) => updateProjectKeyPerson(roleId, event.target.value)}
                            className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] font-bold focus:outline-none focus:border-blue-500"
                          >
                            <option value="">Sin asignar</option>
                            {providers.map((candidate) => (
                              <option key={candidate.id} value={candidate.id}>{providerDisplayName(candidate)}</option>
                            ))}
                          </select>
                        )}
                        {provider ? (
                          <div>
                            <div className="flex items-center gap-3">
                              <div className="w-12 h-12 rounded-full bg-slate-950 text-white flex items-center justify-center text-sm font-black uppercase shadow-lg shadow-slate-900/20">
                                {providerDisplayName(provider)[0] || 'P'}
                              </div>
                              <div className="min-w-0">
                                <div className="text-sm font-black text-slate-950 truncate">{providerDisplayName(provider)}</div>
                                <div className="text-[10px] font-black text-blue-700 uppercase tracking-widest">
                                  {showKeyPeopleData ? 'Datos visibles' : 'Datos ocultos'}
                                </div>
                              </div>
                            </div>
                            {showKeyPeopleData && (
                              <div className="mt-4 text-xs text-slate-500 space-y-2 border-t border-slate-100 pt-4">
                                <div><span className="font-bold text-slate-700">Email:</span> {provider.email || provider.adminEmail || '-'}</div>
                                <div><span className="font-bold text-slate-700">Tel:</span> {provider.phone || '-'}</div>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="py-4 text-[10px] font-bold uppercase tracking-widest text-slate-300">Sin asignar</div>
                        )}
                      </div>
                  ))}
                </div>
              </section>

              <section className="space-y-4">
                <div className="flex items-center justify-between px-1">
                  <h3 className="text-2xl font-black tracking-[-0.04em] text-slate-950">
                    {isProjectAdmin ? 'Presupuesto' : 'Mis áreas asignadas'}
                  </h3>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="border border-slate-200 rounded-2xl p-5 bg-white text-slate-950 shadow-[0_14px_34px_rgba(15,23,42,0.11)] ring-1 ring-white">
                    {isProjectAdmin ? (
                      <>
                        <div className="text-[10px] font-black uppercase tracking-[0.22em] text-slate-500">Presupuesto</div>
                        <div className="text-3xl font-black mt-1 tracking-[-0.04em] text-slate-950">${Number(project.budgetTotal || 0).toLocaleString()}</div>
                        <div className="mt-3 text-[10px] font-semibold text-slate-500">
                          Valor total del proyecto
                          <span className="mx-2 text-slate-300">•</span>
                          Cliente: <span className="font-black text-slate-800">{project.clientName || 'Sin asignar'}</span>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="text-[10px] font-black uppercase tracking-[0.22em] text-slate-500">Presupuesto Asignado (Mis Áreas)</div>
                        <div className="text-3xl font-black mt-1 tracking-[-0.04em] text-slate-950">
                          ${(isProjectAdmin ? getAssignedBudgetTotal(project, visibleBudgetItems) : areaSummaryTotals.assigned).toLocaleString()}
                        </div>
                        <div className="mt-3 text-[10px] font-semibold text-slate-500 truncate">
                          {userPermissions?.allowedCategories?.length
                            ? userPermissions.allowedCategories.join(', ')
                            : 'Sin áreas asignadas'}
                        </div>
                      </>
                    )}
                  </div>

                  <div className="border border-slate-200 rounded-2xl p-5 bg-white text-slate-950 shadow-[0_14px_34px_rgba(15,23,42,0.11)] ring-1 ring-white">
                    <div className="flex flex-col gap-3">
                      <div>
                        <div className="text-[10px] font-black uppercase tracking-[0.22em] text-blue-700">Saldo Proyectado</div>
                        <div className={cn("text-3xl font-black mt-1 tracking-[-0.04em]", areaSummaryTotals.projectedBalance >= 0 ? "text-slate-950" : "text-rose-600")}>${areaSummaryTotals.projectedBalance.toLocaleString()}</div>
                      </div>
                      <div className="grid grid-cols-3 gap-3 text-left md:text-right">
                        <div>
                          <div className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Asignado áreas</div>
                          <div className="text-base font-black text-slate-950">${areaSummaryTotals.assigned.toLocaleString()}</div>
                        </div>
                        <div>
                          <div className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Gastado</div>
                          <div className="text-base font-black text-slate-950">${areaSummaryTotals.spent.toLocaleString()}</div>
                        </div>
                        <div>
                          <div className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Costo proyectado</div>
                          <div className="text-base font-black text-slate-950">${areaSummaryTotals.actualCost.toLocaleString()}</div>
                        </div>
                      </div>
                    </div>
                  </div>
                  {areaSummaryRows.map((row) => (
                    <div key={row.area} className="border border-slate-200 rounded-xl p-4 bg-white shadow-[0_10px_26px_rgba(15,23,42,0.10)] ring-1 ring-white hover:-translate-y-0.5 hover:shadow-[0_20px_42px_rgba(15,23,42,0.13)] transition-all">
                      <div className="flex items-start justify-between gap-3 mb-3">
                        <div>
                          <div className="text-base font-black tracking-[-0.02em] text-slate-950">{row.area}</div>
                          <div className="text-[10px] font-black text-blue-700 uppercase tracking-widest mt-1">{row.usedPercent.toFixed(0)}% consumido</div>
                        </div>
                        <div className={cn("text-sm font-black font-mono", row.balance >= 0 ? "text-emerald-600" : "text-rose-600")}>
                          ${row.balance.toLocaleString()}
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-center">
                        <div>
                          <div className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Asignado</div>
                          <div className="text-xs font-bold text-slate-900">${row.assigned.toLocaleString()}</div>
                        </div>
                        <div>
                          <div className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Gastado</div>
                          <div className="text-xs font-bold text-slate-900">${row.spent.toLocaleString()}</div>
                        </div>
                        <div>
                          <div className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Diferencia</div>
                          <div className={cn("text-xs font-bold", row.balance >= 0 ? "text-emerald-600" : "text-rose-600")}>${row.balance.toLocaleString()}</div>
                        </div>
                      </div>
                      <div className="mt-3 h-2 bg-slate-200 rounded-full overflow-hidden shadow-inner">
                        <div className={cn("h-full rounded-full", row.balance < 0 ? "bg-rose-500" : row.usedPercent >= 85 ? "bg-yellow-400" : "bg-emerald-500")} style={{ width: `${row.usedPercent}%` }} />
                      </div>
                    </div>
                  ))}
                  {areaSummaryRows.length === 0 && (
                    <div className="md:col-span-2 p-6 text-center text-[10px] font-bold uppercase tracking-widest text-slate-300">
                      No hay áreas asignadas con presupuesto o gastos
                    </div>
                  )}
                </div>
              </section>

              <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50/30">
                  <h3 className="font-bold text-[10px] uppercase tracking-widest">Descripción del Proyecto</h3>
                </div>
                <div className="p-8 text-slate-600 leading-relaxed text-sm">
                    {project.description || 'No hay una descripción extendida registrada para esta producción audiovisual.'}
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'presupuesto' && (
          <div className="space-y-2 pb-20 sm:space-y-3">
            <header className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-2.5 shadow-sm sm:flex-wrap sm:p-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">Presupuesto</h2>
              </div>
              <div className="flex flex-wrap gap-2">
                {canEditMainBudget && (
                  <div className="hidden flex-wrap gap-1 sm:flex">
                    <button 
                      onClick={downloadTemplate}
                      className="px-4 py-2 bg-white border border-slate-200 text-slate-600 text-[10px] font-bold uppercase tracking-widest hover:bg-slate-50 transition-all flex items-center gap-2 rounded"
                      title="Descargar plantilla Excel con el formato correcto"
                    >
                      <Download className="w-3 h-3" />
                      Plantilla
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowCopyBudgetModal(true)}
                      className="px-4 py-2 bg-white border border-slate-200 text-slate-600 text-[10px] font-bold uppercase tracking-widest hover:bg-slate-50 transition-all flex items-center gap-2 rounded"
                    >
                      <ArrowRight className="w-3 h-3" />
                      Copiar presupuesto
                    </button>
                    <label className="px-4 py-2 bg-white border border-slate-200 text-slate-600 text-[10px] font-bold uppercase tracking-widest hover:bg-slate-50 transition-all flex items-center gap-2 rounded cursor-pointer relative group">
                      <Upload className="w-3 h-3" />
                      Importar Excel/CSV
                      <input type="file" accept=".csv, .xlsx, .xls" className="hidden" onChange={handleFileUpload} />
                      <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 p-3 bg-slate-900 text-white text-[10px] rounded shadow-xl opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all w-48 z-50">
                        <div className="font-bold mb-1 border-b border-white/20 pb-1">Columnas requeridas:</div>
                        <ul className="list-disc pl-4 space-y-1 opacity-80">
                          <li>Area</li>
                          <li>Proveedor</li>
                          <li>Descripción</li>
                          <li>Cantidad</li>
                          <li>P Unitario</li>
                        </ul>
                      </div>
                    </label>
                  </div>
                )}
                {canEditMainBudget && (
                  <button 
                    onClick={addCategory}
                    className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold hover:bg-slate-50"
                  >
                    <Plus className="w-3 h-3" />
                    Nueva Categoría
                  </button>
                )}
              </div>
            </header>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex min-h-10 min-w-[220px] flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1">
                <Search className="h-3.5 w-3.5 text-slate-400" />
                <input value={budgetSearch} onChange={event => setBudgetSearch(event.target.value)}
                  placeholder="Buscar gasto…" aria-label="Buscar gasto en Presu Ppal"
                  className="w-full bg-transparent text-sm text-slate-800 placeholder:text-slate-500 focus:outline-none" />
                {budgetSearch && <button type="button" onClick={() => setBudgetSearch('')} title="Limpiar búsqueda"><X className="h-3 w-3 text-slate-400" /></button>}
              </div>
              <ExpenseFilters value={budgetFilter} onChange={setBudgetFilter} payments={isProjectAdmin} />
              {budgetFiltering && <span className="text-[10px] text-slate-500">{filteredBudgetItems.length + filteredIncomingBudget.length} de {visibleBudgetItems.length + incomingBudget.length} gastos · los totales del proyecto se conservan</span>}
            </div>
            {linkedBudget && <button type="button" className="rounded bg-indigo-50 px-3 py-2 text-sm text-indigo-800" onClick={clearLinked}>Viendo la partida original · Volver al listado</button>}
            {budgetFiltering && !filteredBudgetCategories.length && <p className="rounded-lg border border-slate-200 bg-white p-4 text-xs text-slate-500">No hay categorías o gastos que coincidan con la búsqueda.</p>}
            {isCompactAreas && <div className="space-y-3 md:hidden">
              {filteredBudgetCategories.map((area) => {
                const areaItems = filteredBudgetItems
                  .filter((item) => item.area === area)
                  .sort((a, b) => (a.order || 0) - (b.order || 0));
                const isCollapsed = !budgetFiltering && Boolean(collapsedCategories[area]);
                const areaTotal = getCategoryBudget(project, budgetItems, area);

                return (
                  <section key={`mobile-budget-${area}`} className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                    <div className="flex items-center gap-2 border-l-4 border-emerald-400 bg-slate-900 px-3 py-2.5 text-white">
                      <button
                        type="button"
                        onClick={() => toggleCategory(area)}
                        disabled={budgetFiltering} aria-expanded={!isCollapsed}
                        className="p-1 text-slate-300 hover:text-white"
                        title={budgetFiltering ? 'Resultados desplegados al filtrar' : isCollapsed ? 'Expandir categoría' : 'Colapsar categoría'}
                      >
                        {isCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[10px] font-black uppercase tracking-widest">{area}</div>
                        <div className="text-[8px] font-bold uppercase tracking-widest text-slate-400">{areaItems.length} gastos</div>
                      </div>
                      <div className="text-right">
                        <div className="text-[7px] font-black uppercase tracking-widest text-slate-400">Presupuesto</div>
                        <div className="font-mono text-[11px] font-black text-emerald-300">${areaTotal.toLocaleString()}</div>
                      </div>
                      {canEditMainBudget && <button type="button" onClick={() => editCategoryBudget(area)} aria-label={`Asignar presupuesto de ${area}`} title="Asignar presupuesto" className="rounded border border-white/20 bg-white p-2 text-slate-800 hover:bg-indigo-50"><Pencil className="h-3.5 w-3.5" /></button>}
                      {canEditMainBudget && !activeAreas.includes(area) && (
                        <button
                          type="button"
                          onClick={() => addEmptyRow(area)}
                          className="rounded border border-white/20 bg-white p-1.5 text-slate-800"
                          title="Agregar gasto"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    {!isCollapsed && (
                      <div className="space-y-2 bg-slate-100/80 p-2">
                        {!areaItems.length && !incomingBudget.some(cost => cost.area === area) && directCategoryBudget(project, area) !== null && <p className="p-3 text-xs text-slate-500">Presupuesto global asignado. Cargá el detalle de los gastos en Áreas.</p>}
                        <IncomingShares costs={filteredIncomingBudget.filter(cost => cost.area === area)} />
                        {areaItems.map((item) => renderMobileExpenseCard({
                          item,
                          collectionName: 'budgetItems',
                          onUpdate: updateBudgetItem,
                          onDelete: deleteBudgetItem,
                          canEdit: canEditMainBudget,
                          canDelete: canEditMainBudget && !item.shootShare,
                          canCopyProviderInfo: isProjectAdmin || isProductionLead,
                        }))}
                        {canEditMainBudget && !activeAreas.includes(area) && (
                          <button
                            type="button"
                            onClick={() => addEmptyRow(area)}
                            className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            <Plus className="h-3 w-3" />
                            Nuevo gasto
                          </button>
                        )}
                      </div>
                    )}
                  </section>
                );
              })}
              <div className="rounded-xl bg-slate-900 px-4 py-3 text-right text-white">
                <div className="text-[8px] font-bold uppercase tracking-widest text-slate-400">Total presupuesto del proyecto</div>
                <div className="font-mono text-lg font-black">${getAssignedBudgetTotal(project, visibleBudgetItems, isProjectAdmin ? undefined : visibleCategories).toLocaleString()}</div>
              </div>
            </div>}

            {!isCompactAreas && <div className="hidden overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm md:block">
              <div className="expense-table overflow-x-auto">
              <div className="min-w-[1016px]">
                {/* Header Row */}
                <div className="expense-heading grid expense-grid items-center gap-2 whitespace-nowrap border-b border-slate-200 bg-slate-50 px-6 py-1.5 leading-3">
                  <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Proveedor</div>
                  <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Descripción</div>
                  <div className="text-center text-[10px] font-bold uppercase tracking-widest text-slate-400">Factura</div>
                  <div className="text-center text-[10px] font-bold uppercase tracking-widest text-slate-400">P. Unitario</div>
                  <div className="text-center text-[10px] font-bold uppercase tracking-widest text-slate-400">Cant.</div>
                  <div className="text-right text-[10px] font-bold uppercase tracking-widest text-slate-400">Total</div>
                  <div className="text-center text-[10px] font-bold uppercase tracking-widest text-slate-400">Fecha de pago</div>
                  <div className="text-center text-[10px] font-bold uppercase tracking-widest text-slate-400">Plazo</div>
                  <div className="text-center text-[10px] font-bold uppercase tracking-widest text-slate-400">Otros</div>
                  <div className="text-center text-[10px] font-bold uppercase tracking-widest text-slate-400">Pagos</div>
                </div>

                <DragDropContext onDragEnd={canEditMainBudget && !budgetFiltering ? onDragEnd : () => {}}>
                  <Droppable droppableId="all-categories" type="category">
                    {(provided) => (
                      <div {...provided.droppableProps} ref={provided.innerRef}>
                        {filteredBudgetCategories.map((area, areaIndex) => {
                          const areaItems = filteredBudgetItems
                            .filter(i => i.area === area)
                            .sort((a, b) => (a.order || 0) - (b.order || 0));
                          const isCollapsed = !budgetFiltering && Boolean(collapsedCategories[area]);
                          const areaTotal = getCategoryBudget(project, budgetItems, area);

                          const DraggableComponent = Draggable as any;
                          return (
                            <DraggableComponent key={area} draggableId={area} index={areaIndex} isDragDisabled={!canEditMainBudget || budgetFiltering}>
                              {(provided: any) => (
                                <div
                                  ref={provided.innerRef}
                                  {...provided.draggableProps}
                                  className="border-b border-slate-100 last:border-0"
                                >
                                  {/* Category Row */}
                                  <div className="bg-slate-900 text-white px-4 py-3 flex items-center justify-between group border-l-4 border-emerald-400 shadow-sm">
                                    <div className="flex items-center gap-3 flex-1">
                                      <div {...provided.dragHandleProps} className={cn("text-slate-300", canEditMainBudget ? "hover:text-slate-500 cursor-grab active:cursor-grabbing" : "opacity-30")}>
                                        <GripVertical className="w-4 h-4" />
                                      </div>
                                      <button 
                                        onClick={() => toggleCategory(area)}
                                        disabled={budgetFiltering} aria-expanded={!isCollapsed}
                                        title={budgetFiltering ? 'Resultados desplegados al filtrar' : isCollapsed ? 'Expandir categoría' : 'Colapsar categoría'}
                                        className="p-1 text-slate-300 hover:text-white transition-colors"
                                      >
                                        {isCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                                      </button>
                                      <span 
                                        className={cn(
                                          "text-[12px] font-black uppercase tracking-[0.18em] text-white",
                                          canEditMainBudget && "cursor-pointer hover:underline"
                                        )}
                                        onClick={() => canEditMainBudget && renameCategory(area)}
                                        title={canEditMainBudget ? "Click para renombrar" : ""}
                                      >
                                        {area}
                                      </span>
                                      <span className="text-[10px] text-slate-300 font-bold">({areaItems.length} ítems)</span>
                                    </div>
                                    
                                    <div className="flex items-center gap-6">
                                      <div className="text-[10px] font-black tracking-widest text-emerald-300">
                                        PRESUPUESTO: ${areaTotal.toLocaleString()}
                                      </div>
                                      <div className="flex items-center gap-1">
                                        {canEditMainBudget && <button type="button" onClick={() => editCategoryBudget(area)} aria-label={`Asignar presupuesto de ${area}`} title="Asignar presupuesto" className="rounded border border-slate-200 bg-white p-2 text-slate-700 hover:bg-indigo-50"><Pencil className="h-3.5 w-3.5" /></button>}
                                        {canEditMainBudget && !activeAreas.includes(area) && (
                                        <button 
                                          onClick={() => addEmptyRow(area)}
                                          className="p-1.5 text-slate-400 hover:text-black transition-colors bg-white border border-slate-200 rounded"
                                          title="Agregar ítem"
                                        >
                                          <Plus className="w-3.5 h-3.5" />
                                        </button>
                                        )}
                                        {canEditMainBudget && (
                                          <button 
                                            onClick={() => deleteCategory(area)}
                                            className="p-1.5 text-slate-300 hover:text-red-500 transition-colors opacity-0 group-hover:opacity-100"
                                            title="Eliminar categoría"
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  </div>

                                  {/* Draggable Items List */}
                                  {!isCollapsed && (
                                    <Droppable droppableId={area} type="item">
                                      {(provided) => (
                                        <div
                                          {...provided.droppableProps}
                                          ref={provided.innerRef}
                                          className="min-h-[10px]"
                                        >
                                          {!areaItems.length && !incomingBudget.some(cost => cost.area === area) && directCategoryBudget(project, area) !== null && <p className="px-6 py-4 text-xs text-slate-500">Presupuesto global asignado. Cargá el detalle de los gastos en Áreas.</p>}
                                          <IncomingShares costs={filteredIncomingBudget.filter(cost => cost.area === area)} />
                                          {areaItems.map((item, index) => {
                                            const DraggableComponent = Draggable as any;
                                            return (
                                              <DraggableComponent key={item.id} draggableId={item.id} index={index} isDragDisabled={budgetFiltering || !canEditMainBudget || !!item.shootShare}>
                                                {(provided: any, snapshot: any) => (
                                                  <div
                                                    ref={provided.innerRef}
                                                    {...provided.draggableProps}
                                                    onDragEnter={(event) => {
                                                      if (!isFileDrag(event) || !canManageItemFiles(item, 'budgetItems')) return;
                                                      event.preventDefault();
                                                      setDragOverExpenseId(item.id);
                                                    }}
                                                    onDragOver={(event) => {
                                                      if (!isFileDrag(event)) return;
                                                      event.preventDefault();
                                                      event.dataTransfer.dropEffect = canManageItemFiles(item, 'budgetItems') ? 'copy' : 'none';
                                                      if (canManageItemFiles(item, 'budgetItems')) setDragOverExpenseId(item.id);
                                                    }}
                                                    onDragLeave={(event) => {
                                                      if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragOverExpenseId(null);
                                                    }}
                                                    onDrop={(event) => {
                                                      if (isFileDrag(event) && canManageItemFiles(item, 'budgetItems')) {
                                                        handleInvoiceDrop(event, item, 'budgetItems');
                                                      }
                                                    }}
                                                    className={cn(
                                                      "group relative flex items-center border-b border-slate-50 px-6 py-2 transition-colors last:border-0",
                                                      dragOverExpenseId === item.id
                                                        ? "bg-emerald-50 ring-2 ring-inset ring-emerald-400"
                                                        : expenseNeedsProviderRegistration(item, providers, registrationEvidence) ? "bg-amber-50 hover:bg-amber-100/70" : "bg-white hover:bg-slate-50",
                                                      snapshot.isDragging && DRAGGING_EXPENSE_ROW_CLASS
                                                    )}
                                                  >
                                                    {dragOverExpenseId === item.id && <InvoiceDropOverlay />}
                                                    <div className="flex w-full items-center">
                                                      <ExpenseDragHandle
                                                        dragHandleProps={provided.dragHandleProps}
                                                        disabled={!canEditMainBudget || budgetFiltering || !!item.shootShare}
                                                        className="absolute left-1"
                                                      />
                                                      <div className="grid w-full expense-grid items-center gap-2">
                                                        <div>
                                                          <BudgetRowCell 
                                                            item={item} 
                                                            providers={providers} registrationEvidence={registrationEvidence}
                                                            onUpdate={updateBudgetItem} 
                                                            onDelete={deleteBudgetItem} 
                                                            type="provider" collectionName="budgetItems"
                                                            canCopyProviderInfo={isProjectAdmin || isProductionLead}
                                                            onCreateProviderInvite={(row) => createProviderInviteForItem(row, 'budgetItems')}
                                                            onDetachProviderInvite={isProjectAdmin ? row => detachProviderInviteForItem(row, 'budgetItems') : undefined}
                                                            creatingProviderInvite={!!generatingProviderInviteLinks[`budgetItems-${item.id}`]}
                                                            disabled={!canEditMainBudget}
                                                          />
                                                          {renderDistribution(item, 'budgetItems')}
                                                        </div>
                                                        <div>
                                                          <BudgetRowCell 
                                                            item={item} 
                                                            onUpdate={saveBudgetDetails}
                                                            type="description"
                                                            disabled={!canEditMainBudget || !!item.shootShare}
                                                          />
                                                        </div>
                                                        <div>{renderExpenseInvoiceCell(item, 'budgetItems')}<InvoiceNotice item={item} /></div>
                                                        <div>
                                                          <BudgetRowCell 
                                                            item={item} 
                                                            onUpdate={saveBudgetDetails}
                                                            type="price"
                                                            disabled={!canEditMainBudget || !!item.shootShare}
                                                          />
                                                        </div>
                                                        <div className="text-center font-mono">
                                                          <BudgetRowCell 
                                                            item={item} 
                                                            onUpdate={saveBudgetDetails}
                                                            type="quantity"
                                                            disabled={!canEditMainBudget || !!item.shootShare}
                                                          />
                                                        </div>
                                                        <div className="text-right text-xs font-bold text-slate-900">
                                                          ${item.total?.toLocaleString('es-AR')}
                                                        </div>
                                                        <div>
                                                          {renderPaymentScheduleCell(item, 'budgetItems', !canEditPaymentDateForItem(item, 'budgetItems'))}
                                                        </div>
                                                        <div>
                                                          {renderPaymentLeadTimeCell(item)}
                                                        </div>
                                                        <div>{renderExpenseReceiptsCell(item, 'budgetItems')}</div>
                                                        <div className="flex items-center justify-center gap-2">
                                                          <BudgetRowCell 
                                                            item={item} 
                                                            onUpdate={updateBudgetItem} 
                                                            type="paid"
                                                            disabledPayment={activeAreas.includes(item.area)}
                                                            onManagePayment={(item) => openPaymentModal(item, 'budgetItems')}
                                                            disabled={!canEditMainBudget}
                                                          />
                                                          {canEditMainBudget && !item.shootShare && (
                                                            <button
                                                              type="button"
                                                              onClick={() => deleteBudgetItem(item.id)}
                                                              className="inline-flex h-7 w-7 items-center justify-center rounded border border-red-100 bg-red-50 text-red-600 transition-all hover:bg-red-600 hover:text-white"
                                                              title="Eliminar partida"
                                                            >
                                                              <Trash2 className="w-3 h-3" />
                                                            </button>
                                                          )}
                                                        </div>
                                                      </div>
                                                    </div>
                                                  </div>
                                                )}
                                              </DraggableComponent>
                                            );
                                          })}
                                          {provided.placeholder}
                                          {canEditMainBudget && !activeAreas.includes(area) && (
                                            <button
                                              type="button"
                                              onClick={() => addEmptyRow(area)}
                                              className="flex min-h-10 w-full items-center justify-center border-t border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-950"
                                              title="Agregar nuevo gasto"
                                            >
                                              <span className="flex items-center justify-center gap-1.5 text-xs font-semibold">
                                                <Plus className="h-3 w-3" />
                                                Nuevo gasto
                                              </span>
                                            </button>
                                          )}
                                        </div>
                                      )}
                                    </Droppable>
                                  )}
                                </div>
                              )}
                            </DraggableComponent>
                          );
                        })}
                        {provided.placeholder}
                      </div>
                    )}
                  </Droppable>
                </DragDropContext>

                {/* Footer Total Row */}
                <div className="grid grid-cols-12 bg-slate-900 text-white px-4 py-5 items-center">
                  <div className="col-span-10 text-right text-[11px] font-bold uppercase tracking-widest text-slate-400">Total presupuesto del proyecto</div>
                  <div className="col-span-1 text-right text-xl font-bold font-mono">
                    ${getAssignedBudgetTotal(project, visibleBudgetItems, isProjectAdmin ? undefined : visibleCategories).toLocaleString()}
                  </div>
                  <div className="col-span-1"></div>
                </div>
              </div>
              </div>
            </div>}
          </div>
        )}

        {activeTab === 'areas' && (
          <div className="space-y-2 pb-20 sm:space-y-4">
            <header className="flex items-center justify-between gap-2">
              <h2 className="sr-only">Áreas</h2>
              {project.shootRevision ? <span className="rounded bg-indigo-50 px-2 py-1 text-xs text-indigo-800">Rodaje compartido</span>
                : isGlobalAdmin && <button className="rounded border px-2 py-1 text-xs" onClick={() => setShootDialog({ scope: loadScope })}>Compartir rodaje</button>}
            <div className="min-w-0 flex-1 flex items-center gap-2 p-1 rounded-lg overflow-x-auto scrollbar-hide">
              {visibleCategories.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => saveSelectedAreaTabs(visibleCategories)}
                    disabled={Boolean(areaExpenseSearchTerm)} title={areaExpenseSearchTerm ? 'Limpiá la búsqueda para filtrar áreas' : undefined}
                    className="shrink-0 px-3 py-2 text-xs font-medium rounded-md bg-white border border-slate-200 text-slate-500 hover:border-black hover:text-black transition-colors"
                  >
                    Todas
                  </button>
                  <button
                    type="button"
                    onClick={() => saveSelectedAreaTabs([])}
                    disabled={Boolean(areaExpenseSearchTerm)} title={areaExpenseSearchTerm ? 'Limpiá la búsqueda para filtrar áreas' : undefined}
                    className="shrink-0 px-3 py-2 text-xs font-medium rounded-md bg-white border border-slate-200 text-slate-500 hover:border-black hover:text-black transition-colors"
                  >
                    Limpiar
                  </button>
                  <div className="h-6 w-px shrink-0 bg-slate-200" />
                </>
              )}
              {visibleCategories.map((area) => (
                <button
                  key={area} aria-pressed={selectedVisibleAreas.includes(area)}
                  disabled={Boolean(areaExpenseSearchTerm)} title={areaExpenseSearchTerm ? 'Limpiá la búsqueda para filtrar áreas' : undefined}
                  onClick={() => saveSelectedAreaTabs(
                    selectedVisibleAreas.includes(area)
                      ? selectedVisibleAreas.filter((item) => item !== area)
                      : [...selectedVisibleAreas, area]
                  )}
                  className={cn(
                    "px-4 py-2 text-xs font-semibold rounded-md transition-all whitespace-nowrap",
                    selectedVisibleAreas.includes(area)
                      ? "bg-slate-900 text-white shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  )}
                >
                  {area}
                </button>
              ))}
              {activeAreas.length === 0 && (
                <div className="px-4 py-2 text-[10px] text-slate-400 uppercase font-bold tracking-widest">
                  No hay áreas activas para gestión
                </div>
              )}
            </div>
              {isProjectAdmin && (
                <div className="relative" ref={areaSelectorRef}>
                  <button
                    onClick={() => setIsAreaSelectorOpen(!isAreaSelectorOpen)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold hover:bg-slate-50"
                  >
                    <Plus className="w-3 h-3" />
                    {isAreaSelectorOpen ? 'Cancelar' : 'Activar área'}
                  </button>

                  {isAreaSelectorOpen && (
                    <div className="absolute right-0 mt-2 w-64 bg-white border border-slate-200 rounded-xl shadow-xl z-[110] p-2 max-h-80 overflow-y-auto">
                      <div className="text-[9px] font-black uppercase text-slate-400 tracking-widest px-3 py-2 border-b border-slate-50 mb-2">Selecciona un área</div>
                      {categories.filter(c => !activeAreas.includes(c)).length === 0 ? (
                        <div className="text-[10px] text-slate-400 p-4 text-center">No hay más áreas para activar</div>
                      ) : (
                        categories
                          .filter(c => !activeAreas.includes(c))
                          .map(area => (
                            <button
                              key={area}
                              onClick={() => {
                                addActiveArea(area);
                                setIsAreaSelectorOpen(false);
                              }}
                              className="w-full text-left px-4 py-2 text-[10px] uppercase font-bold tracking-widest hover:bg-slate-50 rounded transition-colors"
                            >
                              {area}
                            </button>
                          ))
                      )}
                    </div>
                  )}
                </div>
              )}
            </header>

            <div className="flex flex-wrap items-center gap-2">
              <div className="expense-search grid w-full sm:w-auto min-w-0 grid-cols-2 gap-2 sm:flex sm:shrink-0 sm:items-center">
              <div className="flex min-w-0 items-center gap-1.5 px-2 py-1 bg-white border border-slate-200 rounded-lg sm:gap-2 sm:px-3">
                <span className="sr-only">Orden</span>
                <select
                  aria-label="Orden de gastos de áreas"
                  value={areaExpenseSort}
                  onChange={(event) => setAreaExpenseSort(event.target.value as AreaExpenseSortKey)}
                  className="min-w-0 flex-1 bg-transparent text-[10px] font-bold text-slate-700 focus:outline-none"
                >
                  {AREA_EXPENSE_SORT_OPTIONS.map((option) => (
                    <option key={option.id} value={option.id}>{option.label}</option>
                  ))}
                </select>
              </div>
              <div className="flex min-w-0 items-center gap-1.5 px-2 py-1 bg-white border border-slate-200 rounded-lg sm:min-w-[220px] sm:gap-2 sm:px-3">
                <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <input
                  aria-label="Buscar gasto en áreas"
                  value={areaExpenseSearch}
                  onChange={(event) => setAreaExpenseSearch(event.target.value)}
                  placeholder="Buscar gasto..."
                  className="min-w-0 w-full bg-transparent text-sm text-slate-800 placeholder:text-slate-500 focus:outline-none"
                />
                {areaExpenseSearch && <button type="button" onClick={() => setAreaExpenseSearch('')} aria-label="Limpiar búsqueda en Áreas" title="Limpiar búsqueda"><X className="h-3 w-3 text-slate-400" /></button>}
              </div>
            </div>
              <ExpenseFilters value={areaFilter} onChange={setAreaFilter} />
              {areaFiltering && <span role="status" className="text-xs text-slate-600">
                {visibleExpenseCount} {visibleExpenseCount === 1 ? 'gasto' : 'gastos'}{areaExpenseSearchTerm && ' en todas las áreas habilitadas'}
                {' · Totales por área sin filtrar'}
              </span>}
            </div>
            {linkedExpense && <button type="button" className="rounded bg-indigo-50 px-3 py-2 text-sm text-indigo-800" onClick={clearLinked}>Viendo el gasto original · Volver al listado</button>}
            {project.shootRevision && <p className="text-xs text-slate-600">
              Gastado incluye solo la parte de este video. La factura y el pago completo quedan en el proyecto donde se cargó el gasto.
            </p>}
            {selectedAreaDashboardRows.length > 0 && (
              <div className="space-y-4">
                {searchedRows.length > 1 && <AreaBudgetSummary
                  assigned={areaDashboardTotals.assigned}
                  spent={areaDashboardTotals.spent}
                  balance={areaDashboardTotals.balance}
                  areas={searchedRows.map(row => row.area)}
                />}

                <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
                <DragDropContext
                  // The pointer anchor keeps collapse stable; autoscroll still lets
                  // a complete subcategory reach destinations below the viewport.
                  autoScrollerOptions={{ disabled: false }}
                  onBeforeCapture={({ draggableId }) => {
                    const kind = draggableId.startsWith('area-category|')
                      ? 'area-category'
                      : draggableId.startsWith('area-subcategory|') ? 'area-subcategory' : null;
                    if (kind) {
                      const layout = collapseAroundDraggedRow(draggableId, () => flushSync(() => setStructureDragKind(kind)));
                      flushSync(() => setStructureDragLayout(layout));
                    }
                  }}
                  onDragEnd={onAreaDragEnd}
                >
                <Droppable droppableId="area-category-list" type="area-category" isDropDisabled={!isProjectAdmin || areaFiltering}>
                {(categoryListProvided) => (
                <div
                  ref={categoryListProvided.innerRef}
                  {...categoryListProvided.droppableProps}
                  data-structure-drag-list
                  style={{ ...structureDragLayout, overflowAnchor: 'none', boxSizing: 'border-box' }}
                >
                {selectedAreaDashboardRows.map((areaRow, areaIndex) => (
                <StructureDraggable
                  key={areaRow.area}
                  draggableId={`area-category|${encodeURIComponent(areaRow.area)}`}
                  index={areaIndex}
                  isDragDisabled={!isProjectAdmin || isSavingAreaStructure || areaFiltering}
                >
                {(categoryProvided: any, categorySnapshot: any) => (
                <div
                  ref={categoryProvided.innerRef}
                  {...categoryProvided.draggableProps}
                  data-structure-drag-id={`area-category|${encodeURIComponent(areaRow.area)}`}
                  className={cn('border-b border-slate-100 last:border-0 transition-colors', categorySnapshot.isDragging && 'shadow-xl')}
                >
                  <Droppable
                    droppableId={areaExpenseAreaDroppableId(areaRow.area)}
                    type="area-expense"
                    isDropDisabled={!canEditAreaSubcategory(areaRow.area, '')}
                  >
                    {(headerProvided, headerSnapshot) => (
                  <div
                    ref={headerProvided.innerRef}
                    {...headerProvided.droppableProps}
                    className={cn(
                      "flex flex-col gap-2 border-l-4 border-emerald-400 bg-slate-900 px-2 py-2 text-white shadow-sm transition-shadow sm:flex-row sm:items-center sm:justify-between sm:px-4 sm:py-3",
                      headerSnapshot.isDraggingOver && "ring-2 ring-inset ring-emerald-400"
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-1.5 sm:gap-3">
                      {isProjectAdmin && (
                        <div
                          {...categoryProvided.dragHandleProps}
                          className={cn('cursor-grab rounded p-1 text-slate-300 hover:bg-white/10 hover:text-white', areaFiltering && 'cursor-not-allowed opacity-40')}
                          title={areaFiltering ? 'Quitá los filtros para ordenar categorías' : `Mover categoría ${areaRow.area}`}
                          aria-label={`Mover categoría ${areaRow.area}`}
                        >
                          <GripVertical className="h-4 w-4" />
                        </div>
                      )}
                       <button
                         type="button"
                         onClick={() => toggleCategory(areaRow.area)}
                         className="p-1 text-slate-300 hover:text-white transition-colors"
                         disabled={areaFiltering} aria-expanded={!expenseGroupCollapsed(collapsedCategories[areaRow.area], areaExpenseSearchTerm, areaFilter !== 'all')}
                         title={areaFiltering ? 'Resultados desplegados al filtrar' : collapsedCategories[areaRow.area] ? 'Expandir área' : 'Colapsar área'}
                       >
                          {expenseGroupCollapsed(collapsedCategories[areaRow.area], areaExpenseSearchTerm, areaFilter !== 'all') || structureDragKind === 'area-category' ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                       </button>
                      <h3 className="min-w-0 text-sm font-semibold text-white flex items-center gap-1.5 sm:gap-2">
                        <LayoutGrid className="w-3 h-3 shrink-0" />
                        <span className="truncate">{areaRow.area}</span>
                      </h3>
                      {isProjectAdmin && <AreaOptions area={areaRow.area}
                        deleting={deletingAreaName === areaRow.area} onDeactivate={() => removeActiveArea(areaRow.area)}
                        onDelete={() => deleteActiveArea(areaRow.area)} />}
                    </div>
                     <div className="flex w-full flex-wrap items-center justify-end gap-1 sm:w-auto sm:gap-2">
                      <div className="grid w-full grid-cols-3 gap-1 sm:min-w-[310px] sm:w-auto sm:gap-2">
                        <div className="rounded border border-white/10 bg-white/10 px-2 py-1">
                          <div className="text-[11px] font-medium text-slate-300">Asignado</div>
                          <div className="wrap-anywhere tabular-nums text-xs font-semibold text-white">${areaRow.assigned.toLocaleString('es-AR')}</div>
                        </div>
                        <div className="rounded border border-white/10 bg-white/10 px-2 py-1">
                          <div className="text-[11px] font-medium text-slate-300">Gastado</div>
                          <div className="wrap-anywhere tabular-nums text-xs font-semibold text-white">${areaRow.spent.toLocaleString('es-AR')}</div>
                        </div>
                        <div className="rounded border border-white/10 bg-white/10 px-2 py-1">
                          <div className="text-[11px] font-medium text-slate-300">Saldo</div>
                          <div className={cn("wrap-anywhere tabular-nums text-xs font-semibold", areaRow.balance >= 0 ? "text-emerald-300" : "text-red-300")}>${areaRow.balance.toLocaleString('es-AR')}</div>
                        </div>
                      </div>
                      {canManageSubcategoryBudget(areaRow.area) && <button
                        onClick={() => openAreaExpenseSubcategoryModal(areaRow.area)}
                        className="rounded-lg px-2 py-2 text-xs font-medium text-slate-200 hover:bg-white/10"
                        title="Crear subcategoría">+ Subcategoría</button>}
                      {canEditArea(areaRow.area) && <button
                        onClick={() => addAreaExpense(areaRow.area)}
                        className="flex items-center gap-1 rounded-lg bg-white px-3 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-100"
                        title="Registrar gasto"><Plus size={15} /> Gasto</button>}
                    </div>
                  </div>
                    )}
                  </Droppable>
                  {(!expenseGroupCollapsed(collapsedCategories[areaRow.area], areaExpenseSearchTerm, areaFilter !== 'all') || structureDragKind === 'area-subcategory') && structureDragKind !== 'area-category' && (
                  <>
                  {areaFilter === 'all' && <IncomingShares costs={areaRow.incoming} />}
                  {isCompactAreas && (
                  <Droppable
                    droppableId={`area-subcategories|${encodeURIComponent(areaRow.area)}`}
                    type="area-subcategory"
                    isDropDisabled={!canOrganizeArea(areaRow.area) || isSavingAreaStructure || areaFiltering}
                  >
                  {(subcategoryListProvided, subcategoryListSnapshot) => (
                  <div
                    ref={subcategoryListProvided.innerRef}
                    {...subcategoryListProvided.droppableProps}
                    className={cn('divide-y divide-slate-100', subcategoryListSnapshot.isDraggingOver && 'bg-slate-100')}
                  >
                    {areaRow.subcategoryGroups.map((subcategoryGroup, subcategoryIndex) => {
                      const subcategoryKey = `${areaRow.area}__${subcategoryGroup.subcategory}`;
                      const isSubcategoryCollapsed = expenseGroupCollapsed(collapsedAreaSubcategories[subcategoryKey], areaExpenseSearchTerm, areaFilter !== 'all');
                      const hasNamedSubcategory = Boolean(subcategoryGroup.subcategory);
                      const hasSubcategoryBudget = subcategoryGroup.hasBudget;
                      const subcategoryLabel = subcategoryGroup.subcategory || 'General';
                      const canEditThisSubcategory = canEditAreaSubcategory(areaRow.area, subcategoryGroup.subcategory);

                      return (
                        <StructureDraggable
                          key={`mobile-${subcategoryKey}`}
                          draggableId={`area-subcategory|${encodeURIComponent(areaRow.area)}|${hasNamedSubcategory ? `named|${encodeURIComponent(subcategoryGroup.subcategory)}` : 'general'}`}
                          index={subcategoryIndex}
                          isDragDisabled={!canOrganizeSubcategory(areaRow.area, subcategoryGroup.subcategory) || isSavingAreaStructure || areaFiltering}
                        >
                        {(subcategoryProvided: any, subcategorySnapshot: any) => (
                        <div
                          ref={subcategoryProvided.innerRef}
                          {...subcategoryProvided.draggableProps}
                          data-structure-drag-id={`area-subcategory|${encodeURIComponent(areaRow.area)}|${hasNamedSubcategory ? `named|${encodeURIComponent(subcategoryGroup.subcategory)}` : 'general'}`}
                          className={cn('bg-slate-50', subcategorySnapshot.isDragging && 'shadow-lg')}
                        >
                          <ExpenseGroupDropTarget collapsed={isSubcategoryCollapsed} disabled={!canEditThisSubcategory || isSavingAreaStructure}
                            droppableId={areaExpenseGroupDroppableId(areaRow.area, subcategoryGroup.subcategory, true)}>
                          <div className={cn(
                            "flex items-center gap-1 border-y px-3 py-2",
                            "border-slate-300 bg-slate-200 text-slate-900 transition-colors duration-200"
                          )}>
                            {canOrganizeSubcategory(areaRow.area, subcategoryGroup.subcategory) && (
                              <div
                                {...subcategoryProvided.dragHandleProps}
                                className={cn('cursor-grab rounded p-1 text-slate-600 hover:bg-slate-300', areaFiltering && 'cursor-not-allowed opacity-40')}
                                title={areaFiltering ? 'Quitá los filtros para ordenar subcategorías' : `Mover subcategoría ${subcategoryLabel}`}
                                aria-label={`Mover subcategoría ${subcategoryLabel}`}
                              >
                                <GripVertical className="h-4 w-4" />
                              </div>
                            )}
                            <button
                              type="button"
                              onClick={() => setCollapsedAreaSubcategories((current) => ({
                                ...current,
                                [subcategoryKey]: !current[subcategoryKey],
                              }))}
                              disabled={areaFiltering} aria-expanded={!isSubcategoryCollapsed}
                              title={areaFiltering ? 'Resultados desplegados al filtrar' : isSubcategoryCollapsed ? 'Expandir subcategoría' : 'Colapsar subcategoría'}
                              className="flex min-w-0 flex-1 flex-col gap-1.5 text-left"
                            >
                              <span className="min-w-0 pr-1">
                                <span className={cn(
                                  "block truncate text-[9px] font-black uppercase tracking-widest",
                                   "text-slate-800"
                                )}>
                                  {subcategoryLabel}
                                </span>
                              </span>
                              {hasSubcategoryBudget && (
                              <span className="grid w-full grid-cols-3 gap-1">
                                 <span className="rounded bg-white/70 px-1.5 py-1">
                                   <span className="block text-[7px] font-black uppercase tracking-widest text-slate-500">Presu</span>
                                   <span className="block truncate font-mono text-[9px] font-black text-slate-800">${subcategoryGroup.budget.toLocaleString('es-AR')}</span>
                                </span>
                                 <span className="rounded bg-white/70 px-1.5 py-1">
                                   <span className="block text-[7px] font-black uppercase tracking-widest text-slate-500">Real</span>
                                   <span className="block truncate font-mono text-[9px] font-black text-emerald-700">${subcategoryGroup.subtotal.toLocaleString('es-AR')}</span>
                                </span>
                                 <span className="rounded bg-white/70 px-1.5 py-1">
                                   <span className="block text-[7px] font-black uppercase tracking-widest text-slate-500">Saldo</span>
                                  <span className={cn(
                                    "block truncate font-mono text-[9px] font-black",
                                    subcategoryGroup.balance < 0
                                       ? "text-red-600"
                                       : "text-slate-800"
                                  )}>${subcategoryGroup.balance.toLocaleString('es-AR')}</span>
                                </span>
                              </span>
                              )}
                            </button>
                            {!hasSubcategoryBudget && (
                              <div
                                className={cn(
                                  "shrink-0 font-mono text-[10px] font-black",
                                   "text-emerald-700"
                                )}
                                title="Total gastado"
                              >
                                ${subcategoryGroup.subtotal.toLocaleString('es-AR')}
                              </div>
                            )}
                            {canOrganizeSubcategory(areaRow.area, subcategoryGroup.subcategory) && (
                              <button
                                type="button"
                                onClick={() => openAreaExpenseSubcategoryModal(areaRow.area, subcategoryGroup.subcategory, !hasNamedSubcategory)}
                                className={cn(
                                   "rounded border border-slate-300 bg-white p-1 text-slate-600 transition-colors hover:border-indigo-400 hover:text-indigo-700"
                                )}
                                 title="Editar subcategoria"
                                 aria-label="Editar subcategoria"
                              >
                                 <Pencil className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {canEditThisSubcategory && (
                              <button
                                type="button"
                                onClick={() => addAreaExpense(areaRow.area, subcategoryGroup.subcategory)}
                                className="rounded border border-red-200 bg-red-50 p-1 text-red-600 hover:bg-red-100"
                                title="Agregar gasto"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>

                          </ExpenseGroupDropTarget>
                          {!isSubcategoryCollapsed && structureDragKind !== 'area-subcategory' && (
                            <div className="space-y-2 bg-slate-100/80 p-2">
                              {subcategoryGroup.expenses.map((item) => (
                                <div key={`mobile-${item.id}`} className={cn("expense-card rounded-xl border border-slate-200 bg-white p-3", expenseNeedsProviderRegistration(item, providers, registrationEvidence) && "!border-amber-200 !bg-amber-50/60")}>
                                  <div className="flex items-start justify-between gap-1.5">
                                    <div className="min-w-0 flex-1">
                                      <BudgetRowCell
                                        item={item}
                                        providers={providers} registrationEvidence={registrationEvidence}
                                        onUpdate={updateAreaExpense}
                                        onDelete={deleteAreaExpense}
                                        type="provider" collectionName="areaExpenses"
                                        canCopyProviderInfo
                                        browseExpenseProviders={browseExpenseProviders}
                                        onSelectScopedProvider={!isProjectAdmin && (isProductionLead || browseExpenseProviders) ? selectScopedExpenseProvider : undefined}
                                        onCreateProviderInvite={(row) => createProviderInviteForItem(row, 'areaExpenses')}
                                        onDetachProviderInvite={isProjectAdmin ? row => detachProviderInviteForItem(row, 'areaExpenses') : undefined}
                                        creatingProviderInvite={!!generatingProviderInviteLinks[`areaExpenses-${item.id}`]}
                                        disabled={!canEditAreaExpense(item)}
                                        readOnlyReason={isProjectAdmin ? undefined : areaExpenseDetailsBlock(item, false, true)}
                                      />
                                      <div className="mt-0.5">
                                        <BudgetRowCell
                                          item={item}
                                          onUpdate={saveAreaExpenseDetails}
                                          type="description"
                                          readOnlyReason={areaExpenseDetailsBlock(item)}
                                        />
                                      </div>
                                    </div>
                                    <MobileExpenseAmount item={item} paidAmount={getPaymentTotal(item)}
                                      canEdit={!areaExpenseDetailsBlock(item, true)}
                                      readOnlyReason={areaExpenseDetailsBlock(item, true)} onUpdate={saveAreaExpenseDetails} />
                                  </div>

                                  <InvoiceNotice item={item} />
                                  <div className="expense-actions">
                                    <div className="expense-date">
                                      {renderPaymentScheduleCell(item, 'areaExpenses', !canEditPaymentDateForItem(item, 'areaExpenses'))}
                                    </div>
                                    {renderMobileExpenseDocuments(item, 'areaExpenses')}
                                    <ExpensePayment item={item} disabled={!canViewPaymentForItem(item, 'areaExpenses')} onClick={() => openPaymentModal(item, 'areaExpenses')} />
                                    {canDeleteAreaExpense(item) && (
                                      <button
                                        type="button"
                                        onClick={() => deleteAreaExpense(item.id)}
                                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-red-100 bg-red-50 text-red-600"
                                        aria-label="Eliminar gasto" title="Eliminar gasto"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    )}
                                  </div>
                                  {!item.shootShare && renderInvoiceMove(item)}
                              {renderDistribution(item, 'areaExpenses')}
                                </div>
                              ))}
                              {canEditThisSubcategory && (
                                <button
                                  type="button"
                                  onClick={() => addAreaExpense(areaRow.area, subcategoryGroup.subcategory)}
                                  className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                                  title="Agregar nuevo gasto"
                                >
                                  <Plus className="h-3 w-3" />
                                  Nuevo gasto
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                        )}
                        </StructureDraggable>
                      );
                    })}
                    {subcategoryListProvided.placeholder}
                  </div>
                  )}
                  </Droppable>
                  )}

                  {!isCompactAreas && (
                  <div className="expense-table overflow-x-auto">
                    <div className="expense-heading grid min-w-[1016px] expense-grid items-center gap-2 whitespace-nowrap border-b border-slate-200 bg-slate-50 px-6 py-1.5 leading-3">
                      <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Proveedor</div>
                      <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Descripción</div>
                      <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 text-center">Factura</div>
                      <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 text-center">P. Unitario</div>
                      <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 text-center">Cant.</div>
                      <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 text-right">Total</div>
                      <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 text-center">Fecha de pago</div>
                      <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 text-center">Plazo</div>
                      <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 text-center">Otros</div>
                      <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 text-center">Pagos</div>
                    </div>

                    <Droppable
                      droppableId={`area-subcategories|${encodeURIComponent(areaRow.area)}`}
                      type="area-subcategory"
                      isDropDisabled={!canOrganizeArea(areaRow.area) || isSavingAreaStructure || areaFiltering}
                    >
                    {(subcategoryListProvided, subcategoryListSnapshot) => (
                    <div
                      ref={subcategoryListProvided.innerRef}
                      {...subcategoryListProvided.droppableProps}
                      className={cn('divide-y divide-slate-100', subcategoryListSnapshot.isDraggingOver && 'bg-slate-100')}
                    >
                      {areaRow.subcategoryGroups.map((subcategoryGroup, subcategoryIndex) => {
                        const subcategoryKey = `${areaRow.area}__${subcategoryGroup.subcategory}`;
                        const isSubcategoryCollapsed = expenseGroupCollapsed(collapsedAreaSubcategories[subcategoryKey], areaExpenseSearchTerm, areaFilter !== 'all');
                        const hasNamedSubcategory = Boolean(subcategoryGroup.subcategory);
                        const hasSubcategoryBudget = subcategoryGroup.hasBudget;
                        const subcategoryLabel = subcategoryGroup.subcategory || 'General';
                        const canEditThisSubcategory = canEditAreaSubcategory(areaRow.area, subcategoryGroup.subcategory);

                        return (
                          <StructureDraggable
                            key={subcategoryKey}
                            draggableId={`area-subcategory|${encodeURIComponent(areaRow.area)}|${hasNamedSubcategory ? `named|${encodeURIComponent(subcategoryGroup.subcategory)}` : 'general'}`}
                            index={subcategoryIndex}
                            isDragDisabled={!canOrganizeSubcategory(areaRow.area, subcategoryGroup.subcategory) || isSavingAreaStructure || areaFiltering}
                          >
                          {(subcategoryProvided: any, subcategorySnapshot: any) => (
                          <div
                            ref={subcategoryProvided.innerRef}
                            {...subcategoryProvided.draggableProps}
                            data-structure-drag-id={`area-subcategory|${encodeURIComponent(areaRow.area)}|${hasNamedSubcategory ? `named|${encodeURIComponent(subcategoryGroup.subcategory)}` : 'general'}`}
                            className={cn('bg-slate-50', subcategorySnapshot.isDragging && 'shadow-lg')}
                          >
                            <ExpenseGroupDropTarget collapsed={isSubcategoryCollapsed} disabled={!canEditThisSubcategory || isSavingAreaStructure}
                              droppableId={areaExpenseGroupDroppableId(areaRow.area, subcategoryGroup.subcategory, true)}>
                            <div className={cn(
                              "flex items-center justify-between gap-3 border-b px-6 py-2.5",
                              "border-slate-300 bg-slate-200 text-slate-900 transition-colors duration-200"
                            )}>
                              <div className="flex items-center gap-2 min-w-0 flex-1">
                                {canOrganizeSubcategory(areaRow.area, subcategoryGroup.subcategory) && (
                                  <div
                                    {...subcategoryProvided.dragHandleProps}
                                    className={cn('cursor-grab rounded p-1 text-slate-600 hover:bg-slate-300', areaFiltering && 'cursor-not-allowed opacity-40')}
                                    title={areaFiltering ? 'Quitá los filtros para ordenar subcategorías' : `Mover subcategoría ${subcategoryLabel}`}
                                    aria-label={`Mover subcategoría ${subcategoryLabel}`}
                                  >
                                    <GripVertical className="h-4 w-4" />
                                  </div>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setCollapsedAreaSubcategories((current) => ({
                                    ...current,
                                    [subcategoryKey]: !current[subcategoryKey],
                                  }))}
                                  className={cn(
                                    "p-1 transition-colors",
                                     "text-slate-500 hover:text-slate-900"
                                  )}
                                  disabled={areaFiltering} aria-expanded={!isSubcategoryCollapsed}
                                  title={areaFiltering ? 'Resultados desplegados al filtrar' : isSubcategoryCollapsed ? 'Expandir subcategoria' : 'Colapsar subcategoria'}
                                >
                                  {isSubcategoryCollapsed || structureDragKind === 'area-subcategory' ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                                </button>
                                <div className="min-w-0">
                                  <div className={cn(
                                    "truncate text-[10px] font-black uppercase tracking-widest",
                                     "text-slate-800"
                                  )}>
                                    {subcategoryLabel}
                                  </div>
                                  <div className={cn(
                                    "mt-1 h-1.5 w-40 overflow-hidden rounded-full",
                                     "bg-white/70"
                                  )}>
                                    <div
                                      className={cn("h-full rounded-full", subcategoryGroup.balance < 0 ? "bg-red-500" : subcategoryGroup.usedPercent >= 85 ? "bg-yellow-400" : "bg-emerald-500")}
                                      style={{ width: `${Math.max(0, Math.min(100, subcategoryGroup.usedPercent))}%` }}
                                    />
                                  </div>
                                </div>
                                 <span className="text-[9px] font-bold text-slate-500">
                                  {subcategoryGroup.expenses.length} gastos
                                </span>
                              </div>
                              {hasSubcategoryBudget ? (
                                <div className="grid grid-cols-3 gap-3 text-right">
                                  <div>
                                     <div className="text-[8px] font-black uppercase tracking-widest text-slate-500">Presu</div>
                                     <div className="text-[10px] font-black font-mono text-slate-800">${subcategoryGroup.budget.toLocaleString('es-AR')}</div>
                                  </div>
                                  <div>
                                     <div className="text-[8px] font-black uppercase tracking-widest text-slate-500">Real</div>
                                     <div className="text-[10px] font-black font-mono text-emerald-700">${subcategoryGroup.subtotal.toLocaleString('es-AR')}</div>
                                  </div>
                                  <div>
                                    <div className="text-[8px] font-black uppercase tracking-widest text-slate-500">Saldo</div>
                                    <div className={cn(
                                      "text-[10px] font-black font-mono",
                                      subcategoryGroup.balance < 0
                                         ? "text-red-600"
                                         : "text-slate-800"
                                    )}>${subcategoryGroup.balance.toLocaleString('es-AR')}</div>
                                  </div>
                                </div>
                              ) : (
                                <div
                                  className={cn(
                                    "shrink-0 text-right font-mono text-[11px] font-black",
                                     "text-emerald-700"
                                  )}
                                  title="Total gastado"
                                >
                                  ${subcategoryGroup.subtotal.toLocaleString('es-AR')}
                                </div>
                              )}
                              {canOrganizeSubcategory(areaRow.area, subcategoryGroup.subcategory) && (
                                <button
                                  type="button"
                                  onClick={() => openAreaExpenseSubcategoryModal(areaRow.area, subcategoryGroup.subcategory, !hasNamedSubcategory)}
                                  className={cn(
                                     "rounded border border-slate-300 bg-white p-1 text-slate-600 transition-colors hover:border-indigo-400 hover:text-indigo-700"
                                  )}
                                   title="Editar subcategoria"
                                   aria-label="Editar subcategoria"
                                >
                                   <Pencil className="h-3.5 w-3.5" />
                                </button>
                              )}
                              {canEditThisSubcategory && (
                                <button
                                  type="button"
                                  onClick={() => addAreaExpense(areaRow.area, subcategoryGroup.subcategory)}
                                  className="rounded border border-red-100 bg-red-50 p-1 text-red-600 hover:bg-red-100 hover:text-red-700"
                                  title="Agregar gasto en esta subcategoria"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                            </ExpenseGroupDropTarget>
                            {!isSubcategoryCollapsed && structureDragKind !== 'area-subcategory' && (
                              <Droppable
                                droppableId={areaExpenseGroupDroppableId(areaRow.area, subcategoryGroup.subcategory)}
                                type="area-expense"
                                isDropDisabled={!canEditThisSubcategory}
                              >
                                {(groupProvided, groupSnapshot) => (
                              <div
                                ref={groupProvided.innerRef}
                                {...groupProvided.droppableProps}
                                className={cn(
                                  "divide-y divide-slate-200 bg-slate-50 transition-colors",
                                  groupSnapshot.isDraggingOver && "bg-emerald-50/60"
                                )}
                              >
                      {subcategoryGroup.expenses.map((item, itemIndex) => {
                          const DraggableComponent = Draggable as any;
                          return (
                          <DraggableComponent key={item.id} draggableId={item.id} index={itemIndex} isDragDisabled={areaFiltering || !!item.shootShare || !canEditAreaExpense(item) || isSavingAreaStructure}>
                            {(rowProvided: any, rowSnapshot: any) => (
                          <div
                            ref={rowProvided.innerRef}
                            {...rowProvided.draggableProps}
                            onDragEnter={(event) => {
                              if (!isFileDrag(event)) return;
                              event.preventDefault();
                              if (canUploadAreaFiles(item.area, item.subcategory)) setDragOverExpenseId(item.id);
                            }}
                            onDragOver={(event) => {
                              if (!isFileDrag(event)) return;
                              event.preventDefault();
                              event.dataTransfer.dropEffect = canUploadAreaFiles(item.area, item.subcategory) ? 'copy' : 'none';
                              if (canUploadAreaFiles(item.area, item.subcategory)) setDragOverExpenseId(item.id);
                            }}
                            onDragLeave={(event) => {
                              if (!event.currentTarget.contains(event.relatedTarget as Node)) {
                                setDragOverExpenseId(null);
                              }
                            }}
                            onDrop={(event) => {
                              if (isFileDrag(event) && canUploadAreaFiles(item.area, item.subcategory)) handleInvoiceDrop(event, item);
                            }}
                            className={cn(
                              "relative grid min-w-[1016px] expense-grid px-6 py-2 items-center gap-2 transition-colors group",
                              dragOverExpenseId === item.id
                                ? "bg-emerald-50 ring-2 ring-inset ring-emerald-400"
                                : expenseNeedsProviderRegistration(item, providers, registrationEvidence) ? "bg-amber-50 hover:bg-amber-100/70" : "bg-white hover:bg-slate-50",
                              rowSnapshot.isDragging && DRAGGING_EXPENSE_ROW_CLASS
                            )}
                          >
                            <div>
                              <div className="flex items-start gap-2">
                                <ExpenseDragHandle
                                  dragHandleProps={rowProvided.dragHandleProps}
                                  disabled={areaFiltering || !!item.shootShare || !canEditAreaExpense(item) || isSavingAreaStructure}
                                  className="pt-1"
                                />
                                <BudgetRowCell
                                  item={item}
                                  providers={providers} registrationEvidence={registrationEvidence}
                                  onUpdate={updateAreaExpense}
                                  onDelete={deleteAreaExpense}
                                  type="provider" collectionName="areaExpenses"
                                  canCopyProviderInfo
                                  browseExpenseProviders={browseExpenseProviders}
                                  onSelectScopedProvider={!isProjectAdmin && (isProductionLead || browseExpenseProviders) ? selectScopedExpenseProvider : undefined}
                                  onCreateProviderInvite={(row) => createProviderInviteForItem(row, 'areaExpenses')}
                                  onDetachProviderInvite={isProjectAdmin ? row => detachProviderInviteForItem(row, 'areaExpenses') : undefined}
                                  creatingProviderInvite={!!generatingProviderInviteLinks[`areaExpenses-${item.id}`]}
                                  disabled={!canEditAreaExpense(item)}
                                  readOnlyReason={isProjectAdmin ? undefined : areaExpenseDetailsBlock(item, false, true)}
                                />
                              </div>
                              {!item.shootShare && renderInvoiceMove(item)}
                              {renderDistribution(item, 'areaExpenses')}
                            </div>
                            <div>
                              <BudgetRowCell 
                                item={item} 
                                onUpdate={saveAreaExpenseDetails}
                                type="description"
                                readOnlyReason={areaExpenseDetailsBlock(item)}
                              />
                            </div>
                            <div>{renderExpenseInvoiceCell(item, 'areaExpenses')}<InvoiceNotice item={item} /></div>
                            <div>
                              <BudgetRowCell 
                                item={item} 
                                onUpdate={saveAreaExpenseDetails}
                                type="price"
                                readOnlyReason={areaExpenseDetailsBlock(item, true)}
                              />
                            </div>
                            <div>
                              <BudgetRowCell 
                                item={item} 
                                onUpdate={saveAreaExpenseDetails}
                                type="quantity"
                                readOnlyReason={areaExpenseDetailsBlock(item, true)}
                              />
                            </div>
                            <div className="text-right font-bold text-slate-900 text-xs">
                              ${item.total?.toLocaleString('es-AR')}
                            </div>
                            <div>
                              {renderPaymentScheduleCell(item, 'areaExpenses', !canEditPaymentDateForItem(item, 'areaExpenses'))}
                            </div>
                            <div>
                              {renderPaymentLeadTimeCell(item)}
                            </div>
                            <div>{renderExpenseReceiptsCell(item, 'areaExpenses')}</div>
                            <div className="flex items-center justify-center gap-2">
                               <BudgetRowCell 
                                 item={item} 
                                 onUpdate={updateAreaExpense} 
                                 type="paid"
                                 onManagePayment={(item) => openPaymentModal(item, 'areaExpenses')}
                                 disabledPayment={!canViewPaymentForItem(item, 'areaExpenses')}
                               />
                               {canDeleteAreaExpense(item) && (
                                 <button 
                                   type="button"
                                   onClick={() => deleteAreaExpense(item.id)}
                                   className="p-1.5 rounded border border-red-100 bg-red-50 text-red-600 hover:bg-red-600 hover:text-white transition-all"
                                   aria-label="Eliminar gasto" title="Eliminar gasto"
                                 >
                                   <Trash2 className="w-3.5 h-3.5" />
                                 </button>
                               )}
                            </div>
                            {dragOverExpenseId === item.id && <InvoiceDropOverlay />}
                          </div>
                            )}
                          </DraggableComponent>
                          );
                        })}
                        {groupProvided.placeholder}
                        {canEditThisSubcategory && (
                          <button
                            type="button"
                            onClick={() => addAreaExpense(areaRow.area, subcategoryGroup.subcategory)}
                            className="flex min-h-10 w-full items-center justify-center border-t border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-950"
                            title="Agregar nuevo gasto"
                          >
                            <span className="flex items-center justify-center gap-1.5 text-xs font-semibold">
                              <Plus className="h-3 w-3" />
                              Nuevo gasto
                            </span>
                          </button>
                        )}
                              </div>
                                )}
                              </Droppable>
                            )}
                          </div>
                          )}
                          </StructureDraggable>
                        );
                      })}
                      {subcategoryListProvided.placeholder}
                      {areaRow.expenses.length === 0 && !areaRow.incoming.length && (
                        <div className="p-12 text-center text-slate-300 font-bold uppercase tracking-widest text-[10px] italic">
                          Sin gastos registrados en esta área
                        </div>
                      )}
                    </div>
                    )}
                    </Droppable>
                  </div>
                  )}
                  </>
                  )}
                 </div>
                )}
                </StructureDraggable>
                ))}
                {categoryListProvided.placeholder}
                </div>
                )}
                </Droppable>
                </DragDropContext>
                </div>
              </div>
            )}
            {visibleCategories.length > 0 && selectedAreaDashboardRows.length === 0 && (
              <div className="bg-white border border-dashed border-slate-200 rounded-xl p-6 text-center text-[10px] font-bold uppercase tracking-widest text-slate-300">
                {areaFilter !== 'all' ? 'No hay gastos con este filtro. Elegí Todos para ver el resto.' : areaExpenseSearchTerm ? 'No hay gastos, categorías o subcategorías que coincidan con la búsqueda.' : 'Seleccioná una o más áreas para ver gastos y presupuesto'}
              </div>
            )}
          </div>
        )}

        {activeTab === 'cajas' && (
          <div className="space-y-3 pb-12">
            <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
              <h2 className="text-base font-bold text-slate-900">Cajas</h2>
              {(canDeliverGeneralCash || hasAssignedCashBox) && <button type="button"
                onClick={() => {
                  setCashRecipients(undefined);
                  setCashMovementDialog(cashMovementOptions({ hasAssignedCashBox, canDeliver: canDeliverGeneralCash, canTransfer: hasAssignedCashBox, canReturn: hasAssignedCashBox })[0]?.kind || null);
                }}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-700">
                <Plus className="h-4 w-4" />Registrar movimiento
              </button>}
            </header>

            {activeCashBox !== 'all' && ((pendingCashDeliveries.length > 0 && activeCashBox !== currentUserEmail) || (canViewGeneralCash && isProjectAdmin && pendingCashReturns.length > 0 && activeCashBox !== 'general')) && <div className="flex flex-wrap gap-2">
              {pendingCashDeliveries.length > 0 && activeCashBox !== currentUserEmail && <button type="button" onClick={() => setSelectedCashBox(currentUserEmail)}
                className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">Recibir caja ({pendingCashDeliveries.length})</button>}
              {canViewGeneralCash && isProjectAdmin && pendingCashReturns.length > 0 && activeCashBox !== 'general' && <button type="button" onClick={() => setSelectedCashBox('general')}
                className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">Recibir devoluciones ({pendingCashReturns.length})</button>}
            </div>}

            <section aria-label="Detalle de caja" className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              <CashBoxPicker rows={visibleCashRows} value={activeCashBox} onChange={setSelectedCashBox}
                showGeneral={canViewGeneralCash} generalOut={generalCashSummary.totalOut} />
              <CashLedger account={activeCashBox}
                movements={canViewGeneralCash && activeCashBox === 'all' ? cashMovements : activeCashBox === 'general' ? generalCashMovements : visibleCashRows.find(row => row.email === activeCashBox)?.movements || []}
                people={visibleCashRows.map(row => ({ email: row.email, displayName: row.responsible.displayName }))}
                budgetItems={budgetItems} areaExpenses={areaExpenses}
                renderActions={movement => {
                  const target = resolveCashMovementTarget(movement, budgetItems, areaExpenses);
                  const ownReturn = movement.type === 'devolucion' && normalizeEmail(movement.fromUserEmail) === currentUserEmail;
                  const actionClass = 'rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50';
                  return <>
                    <CashReceiptButton movement={movement} currentUserEmail={currentUserEmail}
                      canReceiveGeneralReturn={isProjectAdmin && canViewGeneralCash} busy={Boolean(confirmingCashDeliveryId || confirmingCashReturnId)}
                      onConfirmDelivery={confirmCashDelivery} onConfirmReturn={confirmCashReturn} />
                    {ownReturn && movement.status === 'pending' && <button type="button" disabled={Boolean(cancellingCashReturnId)}
                      onClick={() => cancelCashReturn(movement)} className={actionClass}>
                      {cancellingCashReturnId === movement.id ? 'Cancelando…' : 'Cancelar devolución'}
                    </button>}
                    {target.status === 'found' && <button type="button" onClick={() => openCashMovementExpense(movement)} className={actionClass}>Ver gasto</button>}
                    {target.status === 'missing' && <span className="text-xs text-rose-600">Gasto eliminado</span>}
                    {movement.type === 'entrega' && (canDeliverGeneralCash || (!isProjectAdmin && normalizeEmail(movement.createdByEmail) === currentUserEmail)) && movement.status !== 'confirmed' &&
                      <button type="button" onClick={() => editCashDelivery(movement)} className={actionClass}>Editar</button>}
                    {movement.type === 'entrega' && canDeliverGeneralCash && <button type="button" disabled={Boolean(deletingCashDeliveryId)} onClick={() => deleteCashDelivery(movement)}
                      className="rounded-md border border-rose-100 px-2.5 py-1.5 text-xs text-rose-600 hover:bg-rose-50 disabled:opacity-50">{deletingCashDeliveryId === movement.id ? 'Comprobando…' : 'Borrar'}</button>}
                  </>;
                }} />
            </section>

            {cashMovementDialog && <CashMovementDialog kind={cashMovementDialog} onKindChange={setCashMovementDialog}
              onClose={() => setCashMovementDialog(null)} canDeliver={canDeliverGeneralCash} canTransfer={hasAssignedCashBox}
              canReturn={hasAssignedCashBox} hasAssignedCashBox={hasAssignedCashBox}
              recipients={cashMovementDialog === 'entrega' ? cashResponsibles : transferRecipients}
              recipientEmail={cashMovementDialog === 'entrega' ? cashRecipientEmail : selectedTransferRecipient}
              recipientsLoading={cashTransferOpen && !cashRecipientState?.entries && !cashRecipientState?.error}
              recipientsError={cashTransferOpen ? cashRecipientState?.error : undefined}
              onRecipientChange={cashMovementDialog === 'entrega' ? setCashRecipientEmail : setCashTransferTargetEmail}
              availableBalance={availableReturnBalance} currentBalance={currentCashBalance} ownName={currentUserName || currentUserEmail}
              defaultDate={toProjectDateInputValue(new Date())}
              busy={isCreatingCashDelivery || isCreatingOwnCashMovement}
              onSubmit={cashMovementDialog === 'entrega' ? createCashDelivery : createOwnCashMovement} />}

          </div>
        )}

        {activeTab === 'proveedores' && (
          <div key={loadScope}><ProjectProvidersView groups={filteredProviderSaldosByArea} totalRows={providerSaldos.length}
            search={financeSearch} onSearchChange={setFinanceSearch} status={financeStatusFilter} onStatusChange={setFinanceStatusFilter}
            isProjectAdmin={isProjectAdmin} canManagePaymentForItem={canManagePaymentForItem} canViewPaymentForItem={canViewPaymentForItem} openPaymentModal={openPaymentModal}
            formatDate={formatDate} paymentTiming={date => getPaymentLeadTimeLabel(date, getShootingEndDate(project))} /></div>
        )}

        {activeTab === 'resultado' && isProjectAdmin && (
          <div className="space-y-4 pb-20">
            <header className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
              <div>
                <h2 className="text-base font-bold text-slate-900">Resultado</h2>
              </div>
              <div className={cn(
                "px-4 py-3 rounded-xl border text-right",
                estimatedMargin >= 0 ? "bg-emerald-50 border-emerald-100" : "bg-rose-50 border-rose-100"
              )}>
                <div className={cn("text-[10px] font-bold uppercase tracking-widest", estimatedMargin >= 0 ? "text-emerald-700" : "text-rose-700")}>
                  Margen estimado
                </div>
                <div className={cn("text-2xl font-black font-mono", estimatedMargin >= 0 ? "text-emerald-700" : "text-rose-700")}>
                  ${estimatedMargin.toLocaleString()}
                </div>
                <div className="text-[10px] font-bold text-slate-500">Venta menos costos e incidencias de gasto</div>
              </div>
            </header>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <div className="group relative bg-white p-4 rounded-xl border border-slate-200 shadow-[0_8px_22px_rgba(15,23,42,0.08)]">
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Valor de Venta</div>
                <div className="text-lg font-bold text-slate-900">${saleValue.toLocaleString()}</div>
                <div className="text-[9px] text-slate-400 mt-2">Presupuesto cargado en el proyecto</div>
                <div className="pointer-events-none absolute left-3 right-3 top-full z-40 mt-2 rounded-lg border border-slate-200 bg-white p-3 text-[10px] font-bold text-slate-600 opacity-0 shadow-xl transition-opacity group-hover:opacity-100">
                  <div className="mb-1 font-black uppercase tracking-widest text-slate-400">Suma</div>
                  Presupuesto total cargado en datos del proyecto.
                </div>
              </div>
              <div className="group relative bg-white p-4 rounded-xl border border-slate-200 shadow-[0_8px_22px_rgba(15,23,42,0.08)]">
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Produccion</div>
                <div className="text-lg font-bold text-slate-900">${productionTotal.toLocaleString()}</div>
                <div className="text-[9px] text-slate-400 mt-2">{productionCategoryTotals.length} categorias con costo</div>
                <div className="pointer-events-none absolute left-3 right-3 top-full z-40 mt-2 rounded-lg border border-slate-200 bg-white p-3 opacity-0 shadow-xl transition-opacity group-hover:opacity-100">
                  <div className="mb-2 text-[10px] font-black uppercase tracking-widest text-slate-400">Suma</div>
                  <div className="max-h-44 overflow-y-auto space-y-1">
                    {productionCategoryTotals.length > 0 ? productionCategoryTotals.map((item) => (
                      <div key={`tooltip-production-${item.area}`} className="flex justify-between gap-2 text-[10px] font-bold text-slate-600">
                        <span className="truncate">{item.area}</span>
                        <span className="font-mono text-slate-900">${item.total.toLocaleString()}</span>
                      </div>
                    )) : (
                      <div className="text-[10px] font-bold text-slate-400">Sin categorias con costo</div>
                    )}
                  </div>
                </div>
              </div>
              <div className="group relative bg-white p-4 rounded-xl border border-slate-200 shadow-[0_8px_22px_rgba(15,23,42,0.08)]">
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Ejecutiva</div>
                <div className="text-lg font-bold text-slate-900">${executiveTotal.toLocaleString()}</div>
                <div className="text-[9px] text-slate-400 mt-2">Separado de Produccion</div>
                <div className="pointer-events-none absolute left-3 right-3 top-full z-40 mt-2 rounded-lg border border-slate-200 bg-white p-3 opacity-0 shadow-xl transition-opacity group-hover:opacity-100">
                  <div className="mb-2 text-[10px] font-black uppercase tracking-widest text-slate-400">Suma</div>
                  <div className="space-y-1">
                    {executiveCategoryRows.length > 0 ? executiveCategoryRows.map((item) => (
                      <div key={`tooltip-executive-${item.area}`} className="flex justify-between gap-2 text-[10px] font-bold text-slate-600">
                        <span className="truncate">{item.area}</span>
                        <span className="font-mono text-slate-900">${item.total.toLocaleString()}</span>
                      </div>
                    )) : (
                      <div className="text-[10px] font-bold text-slate-400">Sin categorias ejecutivas con costo</div>
                    )}
                  </div>
                </div>
              </div>
              <div className="group relative bg-white p-4 rounded-xl border border-slate-200 shadow-[0_8px_22px_rgba(15,23,42,0.08)]">
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Post Produccion</div>
                <div className="text-lg font-bold text-slate-900">${postProductionTotal.toLocaleString()}</div>
                <div className="text-[9px] text-slate-400 mt-2">Separado de Produccion</div>
                <div className="pointer-events-none absolute left-3 right-3 top-full z-40 mt-2 rounded-lg border border-slate-200 bg-white p-3 opacity-0 shadow-xl transition-opacity group-hover:opacity-100">
                  <div className="mb-2 text-[10px] font-black uppercase tracking-widest text-slate-400">Suma</div>
                  <div className="space-y-1">
                    {postProductionCategoryRows.length > 0 ? postProductionCategoryRows.map((item) => (
                      <div key={`tooltip-post-${item.area}`} className="flex justify-between gap-2 text-[10px] font-bold text-slate-600">
                        <span className="truncate">{item.area}</span>
                        <span className="font-mono text-slate-900">${item.total.toLocaleString()}</span>
                      </div>
                    )) : (
                      <div className="text-[10px] font-bold text-slate-400">Sin categorias de post con costo</div>
                    )}
                  </div>
                </div>
              </div>
              <div className="group relative bg-white p-4 rounded-xl border border-slate-200 shadow-[0_8px_22px_rgba(15,23,42,0.08)]">
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Incidencias</div>
                <div className="text-lg font-bold text-slate-900">${incidenceTotal.toLocaleString()}</div>
                <div className="text-[9px] text-slate-400 mt-2">Sobre valor de venta</div>
                <div className="pointer-events-none absolute left-3 right-3 top-full z-40 mt-2 rounded-lg border border-slate-200 bg-white p-3 opacity-0 shadow-xl transition-opacity group-hover:opacity-100">
                  <div className="mb-2 text-[10px] font-black uppercase tracking-widest text-slate-400">Suma</div>
                  <div className="space-y-1">
                    {expenseIncidenceRows.some((item) => item.amount > 0) ? expenseIncidenceRows.filter((item) => item.amount > 0).map((item) => (
                      <div key={`tooltip-incidence-${item.id}`} className="flex justify-between gap-2 text-[10px] font-bold text-slate-600">
                        <span className="truncate">{item.label} ({item.percent}%)</span>
                        <span className="font-mono text-slate-900">${item.amount.toLocaleString()}</span>
                      </div>
                    )) : (
                      <div className="text-[10px] font-bold text-slate-400">Sin incidencias cargadas</div>
                    )}
                  </div>
                </div>
              </div>
              <div className="group relative bg-slate-900 p-5 rounded-xl border border-slate-900 shadow-sm text-white">
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Costo Total</div>
                <div className="text-xl font-bold font-mono">${totalCost.toLocaleString()}</div>
                <div className="text-[9px] text-slate-400 mt-2">Directos + incidencias</div>
                <div className="pointer-events-none absolute left-3 right-3 top-full z-40 mt-2 rounded-lg border border-slate-700 bg-slate-950 p-3 opacity-0 shadow-xl transition-opacity group-hover:opacity-100">
                  <div className="mb-2 text-[10px] font-black uppercase tracking-widest text-slate-500">Suma</div>
                  <div className="space-y-1">
                    {[
                      { label: 'Produccion', value: productionTotal },
                      { label: 'Ejecutiva', value: executiveTotal },
                      { label: 'Post Produccion', value: postProductionTotal },
                      { label: 'Incidencias', value: incidenceTotal },
                    ].map((item) => (
                      <div key={`tooltip-total-${item.label}`} className="flex justify-between gap-2 text-[10px] font-bold text-slate-300">
                        <span>{item.label}</span>
                        <span className="font-mono text-white">${item.value.toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-100 bg-slate-50/50">
                  <h3 className="text-[10px] font-black uppercase tracking-widest text-slate-500">Costo directo por categoria</h3>
                </div>
                <div className="divide-y divide-slate-100">
                  {resultCategoryTotals.map((category) => {
                    const percent = directCostTotal > 0 ? (category.total / directCostTotal) * 100 : 0;
                    return (
                      <div key={category.area} className="p-4">
                        <div className="flex items-center justify-between gap-3 mb-2">
                          <div className="text-xs font-black uppercase tracking-wider text-slate-900">{category.area}</div>
                          <div className="text-sm font-bold font-mono text-slate-900">${category.total.toLocaleString()}</div>
                        </div>
                        <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div className="h-full bg-slate-900 rounded-full" style={{ width: `${Math.min(100, percent)}%` }} />
                        </div>
                        <div className="text-[9px] font-bold text-slate-400 mt-2">{percent.toFixed(1)}% del costo directo</div>
                      </div>
                    );
                  })}
                  {resultCategoryTotals.length === 0 && (
                    <div className="p-6 text-center text-[10px] font-bold uppercase tracking-widest text-slate-300">
                      Sin categorias con costo
                    </div>
                  )}
                </div>
              </section>

              <section className="lg:col-span-7">
                <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-100 bg-slate-50/50">
                    <h3 className="text-[10px] font-black uppercase tracking-widest text-slate-500">Incidencias sobre valor de venta</h3>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {incidenceRows.map((incidence) => (
                      <div key={incidence.id} className="grid grid-cols-12 gap-3 px-5 py-4 items-center">
                        <div className="col-span-5 text-xs font-bold uppercase tracking-wider text-slate-700">{incidence.label}</div>
                        <div className="col-span-3">
                          <div className="relative">
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              defaultValue={incidence.percent}
                              onBlur={(event) => updateResultIncidence(incidence.id, Number(event.target.value))}
                              className="w-full px-3 py-2 pr-7 bg-slate-50 border border-slate-100 rounded text-xs font-bold focus:outline-none focus:border-black"
                            />
                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400">%</span>
                          </div>
                        </div>
                        <div className="col-span-4 text-right text-sm font-bold font-mono text-slate-900">
                          ${incidence.amount.toLocaleString()}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            </div>


            <section className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 divide-y lg:divide-y-0 lg:divide-x divide-slate-100">
                {[
                  { label: 'Valor de venta', value: saleValue, tone: 'text-slate-900' },
                  { label: 'Produccion', value: -productionTotal, tone: 'text-rose-600' },
                  { label: 'Ejecutiva', value: -executiveTotal, tone: 'text-rose-600' },
                  { label: 'Post Produccion', value: -postProductionTotal, tone: 'text-rose-600' },
                  { label: 'Incidencias', value: -incidenceTotal, tone: 'text-rose-600' },
                  { label: 'Margen', value: margin, tone: margin >= 0 ? 'text-emerald-600' : 'text-rose-600' },
                ].map((item) => (
                  <div key={item.label} className="p-5">
                    <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-2">{item.label}</div>
                    <div className={cn("text-xl font-black font-mono", item.tone)}>
                      {item.value < 0 ? '-' : ''}${Math.abs(item.value).toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {activeTab === 'saldos' && (
          <div className="space-y-2 pb-20 sm:space-y-4">
            <header className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
              <div>
              <h2 className="text-base font-bold text-slate-900">{isProjectAdmin ? 'Finanzas' : 'Finanzas · Mis áreas'}</h2>
              </div>
            </header>

            {thirdPartyBalances.length > 0 && (
              <section className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                <h3 className="text-sm font-black text-amber-900">Reintegros a personas que pagaron gastos</h3>
                <p className="mt-1 text-xs text-amber-800">El saldo muestra cuánto falta devolver a quienes adelantaron dinero para estos gastos.</p>
                <div className="mt-3 space-y-2">
                  {thirdPartyBalances.map((row) => (
                    <div key={row.key} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white p-3 text-xs">
                      <div><strong>{row.name}</strong><span className="ml-2 text-slate-500">{row.area} · {row.description}</span></div>
                      <div className="flex items-center gap-3"><span>Adelantó ${row.amount.toLocaleString('es-AR')} · Reintegrado ${row.reimbursed.toLocaleString('es-AR')}</span><strong className="text-rose-700">Pendiente ${row.debt.toLocaleString('es-AR')}</strong><button type="button" onClick={() => openPaymentModal(row.item, row.collectionName)} className="font-bold text-slate-900 underline">Ver pagos</button></div>
                    </div>
                  ))}
                </div>
              </section>
            )}


            <section className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
              <div className="flex flex-col gap-2 border-b border-slate-100 p-2.5 sm:gap-3 sm:p-4 xl:flex-row xl:items-end xl:justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center">
                    <Calendar className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-xs font-black text-slate-900 sm:text-sm">Flujo de Pagos</h3>
                    <p className="text-[8px] font-bold uppercase tracking-widest text-slate-400 sm:text-[10px]">
                      Proyección por fecha de pago · {formatPeriodLabel(paymentScheduleAnchor, 'month')}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-1.5 sm:flex sm:flex-row sm:gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const anchor = parseProjectDate(paymentScheduleAnchor) || new Date();
                      setPaymentScheduleAnchor(formatDateKey(new Date(anchor.getFullYear(), anchor.getMonth() - 1, 1)));
                      setSelectedPaymentBucketKey(null);
                      setExpandedPaymentLineId(null);
                    }}
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[8px] font-black uppercase tracking-widest hover:border-black sm:px-3 sm:py-2 sm:text-[10px]"
                  >
                    Mes anterior
                  </button>
                  <label className="relative cursor-pointer rounded-lg border border-slate-100 bg-slate-50 px-2 py-1.5 text-center text-[8px] font-bold text-slate-900 sm:min-w-[150px] sm:px-3 sm:py-2 sm:text-xs">
                    {formatPeriodLabel(paymentScheduleAnchor, 'month')}
                    <input
                      type="month"
                      value={paymentScheduleAnchor.slice(0, 7)}
                      onChange={(event) => {
                        setPaymentScheduleAnchor(`${event.target.value}-01`);
                        setSelectedPaymentBucketKey(null);
                        setExpandedPaymentLineId(null);
                      }}
                      className="absolute inset-0 h-full w-full opacity-0 cursor-pointer"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const anchor = parseProjectDate(paymentScheduleAnchor) || new Date();
                      setPaymentScheduleAnchor(formatDateKey(new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1)));
                      setSelectedPaymentBucketKey(null);
                      setExpandedPaymentLineId(null);
                    }}
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[8px] font-black uppercase tracking-widest hover:border-black sm:px-3 sm:py-2 sm:text-[10px]"
                  >
                    Mes siguiente
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-0 lg:items-stretch">
                <div className="space-y-2 border-b border-slate-100 p-2 lg:border-b-0 lg:border-r sm:space-y-4 sm:p-4">
                  <div className="grid grid-cols-4 gap-1.5 lg:gap-3">
                    {[
                      { label: 'A pagar hoy', value: paymentScheduleStats.todayDebt, count: paymentScheduleStats.todayLines.length, tone: 'text-slate-900' },
                      { label: 'A pagar mes', value: paymentScheduleStats.periodDebt, count: paymentScheduleStats.periodLines.length, tone: 'text-blue-700' },
                      { label: 'Vencidos', value: paymentScheduleStats.overdueDebt, count: paymentScheduleStats.overdueLines.length, tone: 'text-rose-600' },
                      { label: 'Sin fecha', value: paymentScheduleStats.unscheduledDebt, count: paymentScheduleStats.unscheduledLines.length, tone: 'text-amber-600' },
                    ].map((item) => (
                      <div key={item.label} className="rounded-lg border border-slate-100 bg-slate-50/50 p-1.5 sm:p-3">
                        <div className="truncate text-[7px] font-black uppercase tracking-widest text-slate-400 sm:text-[9px]">{item.label}</div>
                        <div className={cn("mt-0.5 truncate font-mono text-[10px] font-black sm:mt-1 sm:text-lg", item.tone)}>${item.value.toLocaleString()}</div>
                        <div className="mt-0.5 text-[7px] font-bold uppercase tracking-widest text-slate-300 sm:mt-1 sm:text-[9px]">{item.count}</div>
                      </div>
                    ))}
                  </div>

                  <div className="rounded-xl border border-slate-100 bg-white overflow-hidden">
                    <div className="grid grid-cols-7 bg-slate-50 border-b border-slate-100">
                      {['Lun', 'Mar', 'Mie', 'Jue', 'Vie', 'Sab', 'Dom'].map((day) => (
                        <div key={day} className="px-2 py-2 text-center text-[9px] font-black uppercase tracking-widest text-slate-400">{day}</div>
                      ))}
                    </div>
                    <div className="grid grid-cols-7">
                      {paymentScheduleCalendarDays.map((day) => {
                        const isSelected = selectedPaymentBucket?.key === day.key;
                        const hasPayments = day.count > 0;
                        const isHeavy = day.total >= paymentScheduleMaxDayTotal * 0.66 && paymentScheduleMaxDayTotal > 0;
                        return (
                          <button
                            key={day.key}
                            type="button"
                            onClick={() => {
                              setSelectedPaymentBucketKey(day.key);
                              setExpandedPaymentLineId(null);
                            }}
                            className={cn(
                              "min-h-[48px] border-r border-b border-slate-100 p-1 text-left transition-all hover:bg-slate-50 sm:min-h-[86px] sm:p-2",
                              !day.isCurrentMonth && "bg-slate-50/60 text-slate-300",
                              isSelected && "ring-2 ring-inset ring-slate-900 bg-white",
                              day.isToday && "bg-blue-50",
                              hasPayments && !isSelected && (isHeavy ? "bg-rose-50 hover:bg-rose-100" : "bg-amber-50 hover:bg-amber-100")
                            )}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className={cn(
                                "inline-flex h-5 w-5 items-center justify-center rounded-full text-[9px] font-black sm:h-6 sm:w-6 sm:text-[10px]",
                                day.isToday ? "bg-blue-600 text-white" : "text-slate-700"
                              )}>
                                {day.dayNumber}
                              </span>
                              {hasPayments && <span className="text-[9px] font-black text-rose-600">{day.count}</span>}
                            </div>
                            {hasPayments && (
                              <div className="mt-1 sm:mt-3">
                                <div className="truncate text-[8px] font-black font-mono text-slate-900 sm:text-[10px]">${day.total.toLocaleString()}</div>
                                <div className="mt-1 h-1.5 rounded-full bg-white/80 overflow-hidden">
                                  <div
                                    className={cn("h-full rounded-full", isHeavy ? "bg-rose-500" : "bg-amber-500")}
                                    style={{ width: `${Math.min(100, Math.max(14, (day.total / Math.max(paymentScheduleMaxDayTotal, 1)) * 100))}%` }}
                                  />
                                </div>
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <aside className="p-4 bg-slate-50/50 flex min-h-[520px] flex-col">
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div>
                      <h4 className="text-xs font-black text-slate-900">{selectedPaymentBucket ? formatDate(selectedPaymentBucket.date) : 'Sin seleccion'}</h4>
                      <p className="text-[9px] uppercase font-bold tracking-widest text-slate-400">Proveedores a pagar en el dia</p>
                    </div>
                    <div className="text-right">
                      <div className="text-sm font-black font-mono text-slate-900">${(selectedPaymentBucket?.total || 0).toLocaleString()}</div>
                      <div className="text-[9px] uppercase font-bold tracking-widest text-slate-300">Total</div>
                    </div>
                  </div>

                  <div className="space-y-2 flex-1 min-h-0 overflow-y-auto pr-1">
                    {(selectedPaymentBucket?.lines || []).map((line) => {
                      const projectLine = line as ProjectPaymentScheduleLine;
                      const isExpanded = expandedPaymentLineId === line.id;
                      const canPayLine = canManagePaymentForItem(projectLine.item, projectLine.collectionName);
                      return (
                      <div
                        key={line.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => setExpandedPaymentLineId(isExpanded ? null : line.id)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            setExpandedPaymentLineId(isExpanded ? null : line.id);
                          }
                        }}
                        className={cn(
                          "w-full cursor-pointer rounded-lg border bg-white p-3 text-left transition-all",
                          isExpanded ? "border-slate-900 shadow-sm" : "border-slate-100 hover:border-slate-300"
                        )}
                      >
                        <div className="flex justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-xs font-black text-slate-900 truncate">{line.providerName}</div>
                            <div className="text-[10px] text-slate-500 truncate">{line.description}</div>
                            <div className="text-[9px] uppercase font-bold tracking-widest text-slate-300 mt-1">{line.area} · {line.source}</div>
                          </div>
                          <div className="text-right text-xs font-black font-mono text-rose-600 whitespace-nowrap">${line.debt.toLocaleString()}</div>
                        </div>
                        {isExpanded && (
                          <div className="mt-3 space-y-2 rounded-lg border border-slate-100 bg-slate-50 p-2">
                            {[
                              { label: 'CUIT', value: projectLine.providerCuit || '' },
                              { label: 'CBU / Alias', value: line.cbu || '' },
                            ].map((copyItem) => (
                              <div key={copyItem.label}>
                                <div className="text-[9px] font-black uppercase tracking-widest text-slate-400">{copyItem.label}</div>
                                <div className="mt-1 flex items-center justify-between gap-2">
                                  <span className="min-w-0 truncate font-mono text-[10px] font-bold text-slate-700">
                                    {copyItem.label === 'CUIT' && copyItem.value ? formatIdentifier(copyItem.value) : copyItem.value || 'No especificado'}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      if (!copyItem.value) return;
                                      void navigator.clipboard?.writeText(copyItem.value);
                                      setCopiedPaymentLineId(`${line.id}-${copyItem.label}`);
                                      window.setTimeout(() => setCopiedPaymentLineId(null), 1800);
                                    }}
                                    disabled={!copyItem.value}
                                    className={cn(
                                      "shrink-0 rounded border px-2 py-1 text-[9px] font-black uppercase tracking-widest transition-colors",
                                      copiedPaymentLineId === `${line.id}-${copyItem.label}`
                                        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                        : copyItem.value
                                          ? "border-slate-200 bg-white text-slate-700 hover:border-black"
                                        : "border-slate-100 bg-white text-slate-300 cursor-not-allowed"
                                    )}
                                  >
                                    {copiedPaymentLineId === `${line.id}-${copyItem.label}` ? 'Copiado' : 'Copiar'}
                                  </button>
                                </div>
                              </div>
                            ))}
                            <div className="flex flex-wrap gap-2 pt-1">
                              {projectLine.invoice?.url && (
                                <a
                                  href={projectAttachmentHref(projectLine.invoice.url)}
                                  target="_blank"
                                  rel="noreferrer"
                                  onClick={event => { event.stopPropagation(); handleProjectAttachmentLink(event, projectLine.invoice.url); }}
                                  className="inline-flex items-center gap-1 rounded border border-emerald-100 bg-emerald-50 px-2 py-1.5 text-[9px] font-black uppercase tracking-widest text-emerald-700 hover:bg-emerald-600 hover:text-white"
                                >
                                  <FileText className="w-3 h-3" />
                                  Factura
                                </a>
                              )}
                              {canPayLine && (
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    openPaymentModal(projectLine.item, projectLine.collectionName);
                                  }}
                                  className="inline-flex items-center gap-1 rounded border border-slate-900 bg-white px-2 py-1.5 text-[9px] font-black uppercase tracking-widest text-slate-900 hover:bg-slate-900 hover:text-white"
                                >
                                  <DollarSign className="w-3 h-3" />
                                  Cargar pago
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                    })}
                    {selectedPaymentBucket && selectedPaymentBucket.lines.length === 0 && (
                      <div className="rounded-lg border border-dashed border-slate-200 bg-white p-6 text-center text-[10px] font-bold uppercase tracking-widest text-slate-300">
                        Sin pagos programados
                      </div>
                    )}
                  </div>
                </aside>
              </div>
            </section>

          </div>
        )}

        {activeTab === 'administracion' && isGlobalAdmin && id && (
          <ProjectAdministration key={id} projectId={id} projectName={project.name || 'Proyecto'} clientName={project.clientName} isAdmin={isGlobalAdmin} />
        )}

        {activeTab === 'documentos' && (
          <ProjectDocumentsView documents={projectDocuments} category={documentCategoryFilter} onCategoryChange={setDocumentCategoryFilter}
            search={documentSearch} onSearchChange={setDocumentSearch}
            onUpload={canUploadProjectDocuments ? () => setShowDocumentUploadModal(true) : undefined}
            signingSection={id && canManageProjectSignatures ? <ProjectSigning projectId={id} category={documentCategoryFilter} search={documentSearch} providers={providers} manualDocuments={projectDocuments}
              canPrepare={isProjectAdmin || profile?.role === 'ayudante_admin' || normalizeEmail(user?.email) === 'info@granbertafilms.com'} /> : undefined} />
        )}

        {activeTab === 'permisos' && (
          <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
            <div className="space-y-3">
              <header className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-900">Personas y permisos</h2>
                {canManageProjectAccess && (
                  <button type="button" onClick={() => setShowAddCollaborator(true)} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white">
                    <UserPlus className="h-3.5 w-3.5" />Agregar persona
                  </button>
                )}
              </header>

              <ProjectPermissions people={visiblePermissionCollaborators} activeAreas={activeAreas}
                areas={assignableAreaOptions} subcategories={assignableSubcategoryOptions}
                tabs={tabs.filter(tab => !['permisos', 'resultado', 'administracion'].includes(tab.id))}
                roles={roleOptionsForCurrentUser} labels={roleLabels}
                manageRoles={canManageProjectRoles} canAssign={canAssignProjectAreas}
                onRole={updateCollaboratorRole} onUpdate={updateCollaboratorPermissions} onRemove={removeCollaborator} />
            </div>
          </div>
        )}


        {!activeTab && <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">Este proyecto todavía no tiene pestañas habilitadas para tu cuenta.</div>}
      </motion.div>
      </ProjectDataBoundary>

      <AnimatePresence>
        {showAddCollaborator && canManageProjectAccess && (
          <ProjectDialog title="Agregar persona al proyecto" onClose={() => { if (!addingCollaborator) setShowAddCollaborator(false); }}>
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 p-4 sm:p-6 bg-slate-50 border border-slate-100 rounded-2xl">
                <div className="lg:col-span-5 space-y-4">
                  <label htmlFor="collaborator-search" className="block text-sm font-semibold text-slate-800">Buscar una cuenta</label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-300" />
                    <input
                      id="collaborator-search" value={newCollaboratorSearch}
                      onChange={(event) => {
                        setNewCollaboratorSearch(event.target.value);
                        setSelectedUserToAdd(null);
                      }}
                      placeholder={isProjectAdmin ? 'Nombre o correo' : 'Correo de la cuenta registrada'}
                      className="w-full pl-10 pr-4 py-3 bg-white border border-slate-200 rounded-lg text-base sm:text-sm focus:border-black focus:outline-none transition-all"
                    />
                  </div>

                  <div className="max-h-64 overflow-y-auto bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
                    {filteredAvailableUsers.length === 0 ? (
                      <div className="p-5 text-center text-[10px] font-bold uppercase tracking-widest text-slate-300">
                        {!isProjectAdmin ? 'Ingresá el correo completo de la persona' : availableUsers.length === 0 ? 'No hay usuarios disponibles' : 'Sin resultados'}
                      </div>
                    ) : filteredAvailableUsers.map((candidate) => {
                      const candidateEmail = normalizeEmail(candidate.email);
                      const selected = normalizeEmail(selectedUserToAdd?.email) === candidateEmail;
                      return (
                        <button
                          key={candidate.uid || candidate.id || candidateEmail}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setSelectedUserToAdd(candidate)}
                          className={cn(
                            "w-full text-left px-4 py-3 transition-all flex items-center gap-3",
                            selected ? "bg-black text-white" : "hover:bg-slate-50 text-slate-700"
                          )}
                        >
                          <PersonAvatar name={candidate.displayName || candidate.email} photo={candidate.photoURL} />
                          <div className="min-w-0">
                            <div className="text-sm font-bold truncate">{candidate.displayName || candidate.email}</div>
                            <div className={cn("text-xs [overflow-wrap:anywhere]", selected ? "text-white/80" : "text-slate-600")}>{candidate.email}</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="lg:col-span-7 space-y-4">
                  <div>
                    <div className="text-sm font-semibold text-slate-800 mb-2">Rol dentro del proyecto</div>
                    <div className="flex flex-wrap gap-2">
                      {roleOptionsForCurrentUser.map((role) => (
                        <button
                          key={role}
                          type="button"
                          aria-pressed={newCollaboratorRole === role}
                          onClick={() => setNewCollaboratorRole(role)}
                          className={cn(
                            "min-h-11 px-3 py-2 rounded-lg border text-sm font-semibold",
                            newCollaboratorRole === role ? "bg-blue-700 text-white border-blue-700" : "bg-white border-slate-200 text-slate-700 hover:border-blue-700"
                          )}
                        >
                          {roleLabels[role]}
                        </button>
                      ))}
                    </div>
                    {newCollaboratorRole === 'admin' && (
                      <p className="text-xs text-slate-600 mt-2">
                        Administra únicamente este proyecto y sus permisos.
                      </p>
                    )}
                  </div>

                  {newCollaboratorRole !== 'admin' && (
                    <div>
                      <div className="text-sm font-semibold text-slate-800 mb-2">Áreas del presupuesto asignadas</div>
                      <div className="flex flex-wrap gap-2 max-h-36 overflow-y-auto pr-1">
                        {assignableAreaOptions.map((cat) => {
                          const selected = newCollaboratorCategories.includes(cat);
                          return (
                            <button
                              key={cat}
                              type="button"
                              aria-pressed={selected}
                              onClick={() => setNewCollaboratorCategories(selected ? newCollaboratorCategories.filter(item => item !== cat) : [...newCollaboratorCategories, cat])}
                              className={cn(
                                "min-h-11 px-3 rounded-lg text-sm font-medium",
                                selected ? "bg-blue-700 text-white" : "bg-white border border-slate-200 text-slate-700 hover:border-blue-700"
                              )}
                            >
                              {cat}
                            </button>
                          );
                        })}
                      </div>
                      <p className="text-xs text-slate-600 mt-2">{!newCollaboratorCategories.length && defaultArea && <>Si no elegís un área, se asignará <b>{defaultArea}</b>.</>}</p>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={!selectedUserToAdd || addingCollaborator}
                    onClick={() => selectedUserToAdd && addCollaborator(selectedUserToAdd)}
                    className="w-full px-4 py-3 bg-slate-900 text-white rounded-lg text-sm font-bold hover:bg-slate-800 transition-all flex items-center justify-center gap-2 disabled:bg-slate-300 disabled:cursor-not-allowed"
                  >
                    <UserPlus className="w-4 h-4" />
                    {addingCollaborator ? 'Agregando...' : 'Agregar al proyecto'}
                  </button>
                </div>
              </div>
          </ProjectDialog>
        )}

        {showExportModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[250] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden"
            >
              <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/30">
                <h2 className="text-xs font-bold uppercase tracking-widest text-slate-900 flex items-center gap-2">
                  <Download className="w-4 h-4" />
                  Exportar Reportes
                </h2>
                <button onClick={() => setShowExportModal(false)} className="text-slate-400 hover:text-black">
                  <Plus className="w-5 h-5 rotate-45" />
                </button>
              </div>

              <ProjectDataBoundary state={catalogLoad} scope={loadScope} onRetry={retryProjectLoad} label="Cargando proveedores para exportar…">
              <div className="p-4 space-y-3">
                {canExportPayroll && (
                  <div className="border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                    <div>
                      <div className="text-sm font-bold text-slate-900">Exportar Nomina</div>
                      <p className="text-xs text-slate-500 mt-1">
                        Proveedores cargados en Gestion por Areas con todos sus datos visibles, sin CBU.
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={() => exportNomina('xlsx')}
                        className="px-4 py-2 bg-black text-white rounded text-[10px] font-bold uppercase tracking-widest hover:bg-slate-800 transition-all"
                      >
                        Excel
                      </button>
                      <button
                        onClick={() => exportNomina('csv')}
                        className="px-4 py-2 bg-white border border-slate-200 text-slate-600 rounded text-[10px] font-bold uppercase tracking-widest hover:bg-slate-50 transition-all"
                      >
                        CSV
                      </button>
                    </div>
                  </div>
                )}

                {isProjectAdmin && (
                  <>
                    <div className="border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                      <div>
                        <div className="text-sm font-bold text-slate-900">Presupuesto Principal</div>
                        <p className="text-xs text-slate-500 mt-1">Partidas, proveedores, cantidades, precios y totales del presupuesto principal.</p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => exportMainBudget('xlsx')}
                          className="px-4 py-2 bg-black text-white rounded text-[10px] font-bold uppercase tracking-widest hover:bg-slate-800 transition-all"
                        >
                          Excel
                        </button>
                        <button
                          onClick={() => exportMainBudget('csv')}
                          className="px-4 py-2 bg-white border border-slate-200 text-slate-600 rounded text-[10px] font-bold uppercase tracking-widest hover:bg-slate-50 transition-all"
                        >
                          CSV
                        </button>
                      </div>
                    </div>

                    <div className="border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                      <div>
                        <div className="text-sm font-bold text-slate-900">Gestion por Areas</div>
                        <p className="text-xs text-slate-500 mt-1">Gastos registrados por area, pagos, deuda y facturas asociadas.</p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => exportAreaBudget('xlsx')}
                          className="px-4 py-2 bg-black text-white rounded text-[10px] font-bold uppercase tracking-widest hover:bg-slate-800 transition-all"
                        >
                          Excel
                        </button>
                        <button
                          onClick={() => exportAreaBudget('csv')}
                          className="px-4 py-2 bg-white border border-slate-200 text-slate-600 rounded text-[10px] font-bold uppercase tracking-widest hover:bg-slate-50 transition-all"
                        >
                          CSV
                        </button>
                      </div>
                    </div>
                  </>
                )}

                {!hasExportOptions && (
                  <div className="py-10 text-center text-[10px] font-bold uppercase tracking-widest text-slate-300">
                    No tenes reportes disponibles para exportar
                  </div>
                )}
              </div>
              </ProjectDataBoundary>
            </motion.div>
          </div>
        )}
        {showCopyBudgetModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[260] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl w-full max-w-3xl shadow-2xl overflow-hidden"
            >
              <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/30">
                <div>
                  <h2 className="text-xs font-bold uppercase tracking-widest text-slate-900 flex items-center gap-2">
                    <ArrowRight className="w-4 h-4" />
                    Copiar presupuesto principal
                  </h2>
                  <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">
                    Copia partidas y categorías sin pagos ni comprobantes
                  </p>
                </div>
                <button onClick={() => setShowCopyBudgetModal(false)} className="text-slate-400 hover:text-black">
                  <Plus className="w-5 h-5 rotate-45" />
                </button>
              </div>

              <div className="p-6 space-y-4">
                <input
                  value={copyBudgetSearch}
                  onChange={(event) => setCopyBudgetSearch(event.target.value)}
                  placeholder="Buscar proyecto por nombre, cliente o estado"
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded text-sm focus:outline-none focus:border-black"
                />

                <div className="max-h-[360px] overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
                  {filteredSourceProjects.map((sourceProject) => {
                    const selected = selectedSourceProjectId === sourceProject.id;
                    return (
                      <button
                        key={sourceProject.id}
                        type="button"
                        onClick={() => setSelectedSourceProjectId(sourceProject.id)}
                        className={cn(
                          "w-full text-left px-5 py-4 transition-all flex items-center justify-between gap-4",
                          selected ? "bg-slate-900 text-white" : "bg-white hover:bg-slate-50 text-slate-700"
                        )}
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-black truncate">{sourceProject.name || 'Proyecto sin nombre'}</div>
                          <div className={cn("text-[10px] font-bold uppercase tracking-widest mt-1 truncate", selected ? "text-white/60" : "text-slate-400")}>
                            {sourceProject.clientName || 'Sin cliente'} · {sourceProject.status || 'Sin estado'}
                          </div>
                        </div>
                        <div className={cn("text-[10px] font-black uppercase tracking-widest", selected ? "text-emerald-300" : "text-slate-300")}>
                          {selected ? 'Seleccionado' : 'Usar'}
                        </div>
                      </button>
                    );
                  })}
                  {sourceProjectsError && <p role="alert" className="px-5 py-4 text-xs text-red-600">{sourceProjectsError}</p>}
                  {filteredSourceProjects.length === 0 && !sourceProjectsError && (
                    <div className="px-5 py-10 text-center text-[10px] font-bold uppercase tracking-widest text-slate-300">
                      {sourceProjectsLoading ? 'Leyendo proyectos…' : 'No hay proyectos disponibles para copiar'}
                    </div>
                  )}
                </div>

                {(budgetItems.length > 0 || Object.keys(categoryBudgetMap(project)).length > 0) && (
                  <div className="p-4 bg-amber-50 border border-amber-100 rounded-xl text-xs text-amber-800">
                    Al copiar, se reemplazarán las partidas y las asignaciones globales del presupuesto principal actual.
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowCopyBudgetModal(false)}
                    className="px-4 py-3 bg-white border border-slate-200 text-slate-600 rounded text-[10px] font-bold uppercase tracking-widest hover:bg-slate-50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={!selectedSourceProjectId || isCopyingBudget}
                    onClick={copyBudgetFromProject}
                    className="px-4 py-3 bg-black text-white rounded text-[10px] font-bold uppercase tracking-widest hover:bg-slate-800 disabled:bg-slate-300 disabled:cursor-not-allowed"
                  >
                    {isCopyingBudget ? 'Copiando...' : 'Copiar presupuesto'}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
        {categoryBudgetDraft && <CategoryBudgetDialog create={categoryBudgetDraft.create} area={categoryBudgetDraft.area} amount={categoryBudgetDraft.amount}
          detailedBudget={getCategoryBudget({}, budgetItems, categoryBudgetDraft.area)}
          minimum={getSubcategoryBudgetCapacity(0, project?.areaExpenseSubcategoryBudgets || {}, categoryBudgetDraft.area).assignedElsewhere}
          onClose={() => setCategoryBudgetDraft(null)} onSave={saveMainCategoryBudget} />}
        {subcategoryBudgetDraft && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[270] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden"
            >
              <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/30">
                <div>
                  <h2 className="text-xs font-bold uppercase tracking-widest text-slate-900 flex items-center gap-2">
                    <LayoutGrid className="w-4 h-4" />
                     {subcategoryBudgetDraft.mode === 'edit' ? 'Editar subcategoria' : 'Nueva subcategoria'}
                  </h2>
                  <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">
                    {subcategoryBudgetDraft.area}
                  </p>
                </div>
                <button onClick={() => setSubcategoryBudgetDraft(null)} className="text-slate-400 hover:text-black">
                  <Plus className="w-5 h-5 rotate-45" />
                </button>
              </div>

              <form onSubmit={saveAreaExpenseSubcategoryBudget} className="p-6 space-y-4">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-2 tracking-widest">Nombre</label>
                  <input
                    value={subcategoryBudgetDraft.name}
                    onChange={(event) => setSubcategoryBudgetDraft((current) => current ? { ...current, name: event.target.value } : current)}
                    className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded text-sm focus:outline-none focus:border-black"
                    placeholder="Ej: Movilidad, Catering, Arte utileria"
                    required
                  />
                </div>
                {canManageSubcategoryBudget(subcategoryBudgetDraft.area) && <>
                <div>
                  <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={subcategoryBudgetDraft.assignBudget}
                      onChange={(event) => setSubcategoryBudgetDraft((current) => current ? { ...current, assignBudget: event.target.checked } : current)}
                      className="h-4 w-4 accent-indigo-600"
                    />
                    Asignar presupuesto a esta subcategoria
                  </label>
                  <p className="mt-1 text-xs text-slate-500">Si no lo asignás, la subcategoria sólo organiza los gastos.</p>
                  {subcategoryBudgetDraft.assignBudget && (
                    <div className="mt-3 space-y-2">
                      <div className="grid grid-cols-2 gap-2 rounded-lg bg-indigo-50 px-3 py-2 text-xs text-slate-700">
                        <span>Presupuesto de {subcategoryBudgetDraft.area}</span>
                        <strong className="text-right">${subcategoryBudgetCapacity?.categoryBudget.toLocaleString('es-AR') || '0'}</strong>
                        <span>Asignado a otras subcategorias</span>
                        <strong className="text-right">${subcategoryBudgetCapacity?.assignedElsewhere.toLocaleString('es-AR') || '0'}</strong>
                        <span className="font-semibold">Disponible para esta subcategoria</span>
                        <strong className="text-right text-indigo-700">${subcategoryBudgetCapacity?.available.toLocaleString('es-AR') || '0'}</strong>
                      </div>
                      <div className="relative">
                        <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 font-bold">$</span>
                        <input
                          value={subcategoryBudgetDraft.budget}
                          onChange={(event) => setSubcategoryBudgetDraft((current) => current ? { ...current, budget: event.target.value } : current)}
                          type="number"
                          min="0"
                          max={subcategoryBudgetCapacity?.available}
                          step="0.01"
                          aria-label="Presupuesto asignado"
                          aria-invalid={subcategoryBudgetExceeds}
                          className="w-full pl-8 pr-4 py-3 bg-slate-50 border border-slate-100 rounded text-sm font-black focus:outline-none focus:border-black"
                          placeholder="0"
                        />
                      </div>
                      {subcategoryBudgetExceeds && <p className="text-xs font-semibold text-red-600">El importe supera el presupuesto disponible de la categoria.</p>}
                    </div>
                  )}
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-2 tracking-widest">Notas</label>
                  <textarea
                    value={subcategoryBudgetDraft.notes}
                    onChange={(event) => setSubcategoryBudgetDraft((current) => current ? { ...current, notes: event.target.value } : current)}
                    rows={3}
                    className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded text-sm focus:outline-none focus:border-black resize-none"
                    placeholder="Condiciones, alcance o responsable..."
                  />
                </div>
                </>}
                <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    {canManageSubcategoryBudget(subcategoryBudgetDraft.area) && subcategoryBudgetDraft.mode === 'edit' && subcategoryBudgetDraft.originalSubcategory !== DEFAULT_AREA_EXPENSE_SUBCATEGORY && (
                      <button
                        type="button"
                        onClick={deleteAreaExpenseSubcategoryBudget}
                        disabled={isSavingSubcategoryBudget}
                        className="inline-flex items-center gap-2 rounded border border-red-100 bg-red-50 px-4 py-3 text-[10px] font-bold uppercase tracking-widest text-red-600 hover:border-red-200 hover:bg-red-100 disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Eliminar subcategoria
                      </button>
                    )}
                  </div>
                  <div className="flex justify-end gap-3">
                    <button
                      type="button"
                      onClick={() => setSubcategoryBudgetDraft(null)}
                      className="px-5 py-3 text-[10px] font-bold uppercase tracking-widest text-slate-400 hover:text-black"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={isSavingSubcategoryBudget || subcategoryBudgetExceeds}
                      className="px-5 py-3 bg-black text-white rounded text-[10px] font-bold uppercase tracking-widest hover:bg-slate-800 disabled:bg-slate-300"
                    >
                      {isSavingSubcategoryBudget ? 'Guardando...' : 'Guardar subcategoria'}
                    </button>
                  </div>
                </div>
              </form>
            </motion.div>
          </div>
        )}
        {paymentModalOpen && <React.Suspense fallback={<div role="status" className="fixed inset-0 z-[300] grid place-items-center bg-white/80">Cargando pagos…</div>}>
        <PaymentModal
          projectId={id}
          item={selectedItemForPayment}
          isOpen={paymentModalOpen}
          canManagePayments={canManagePaymentForItem(selectedItemForPayment, selectedItemForPayment?.__paymentCollection || paymentType)}
          uploadAccessScope={isGlobalAdmin ? 'global_admin' : isOwner ? 'project_owner' : isProjectAdmin ? 'project_admin' : 'area_editor'}
          cashBoxOptions={paymentCashBoxOptions}
          providers={providers}
          paymentType={paymentType}
          isDeletingPayment={isDeletingPayment}
          canEditExistingPayments={isProjectAdmin}
          canCorrectOwnPayments={!isProjectAdmin && canManagePaymentForItem(selectedItemForPayment, selectedItemForPayment?.__paymentCollection || paymentType)}
          currentUserEmail={currentUserEmail}
          currentUserId={user?.uid || ''}
          currentUserName={currentUserName}
          currentUserRole={currentProjectRole}
          canEditPaymentRecord={(payment) => canEditPaymentRecord(payment)}
          onClose={() => setPaymentModalOpen(false)}
          onPaymentStateChange={updatePaymentState}
          onDeletePayment={deletePaymentFromSelectedItem}
          onCashMovementCreated={(movement: CashMovement) => setCashMovements((current) => current.some(row => row.id === movement.id)
            ? current.map(row => row.id === movement.id ? { ...row, ...movement } : row)
            : [movement, ...current])}
          onCashMovementUpdated={(movementId, updates) => setCashMovements((current) => current.map((movement) => (
            movement.id === movementId ? { ...movement, ...updates } : movement
          )))}
          onCashMovementDeleted={(movementId) => setCashMovements((current) => current.filter((movement) => movement.id !== movementId))}
        />
        </React.Suspense>}
        {showDocumentUploadModal && canUploadProjectDocuments && <ProjectDocumentUpload initialCategory={documentCategoryFilter}
          providers={providers.map(provider => ({ id: provider.id, label: providerDisplayName(provider) }))} areas={uploadDocumentAreas} allowGeneral={isProjectAdmin}
          busy={isUploadingProjectDocument} onClose={() => setShowDocumentUploadModal(false)} onSubmit={uploadProjectDocument} />}
        {showEditProjectModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden"
            >
              <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/30">
                <h2 className="text-xs font-bold uppercase tracking-widest text-slate-900 flex items-center gap-2">
                  <Settings className="w-4 h-4" />
                  Configuración del Proyecto
                </h2>
                <button onClick={() => setShowEditProjectModal(false)} className="text-slate-400 hover:text-black">
                  <Plus className="w-5 h-5 rotate-45" />
                </button>
              </div>
              <form onSubmit={async (e) => {
                e.preventDefault();
                const formData = new FormData(e.currentTarget);
                const updates = {
                  name: formData.get('name'),
                  description: formData.get('description'),
                  clientName: formData.get('clientName'),
                  brandName: formData.get('brandName'),
                  companyName: formData.get('companyName'),
                  ...(project.projectCode ? {
                    serviceName: formData.get('serviceName'),
                  } : {}),
                  budgetTotal: Number(formData.get('budgetTotal')),
                };
                try {
                  const { publicData, commercial } = splitProjectCommercial(updates);
                  const batch = writeBatch(db);
                  batch.update(doc(db, 'projects', id!), { ...publicData, commercialDataVersion: 1, updatedAt: serverTimestamp() });
                  batch.set(doc(db, 'projectCommercial', id!), { ...commercial, schemaVersion: 1, updatedAt: serverTimestamp() }, { merge: true });
                  await batch.commit();
                  setProject({ ...project, ...updates });
                  setShowEditProjectModal(false);
                } catch (err) {
                  console.error("Error updating project:", err);
                  alert("Error al actualizar el proyecto.");
                }
              }} className="p-8 space-y-4">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-2 tracking-widest">Nombre de la Producción</label>
                  <input name="name" defaultValue={project.name} required className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded text-sm focus:outline-none focus:border-black transition-all" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-2 tracking-widest">Cliente</label>
                    <input name="clientName" list="goat-project-clients" defaultValue={project.clientName || ''} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded text-sm focus:outline-none focus:border-black transition-all" placeholder="Sin cliente" />
                    <datalist id="goat-project-clients">
                      {clients.map(client => <option key={client.id} value={client.businessName} />)}
                    </datalist>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-2 tracking-widest">Presupuesto Estimado</label>
                    <input name="budgetTotal" type="number" defaultValue={project.budgetTotal} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded text-sm focus:outline-none focus:border-black transition-all" />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-2 tracking-widest">Empresa</label>
                    <input name="companyName" defaultValue={project.companyName || ''} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded text-sm focus:outline-none focus:border-black transition-all" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-2 tracking-widest">Marca</label>
                    <input name="brandName" defaultValue={project.brandName || ''} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded text-sm focus:outline-none focus:border-black transition-all" />
                  </div>
                </div>
                {project.projectCode && <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-2 tracking-widest">Servicio</label>
                    <input name="serviceName" defaultValue={project.serviceName || ''} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded text-sm focus:outline-none focus:border-black transition-all" />
                </div>}
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-2 tracking-widest">Resumen del Proyecto</label>
                  <textarea name="description" defaultValue={project.description} rows={4} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded text-sm focus:outline-none focus:border-black transition-all resize-none" />
                </div>
                {isGlobalAdmin && (
                  <div className="rounded-xl border border-red-100 bg-red-50/50 p-4 space-y-3">
                    <div>
                      <h3 className="text-[10px] font-black uppercase tracking-widest text-red-700">Zona de peligro</h3>
                      <p className="text-xs text-red-600 mt-1 leading-relaxed">
                        Borrar un proyecto elimina sus datos internos conocidos y no se puede deshacer.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleDeleteProject}
                      disabled={isDeletingProject}
                      className="w-full px-4 py-3 bg-red-600 text-white rounded text-[10px] font-bold tracking-widest uppercase hover:bg-red-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {isDeletingProject ? 'Borrando Proyecto...' : 'Borrar Proyecto'}
                    </button>
                  </div>
                )}

                <div className="flex gap-3 pt-4">
                  <button type="button" onClick={() => setShowEditProjectModal(false)} className="flex-1 px-4 py-3 border border-slate-200 rounded text-[10px] font-bold tracking-widest uppercase hover:bg-slate-50 transition-colors">Cancelar</button>
                  <button type="submit" className="flex-1 px-4 py-3 bg-black text-white rounded text-[10px] font-bold tracking-widest uppercase hover:bg-slate-800 transition-colors">Actualizar Datos</button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

    </div>
    </SharedInvoiceRecordsProvider>
  );
}
