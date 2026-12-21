import type { ReimbursementRecord } from '../../lib/reimbursements';

export interface Payment {
  cashDeliveryId?: string;
  recipientName?: string;
  ctMovementId?: string;
  cashReceiptParts?: { ars: number; usd: number; rate: number };
  sharedRecordId?: string;
  correctionVersion?: string;
  id: string;
  amount: number;
  detail: string;
  date: any;
  type: 'partial' | 'total';
  method?: 'caja_efectivo' | 'otro' | 'tercero';
  cashAccount?: 'general' | 'personal';
  cashBoxLabel?: string;
  createdByEmail?: string;
  createdBy?: string;
  createdByName?: string;
  createdByRole?: string;
  paidByEmail?: string;
  paidByName?: string;
  thirdPartyPayerId?: string;
  thirdPartyPayerName?: string;
  reimbursements?: ReimbursementRecord[];
  reimbursedAmount?: number;
  cashMovementId?: string;
  receipt?: {
    fileName: string;
    originalFileName: string;
    url: string;
    path: string;
    contentType: string;
    size: number;
    uploadedAt: any;
    uploadedBy: string;
  } | null;
}

export interface BudgetItem {
  shootShare?: { cents: number; count: number; distributed?: boolean };
  economicNature?: 'internal_estimate';
  crmBaniPost?: Record<string, unknown>;
  sharedInvoices?: Array<{ id: string; amountCents: number; number: string; issuerName: string }>;
  sharedReceipts?: Array<{ id: string; amountCents: number; title: string }>;
  sharedPaymentIds?: string[];
  sharedPaymentRecords?: Payment[];
  id: string;
  projectId: string;
  area: string;
  providerId: string;
  providerIdentityOnly?: boolean;
  providerName: string;
  description: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  total: number;
  paid?: boolean;
  paymentDate?: string;
  paymentHistory?: Payment[];
  paymentDatesVersion?: string;
  paymentLocked?: boolean;
  paymentAuthorIds?: string[];
  createdBy?: string;
  createdByEmail?: string;
  invoice?: any;
  invoices?: any[];
  invoiceStatus?: string | null;
  otherReceipts?: Array<any>;
  sourceBudgetItemId?: string;
  order: number;
  createdAt: any;
  updatedAt?: any;
}

export interface AreaExpense extends Omit<BudgetItem, 'order'> {
  invoiceIntakeSource?: 'ai';
  hasSharedExpensePayments?: boolean;
  subcategory?: string;
  order?: number;
  invoice?: any;
  invoices?: any[];
  invoiceStatus?: string | null;
  otherReceipts?: Array<{
    id: string;
    fileName: string;
    originalFileName: string;
    url: string;
    path: string;
    contentType: string;
    size: number;
    uploadedAt: any;
    uploadedBy: string;
    uploadedByEmail?: string;
    uploadedByName?: string;
    uploadedByRole?: Collaborator['role'] | 'admin' | 'colaborador' | string;
  }>;
}

export type PaymentCollection = 'budgetItems' | 'areaExpenses';

export interface CashMovement {
  id: string;
  type: 'entrega' | 'devolucion' | 'transferencia' | 'pago' | 'reintegro';
  amount: number;
  cashAccount?: 'general' | 'personal';
  subdelivery?: boolean;
  receiptVersion?: 1;
  date: any;
  fromUserEmail?: string;
  fromUserName?: string;
  toUserId?: string;
  toUserEmail?: string;
  toUserName?: string;
  area?: string;
  subcategory?: string;
  collectionName?: PaymentCollection;
  itemId?: string;
  paymentId?: string;
  reimbursementId?: string;
  thirdPartyPayerId?: string;
  thirdPartyPayerName?: string;
  description?: string;
  notes?: string;
  createdByEmail?: string;
  createdBy?: string;
  createdByName?: string;
  status?: 'pending' | 'confirmed' | 'cancelled';
  confirmedAt?: any;
  confirmedBy?: string;
  confirmedByEmail?: string;
  confirmedByName?: string;
  cancelledAt?: any;
  cancelledBy?: string;
  cancelledByEmail?: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface Collaborator {
  uid?: string;
  email: string;
  displayName?: string;
  photoURL?: string;
  role: 'admin' | 'jefe_produccion' | 'jefe_area';
  allowedTabs: string[];
  allowedCategories: string[];
  allowedSubcategories?: string[];
  excludedSubcategories?: string[];
  canEditBudgetAreas?: boolean;
  canViewBudgetTotals?: boolean;
  scopeEditable?: boolean;
  createdAt?: any;
  updatedAt?: any;
}
