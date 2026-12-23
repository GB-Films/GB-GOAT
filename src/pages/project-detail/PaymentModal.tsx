import { HolderCashForm } from './HolderCashForm';
import { handleProjectAttachmentLink, projectAttachmentHref } from '../../lib/portalInvoiceLink';
import { canAccessGeneralCash } from '../../lib/generalCashAccess';
import { projectAttachmentLink } from '../../lib/projectScopedData';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { collection, doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { ref, uploadBytes } from 'firebase/storage';
import { Calendar, DollarSign, ExternalLink, History, Loader2, Paperclip, Plus, Trash2, Wallet } from 'lucide-react';
import { motion } from 'motion/react';
import { db, storage } from '../../lib/firebase';
import { handleFirestoreError } from '../../lib/firestoreUtils';
import { cn } from '../../lib/utils';
import { validateMaxUploadSize } from '../../lib/uploadLimits';
import { getFileExtension, sanitizeFileName } from '../../lib/files';
import type { PaymentCashBoxOption } from '../../lib/cashBoxes';
import { prioritizeAssignedCashBox, resolvePaymentCashBoxChoice } from '../../lib/cashBoxDefaults';
import { assertCashPaymentLink, findCurrentPayment, samePaymentTarget } from '../../lib/expenseEdits';
import { buildPaymentAuditAppend } from '../../lib/paymentAudit';
import { parsePaymentAmount } from '../../lib/paymentAmounts';
import { assertCanChangePaymentCash } from '../../lib/paymentCashAccess';
import { providerDisplayName } from '../../lib/providerConstants';
import { ProviderProfileButton } from '../../components/ProviderProfileButton';
import { SharedProviderFileButton } from '../../components/SharedProviderFileButton';
import { providerFinanceRequest } from '../../lib/providerFinance';
import { paymentCorrectionSnapshot } from '../../lib/ownPaymentCorrection';
import { assertReimbursementAmount, assertReimbursementCashLink, getReimbursementBalanceCents, getReimbursedCents, isThirdPartyPayment } from '../../lib/reimbursements';
import type { CashMovement, Payment, PaymentCollection } from './types';
import { SearchableSelect } from '../../components/SearchableSelect';
import { CashPaymentReceiptButton } from '../../components/CashPaymentReceiptButton';
import { CashDeliveryParts, cashPartsFromForm, GroupedCashHistory } from '../../components/ProviderGroupedCash';
import { portalAdminRequest } from '../../lib/providerPortal';
import { requestRecordedCashReceipt } from '../../lib/cashPaymentReceipts';
import { ArcaPaymentNotice } from '../../components/ArcaPaymentNotice';
import { ProjectDialog } from './ProjectDialog';

const formatDate = (dateString: string | any) => {
  if (!dateString) return 'Sin fecha';
  const date = typeof dateString === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateString.trim())
    ? new Date(`${dateString.trim()}T12:00:00`)
    : dateString.seconds ? new Date(dateString.seconds * 1000) : new Date(dateString);
  return date.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });
};

const parsePaymentDate = (dateValue: any): Date => {
  if (!dateValue) return new Date();
  if (typeof dateValue === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateValue.trim())) return new Date(`${dateValue.trim()}T12:00:00`);
  if (dateValue.seconds) return new Date(dateValue.seconds * 1000);
  const date = new Date(dateValue);
  return Number.isNaN(date.getTime()) ? new Date() : date;
};

const toDateInputValue = (dateValue: any = new Date()) => {
  if (typeof dateValue === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateValue.trim())) return dateValue.trim();
  const date = parsePaymentDate(dateValue);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const buildReceiptFileName = (paymentId: string, file: File) => {
  const cleanBase = sanitizeFileName(file.name.replace(/\.[^.]+$/, '') || 'comprobante').slice(0, 70);
  const ext = getFileExtension(file.name) || 'pdf';
  return `comprobante-${paymentId}-${cleanBase}.${ext}`;
};

const allowedReceiptTypes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

const validateReceiptFile = (file: File) => {
  if (!allowedReceiptTypes.includes(file.type)) {
    return 'El comprobante debe ser PDF, JPG, PNG o WEBP.';
  }

  return validateMaxUploadSize(file, 'comprobante');
};

const formatFileSize = (size: number) => {
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  if (size >= 1024) return `${Math.round(size / 1024)} KB`;
  return `${size} B`;
};

const toMoneyCents = (value: unknown) => Math.round((Number(value) || 0) * 100);

interface PaymentModalProps {
  projectId?: string;
  item: any | null;
  isOpen: boolean;
  canManagePayments: boolean;
  uploadAccessScope?: 'global_admin' | 'project_owner' | 'project_admin' | 'area_editor';
  cashBoxOptions: PaymentCashBoxOption[];
  providers?: any[];
  paymentType: PaymentCollection;
  isDeletingPayment: number | null;
  canEditExistingPayments?: boolean;
  canCorrectOwnPayments?: boolean;
  currentUserEmail?: string;
  currentUserId?: string;
  currentUserName?: string;
  currentUserRole?: string;
  canEditPaymentRecord?: (payment: Payment, paymentIndex: number) => boolean;
  onClose: () => void;
  onPaymentStateChange: (
    itemId: string,
    collectionName: PaymentCollection,
    updatedHistory: Payment[],
    isFullyPaid: boolean,
    audit?: { paymentLocked: boolean; paymentAuthorIds: string[] }
  ) => void;
  onDeletePayment: (paymentIndex: number) => Promise<void>;
  onCashMovementCreated?: (movement: any) => void;
  onCashMovementUpdated?: (movementId: string, updates: any) => void;
  onCashMovementDeleted?: (movementId: string) => void;
}

export function PaymentModal({
  projectId,
  item,
  isOpen,
  canManagePayments,
  uploadAccessScope,
  cashBoxOptions: rawCashBoxOptions,
  providers = [],
  paymentType,
  isDeletingPayment,
  canEditExistingPayments = false,
  canCorrectOwnPayments = false,
  currentUserEmail = '',
  currentUserId = '',
  currentUserName = '',
  currentUserRole = '',
  canEditPaymentRecord,
  onClose,
  onPaymentStateChange,
  onDeletePayment,
  onCashMovementCreated,
  onCashMovementUpdated,
  onCashMovementDeleted,
}: PaymentModalProps) {
  const cashBoxOptions = useMemo(() => prioritizeAssignedCashBox(rawCashBoxOptions.filter(option => option.account !== 'general' || canAccessGeneralCash(currentUserEmail)), currentUserEmail), [rawCashBoxOptions, currentUserEmail]);
  const ownCashBox = cashBoxOptions.find(option => option.account === 'personal' && option.ownerEmail === currentUserEmail);
  const cashBoxChoiceContext = JSON.stringify([projectId, item?.__paymentCollection || paymentType, item?.id, currentUserEmail, isOpen]);
  const [cashBoxChoice, setCashBoxChoice] = useState<{ context: string; id: string } | null>(null);
  const selectedCashBoxId = resolvePaymentCashBoxChoice(cashBoxOptions, currentUserEmail,
    cashBoxChoice?.context === cashBoxChoiceContext ? cashBoxChoice.id : '');
  const amountRef = useRef<HTMLInputElement>(null);
  const [selectedReceipt, setSelectedReceipt] = useState<File | null>(null);
  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState('');
  const ownCorrectionAttempt = useRef<{ key: string; id: string } | null>(null);
  const ownCancellationAttempt = useRef<{ key: string; id: string } | null>(null);
  const openedPayment = useRef<Payment | null>(null);
  const ownCorrectionUpload = useRef<{ file: File; paymentId: string; receipt: Payment['receipt'] } | null>(null);
  const scopedRegistration = useRef<{ key: string; id: string; date: Date; file: File | null; uploaded: boolean } | null>(null);
  const [isReceiptDragOver, setIsReceiptDragOver] = useState(false);
  const [paymentDateInput, setPaymentDateInput] = useState(() => toDateInputValue());
  const [editingPaymentIndex, setEditingPaymentIndex] = useState<number | null>(null);
  const [editPaymentDateInput, setEditPaymentDateInput] = useState(() => toDateInputValue());
  const [editReceipt, setEditReceipt] = useState<File | null>(null);
  const [savingOwnPayment, setSavingOwnPayment] = useState(false);
  const [ownPaymentError, setOwnPaymentError] = useState('');
  const [cancellingOwnPayment, setCancellingOwnPayment] = useState('');
  const [ownCancellationError, setOwnCancellationError] = useState<{ paymentId: string; message: string } | null>(null);
  const [amountInput, setAmountInput] = useState('');
  const [isSubmittingPayment, setIsSubmittingPayment] = useState(false);
  const [paymentError, setPaymentError] = useState('');
  const [historicalPreview, setHistoricalPreview] = useState<{ key: string; amountCents: number; date: string }>();
  const workCollection = item?.__paymentCollection || paymentType;
  const historicalKey = `${projectId}/${workCollection}/${item?.id}`;
  useEffect(() => {
    setHistoricalPreview(undefined);
    if (!isOpen || !projectId || workCollection !== 'areaExpenses' || !item?.id || item?.paid
      || !item?.thirdPartyPayoutRequired || uploadAccessScope !== 'global_admin') return;
    let current = true;
    void providerFinanceRequest({ action: 'previewHistoricalPaymentReconciliation', projectId, collectionName: workCollection, itemId: item.id })
      .then(response => {
        const preview = response as { available?: boolean; amountCents: number; date: string };
        if (current && preview.available) setHistoricalPreview({ key: historicalKey, amountCents: preview.amountCents, date: preview.date });
      }).catch(() => {});
    return () => { current = false; };
  }, [historicalKey, isOpen, projectId, workCollection, item?.id, item?.paid, item?.thirdPartyPayoutRequired, uploadAccessScope]);
  const [cashSelected, setCashSelected] = useState(false);
  const [cashReceiptNotice, setCashReceiptNotice] = useState('');
  const [openedCashDelivery, setOpenedCashDelivery] = useState('');
  const refundAttempt = useRef<{ key: string; id: string } | null>(null);
  const [paymentFundingMode, setPaymentFundingMode] = useState<'company' | 'third_party'>('company');
  const [thirdPartyPayerId, setThirdPartyPayerId] = useState('');
  const [activeReimbursementId, setActiveReimbursementId] = useState('');
  const [reimbursementError, setReimbursementError] = useState('');

  useEffect(() => {
    setSelectedReceipt(null);
    setReceiptPreviewUrl('');
    setIsReceiptDragOver(false);
    setPaymentDateInput(toDateInputValue());
    setEditingPaymentIndex(null);
    openedPayment.current = null;
    setEditPaymentDateInput(toDateInputValue());
    setEditReceipt(null);
    setOwnPaymentError('');
    setOwnCancellationError(null);
    setAmountInput('');
    setIsSubmittingPayment(false);
    setPaymentError('');
    setCashSelected(false);
    setCashReceiptNotice('');
    setOpenedCashDelivery('');
    setPaymentFundingMode('company');
    setCashBoxChoice(null);
    setThirdPartyPayerId('');
    setActiveReimbursementId('');
    setReimbursementError('');
  }, [isOpen, projectId, item?.id, item?.__paymentCollection, paymentType, currentUserEmail]);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !openedCashDelivery) onClose();
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose, openedCashDelivery]);

  useEffect(() => {
    if (!selectedReceipt || !selectedReceipt.type.startsWith('image/')) {
      setReceiptPreviewUrl('');
      return;
    }

    const url = URL.createObjectURL(selectedReceipt);
    setReceiptPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedReceipt]);

  const attachReceipt = (file?: File | null) => {
    if (!file) return;
    const error = validateReceiptFile(file);
    if (error) {
      alert(error);
      return;
    }

    setSelectedReceipt(file);
  };

  const attachEditReceipt = (file?: File | null) => {
    if (!file) return;
    const error = validateReceiptFile(file);
    if (error) {
      alert(error);
      return;
    }

    setEditReceipt(file);
  };

  if (!isOpen || !item) return null;

  const paymentHistory = item.paymentHistory || [];
  const totalPaidCents = paymentHistory.reduce((acc: number, p: any) => acc + toMoneyCents(p.amount), 0);
  const totalPaid = totalPaidCents / 100;
  const balance = (toMoneyCents(item.total) - totalPaidCents) / 100;
  const collectionName: PaymentCollection = item.__paymentCollection || paymentType;
  const canReconcileHistorical = historicalPreview?.key === historicalKey && historicalPreview.amountCents === toMoneyCents(balance);

  const cancelOwnPayment = async (payment: Payment, index: number) => {
    if (!projectId || collectionName !== 'areaExpenses' || !payment.correctionVersion || !canCorrectOwnPayments
      || !canEditPaymentRecord?.(payment, index) || isSubmittingPayment || cancellingOwnPayment || editingPaymentIndex !== null) return;
    const location = [item.area, item.subcategory].filter(Boolean).join(' / ');
    const amount = payment.amount.toLocaleString('es-AR', { style: 'currency', currency: 'ARS' });
    const cashNotice = payment.cashMovementId ? '\nEl importe volverá al saldo de tu caja del proyecto.'
      : isThirdPartyPayment(payment) ? '\nSe quitará el reintegro pendiente de este adelanto.' : '';
    if (!window.confirm(`¿Anular tu pago de ${amount} del ${formatDate(payment.date)}?\n${location}\n${item.description || item.providerName || ''}${cashNotice}`)) return;

    const input = { action: 'cancelOwnPayment', projectId, collectionName, itemId: item.id, paymentId: payment.id,
      expectedVersion: payment.correctionVersion };
    const key = JSON.stringify(input);
    if (ownCancellationAttempt.current?.key !== key) ownCancellationAttempt.current = { key, id: crypto.randomUUID() };
    setCancellingOwnPayment(payment.id);
    setOwnCancellationError(null);
    try {
      const result = await providerFinanceRequest({ ...input, attemptId: ownCancellationAttempt.current.id }) as {
        paymentHistory: Payment[]; paid: boolean; cashMovementId: string;
      };
      if (result.cashMovementId) onCashMovementDeleted?.(result.cashMovementId);
      onPaymentStateChange(item.id, collectionName, result.paymentHistory, result.paid);
    } catch (error: any) {
      setOwnCancellationError({ paymentId: payment.id, message: error?.message || 'No pudimos confirmar la anulación. Volvé a intentar.' });
    } finally {
      setCancellingOwnPayment('');
    }
  };

  const updateExistingPayment = async (event: FormEvent<HTMLFormElement>, paymentIndex: number) => {
    event.preventDefault();
    const currentPayment = paymentHistory[paymentIndex] as Payment | undefined;
    if (!projectId || !currentPayment || savingOwnPayment || cancellingOwnPayment
      || !(canEditExistingPayments || canCorrectOwnPayments) || !canEditPaymentRecord?.(currentPayment, paymentIndex)) return;
    const originalPayment = openedPayment.current;
    if (!originalPayment || originalPayment.id !== currentPayment.id
      || originalPayment.correctionVersion !== currentPayment.correctionVersion
      || JSON.stringify(paymentCorrectionSnapshot(originalPayment)) !== JSON.stringify(paymentCorrectionSnapshot(currentPayment))) {
      alert('El pago cambió mientras lo editabas. Volvé a abrirlo para revisar los datos actuales.');
      setEditingPaymentIndex(null);
      return;
    }

    const formData = new FormData(event.currentTarget);
    const nextAmount = parsePaymentAmount(formData.get('editAmount'));
    const nextDate = formData.get('editPaymentDate') as string;
    const nextDetail = String(formData.get('editDetail') || '');
    const cashChoice = String(formData.get('editCashBoxId') || 'keep');
    const correctingOwnPayment = !canEditExistingPayments && canCorrectOwnPayments;
    const assignPersonalCash = correctingOwnPayment && cashChoice === 'personal';
    const removePersonalCash = correctingOwnPayment && cashChoice === 'none' && Boolean(currentPayment.cashMovementId);
    const nextCashBox = cashBoxOptions.find((option) => option.id === cashChoice);
    if (cashChoice !== 'keep' && cashChoice !== 'none' && !nextCashBox) return;
    if (isThirdPartyPayment(currentPayment) && cashChoice !== 'keep') return;

    if (!nextAmount || nextAmount <= 0) {
      alert('Ingresá un monto válido.');
      return;
    }

    const maxEditableAmount = Math.max(0, (Number(item.total) || 0) - (totalPaid - (Number(currentPayment.amount) || 0)));
    if (toMoneyCents(nextAmount) > toMoneyCents(maxEditableAmount)) {
      alert(`El pago no puede superar el saldo disponible de $${maxEditableAmount.toLocaleString('es-AR')}.`);
      return;
    }

    let nextReceipt = currentPayment.receipt || null;
    if (correctingOwnPayment) {
      setSavingOwnPayment(true);
      setOwnPaymentError('');
    }

    try {
      if (editReceipt) {
        if (!canEditExistingPayments && ownCorrectionUpload.current?.file === editReceipt && ownCorrectionUpload.current.paymentId === currentPayment.id) {
          nextReceipt = ownCorrectionUpload.current.receipt;
        } else {
        const fileName = buildReceiptFileName(`${currentPayment.id || 'pago'}-${crypto.randomUUID()}`, editReceipt);
        const path = `projects/${projectId}/${collectionName}/${item.id}/comprobantes/${fileName}`;
        const storageRef = ref(storage, path);

        await uploadBytes(storageRef, editReceipt, {
          contentType: editReceipt.type,
          customMetadata: {
            projectId,
            collectionName,
            itemId: item.id,
            ...(uploadAccessScope ? { uploadAccessScope } : {}),
            uploaderUid: currentUserId,
            paymentId: currentPayment.id || '',
            originalFileName: editReceipt.name,
          },
        });

        const url = projectAttachmentLink(projectId, collectionName, item.id, 'payment', currentPayment.id);
        nextReceipt = {
          fileName,
          originalFileName: editReceipt.name,
          url,
          path,
          contentType: editReceipt.type,
          size: editReceipt.size,
          uploadedAt: new Date(),
          uploadedBy: currentUserEmail,
        };
        if (!canEditExistingPayments) ownCorrectionUpload.current = { file: editReceipt, paymentId: currentPayment.id, receipt: nextReceipt };
        }
      }

      const paymentChanges: Payment = {
        ...currentPayment,
        amount: nextAmount,
        detail: nextDetail,
        date: nextDate ? new Date(`${nextDate}T12:00:00`) : parsePaymentDate(currentPayment.date),
        type: nextAmount >= (Number(item.total) || 0) - 0.01 ? 'total' : 'partial',
        receipt: nextReceipt,
      };
      if (correctingOwnPayment) {
        const action = assignPersonalCash ? 'assignOwnPaymentCash' : removePersonalCash ? 'removeOwnPaymentCash' : 'correctOwnPayment';
        const input = { action, projectId, collectionName, itemId: item.id,
          paymentId: originalPayment.id, ...(originalPayment.correctionVersion ? { expectedVersion: originalPayment.correctionVersion }
            : { expected: paymentCorrectionSnapshot(originalPayment) }),
          amount: nextAmount, date: nextDate, detail: nextDetail, ...(editReceipt && nextReceipt ? { receipt: nextReceipt } : {}) };
        const key = JSON.stringify(input);
        if (ownCorrectionAttempt.current?.key !== key) ownCorrectionAttempt.current = { key, id: crypto.randomUUID() };
        const result = await providerFinanceRequest({ ...input, attemptId: ownCorrectionAttempt.current.id }) as {
          paymentHistory: Payment[]; paid: boolean; cashMovement?: CashMovement; removedCashMovementId?: string; repeated: boolean;
        };
        onPaymentStateChange(item.id, collectionName, result.paymentHistory, result.paid);
        if (result.cashMovement) onCashMovementCreated?.(result.cashMovement);
        else if (result.removedCashMovementId) onCashMovementDeleted?.(result.removedCashMovementId);
        else if (currentPayment.cashMovementId && !result.repeated) onCashMovementUpdated?.(currentPayment.cashMovementId, { amount: nextAmount, date: nextDate, notes: nextDetail });
        setEditingPaymentIndex(null); setEditReceipt(null);
        return;
      }
      const itemRef = doc(db, 'projects', projectId, collectionName, item.id);
      const auditRef = doc(collection(db, 'projects', projectId, 'activityLog'));
      const newMovementRef = doc(collection(db, 'projects', projectId, 'cashMovements'));

      const result = await runTransaction(db, async (transaction) => {
        const latestItemSnap = await transaction.get(itemRef);
        if (!latestItemSnap.exists()) throw new Error('ITEM_NOT_FOUND');

        const latestItem = latestItemSnap.data();
        const latestHistory = Array.isArray(latestItem.paymentHistory) ? latestItem.paymentHistory as Payment[] : [];
        if (!samePaymentTarget(item, latestItem)) throw new Error('ITEM_CHANGED');
        const { payment: latestPayment, index: latestPaymentIndex } = findCurrentPayment(latestHistory, currentPayment, paymentIndex);
        const movementRef = latestPayment.cashMovementId
          ? doc(db, 'projects', projectId, 'cashMovements', latestPayment.cashMovementId) : null;
        let previousMovement: any = null;
        if (movementRef) {
          const movementSnapshot = await transaction.get(movementRef);
          if (!movementSnapshot.exists()) throw new Error('CASH_LINK_MISMATCH');
          assertCashPaymentLink(movementSnapshot.data(), { collectionName, itemId: item.id, payment: latestPayment });
          previousMovement = movementSnapshot.data();
          assertCanChangePaymentCash(latestPayment, currentUserEmail, previousMovement);
        }
        const effectiveBox = cashChoice === 'keep' && previousMovement ? {
          account: previousMovement.cashAccount || 'personal',
          ownerEmail: previousMovement.fromUserEmail,
          ownerName: previousMovement.fromUserName || '',
          label: latestPayment.cashBoxLabel || 'Caja del pago',
          unlimited: previousMovement.cashAccount === 'general',
          balance: cashBoxOptions.find((box) => box.account === 'personal'
            && box.ownerEmail === previousMovement.fromUserEmail)?.balance,
        } : nextCashBox;
        if (effectiveBox && !effectiveBox.unlimited && effectiveBox.balance !== undefined) {
          const restoredAmount = previousMovement?.cashAccount !== 'general'
            && previousMovement?.fromUserEmail === effectiveBox.ownerEmail ? latestPayment.amount : 0;
          if (toMoneyCents(nextAmount) > toMoneyCents(effectiveBox.balance + restoredAmount)) {
            throw new Error('CASH_BALANCE_EXCEEDED');
          }
        }
        const nextMovementRef = effectiveBox ? movementRef || newMovementRef : null;

        const itemTotalCents = toMoneyCents(latestItem.total);
        const otherPaymentsTotalCents = latestHistory.reduce((acc, payment, index) => (
          index === latestPaymentIndex ? acc : acc + toMoneyCents(payment.amount)
        ), 0);
        const nextTotalPaidCents = otherPaymentsTotalCents + toMoneyCents(nextAmount);
        if (nextTotalPaidCents > itemTotalCents) throw new Error('PAYMENT_EXCEEDS_TOTAL');
        if (isThirdPartyPayment(latestPayment) && toMoneyCents(nextAmount) < getReimbursedCents(latestPayment)) {
          throw new Error('PAYMENT_BELOW_REIMBURSEMENTS');
        }

        const isFullyPaid = nextTotalPaidCents >= itemTotalCents;
        const updatedPayment: Payment = {
          ...latestPayment,
          amount: paymentChanges.amount,
          detail: paymentChanges.detail,
          date: paymentChanges.date,
          receipt: paymentChanges.receipt,
          type: isFullyPaid ? 'total' as const : 'partial' as const,
        };
        if (cashChoice !== 'keep') {
          delete updatedPayment.cashAccount;
          delete updatedPayment.cashBoxLabel;
          delete updatedPayment.cashMovementId;
          delete updatedPayment.paidByEmail;
          delete updatedPayment.paidByName;
          updatedPayment.method = effectiveBox ? 'caja_efectivo' : 'otro';
          if (effectiveBox && nextMovementRef) Object.assign(updatedPayment, {
            cashAccount: effectiveBox.account, cashBoxLabel: effectiveBox.label,
            cashMovementId: nextMovementRef.id,
            paidByEmail: effectiveBox.ownerEmail, paidByName: effectiveBox.ownerName,
          });
        }
        const updatedHistory = latestHistory.map((payment, index) => index === latestPaymentIndex ? updatedPayment : payment);
        transaction.update(itemRef, {
          paymentHistory: updatedHistory,
          paid: isFullyPaid,
          paymentLocked: true,
          lastFinancialAuditId: auditRef.id,
          updatedAt: serverTimestamp(),
        });

        const movementChanges = {
            amount: nextAmount,
            date: paymentChanges.date,
            notes: nextDetail,
            updatedAt: serverTimestamp(),
            ...(effectiveBox && cashChoice !== 'keep' ? { cashAccount: effectiveBox.account,
              fromUserEmail: effectiveBox.ownerEmail, fromUserName: effectiveBox.ownerName } : {}),
        };
        if (nextMovementRef && effectiveBox) {
          if (movementRef) transaction.update(movementRef, movementChanges);
          else transaction.set(nextMovementRef, {
            ...movementChanges, type: 'pago', collectionName, itemId: item.id,
            paymentId: latestPayment.id || '', area: latestItem.area || '',
            subcategory: latestItem.subcategory || '', description: latestItem.description || '',
            createdBy: currentUserId, createdByEmail: currentUserEmail,
            createdByName: currentUserName, createdAt: serverTimestamp(),
          });
        } else if (movementRef && cashChoice === 'none') {
          transaction.delete(movementRef);
        }
        transaction.set(auditRef, {
          action: 'payment_corrected',
          ...(latestPayment.receipt?.path && latestPayment.receipt.path !== nextReceipt?.path
            ? { previousReceiptPath: latestPayment.receipt.path } : {}),
          collectionName,
          itemId: item.id,
          paymentId: latestPayment.id || '',
          paymentIndex: latestPaymentIndex,
          cashMovementId: latestPayment.cashMovementId || '',
          oldCashMovementId: latestPayment.cashMovementId || '',
          newCashMovementId: updatedPayment.cashMovementId || '',
          oldCashAccount: latestPayment.cashAccount || '',
          newCashAccount: updatedPayment.cashAccount || '',
          oldPaidByEmail: latestPayment.paidByEmail || '',
          newPaidByEmail: updatedPayment.paidByEmail || '',
          oldAmount: Number(latestPayment.amount) || 0,
          amount: nextAmount,
          deletedBy: currentUserId,
          deletedByEmail: currentUserEmail,
          deletedByName: currentUserName,
          deletedByRole: currentUserRole,
          createdAt: serverTimestamp(),
        });

        return { updatedHistory, isFullyPaid, nextMovementRef, movementChanges };
      });


      if (result.nextMovementRef && currentPayment.cashMovementId) {
        onCashMovementUpdated?.(result.nextMovementRef.id, { ...result.movementChanges, updatedAt: new Date() });
      } else if (currentPayment.cashMovementId && cashChoice === 'none') {
        onCashMovementDeleted?.(currentPayment.cashMovementId);
      }

      onPaymentStateChange(item.id, collectionName, result.updatedHistory, result.isFullyPaid);
      setEditingPaymentIndex(null);
      setEditReceipt(null);
    } catch (error: any) {
      console.error('Error editing payment:', error);
      if (correctingOwnPayment) { setOwnPaymentError(error?.message || 'No se pudo actualizar el pago.'); return; }
      if (error?.message === 'CASH_BALANCE_EXCEEDED') {
        alert('El monto supera el saldo disponible en la caja seleccionada.');
        return;
      }
      if (error?.message === 'PAYMENT_EXCEEDS_TOTAL') {
        alert('El pago no puede superar el valor total del gasto. Otro pago pudo haberse registrado mientras editabas.');
        return;
      }
      if (error?.message === 'PAYMENT_BELOW_REIMBURSEMENTS') {
        alert('El pago no puede quedar por debajo de lo ya reintegrado. Anulá primero los reintegros correspondientes.');
        return;
      }
      handleFirestoreError(error, 'update', `projects/${projectId}/${collectionName}/${item.id}`);
      alert('No se pudo actualizar el pago.');
    } finally {
      if (correctingOwnPayment) setSavingOwnPayment(false);
    }
  };

  const recordReimbursement = async (event: FormEvent<HTMLFormElement>, paymentIndex: number) => {
    event.preventDefault();
    if (!projectId || !canEditExistingPayments || !item?.id || activeReimbursementId) return;
    const selected = paymentHistory[paymentIndex] as Payment | undefined;
    if (selected?.method !== 'tercero' || !selected.id || !selected.thirdPartyPayerId) return;
    const form = event.currentTarget, data = new FormData(form);
    const amount = parsePaymentAmount(data.get('reimbursementAmount'));
    const box = cashBoxOptions.find(option => option.id === data.get('reimbursementCashBoxId'));
    setReimbursementError('');
    setCashReceiptNotice('');
    try {
      assertReimbursementAmount(selected, amount);
      if (!box || (box.account === 'personal' && box.ownerEmail !== currentUserEmail) || !box.unlimited && amount > box.balance + .01) {
        setReimbursementError('Elegí una caja propia con saldo suficiente.');
        return;
      }
      const payload = {
        action: 'registerCashReimbursement', providerId: selected.thirdPartyPayerId, sourceProjectId: projectId, cashAccount: box.account,
        date: String(data.get('reimbursementDate')), amount, parts: cashPartsFromForm(data, amount),
        detail: String(data.get('reimbursementDetail') || ''),
        applications: [{ projectId, collectionName, itemId: item.id, paymentId: selected.id, kind: 'reimbursement',
          expectedBalance: getReimbursementBalanceCents(selected) / 100, amount }],
      };
      const key = JSON.stringify(payload);
      if (refundAttempt.current && refundAttempt.current.key !== key) {
        setReimbursementError('Primero reintentá la entrega con los mismos datos para comprobar si quedó registrada.');
        return;
      }
      refundAttempt.current ??= { key, id: crypto.randomUUID() };
      setActiveReimbursementId(selected.id);
      const result = await portalAdminRequest({ ...payload, deliveryId: refundAttempt.current.id });
      refundAttempt.current = null;
      if (result.movement?.amount) onCashMovementCreated?.(result.movement);
      onPaymentStateChange(item.id, collectionName, result.expense.paymentHistory, Boolean(result.expense.paid), {
        paymentLocked: result.expense.paymentLocked, paymentAuthorIds: result.expense.paymentAuthorIds,
      });
      setCashReceiptNotice(result.receiptError || (result.receiptStatus === 'waiting_identity'
        ? 'Reintegro registrado. Falta habilitar la firma del destinatario.' : 'Reintegro registrado. El recibo quedó pendiente de firma.'));
      form.reset();
    } catch (error: any) {
      if (['functions/permission-denied', 'functions/failed-precondition', 'functions/invalid-argument'].includes(error.code)) refundAttempt.current = null;
      setReimbursementError(error.message === 'INVALID_REIMBURSEMENT' ? 'Revisá el importe pendiente y el destinatario del adelanto.'
        : error.message || 'No se pudo confirmar el reintegro. Volvé a intentar con los mismos datos.');
    } finally { setActiveReimbursementId(''); }
  };

  const deleteReimbursement = async (paymentIndex: number, reimbursementId: string) => {
    if (!projectId || !canEditExistingPayments || !item?.id
      || !window.confirm('¿Anular este reintegro y su salida de caja? La anulación quedará auditada.')) return;
    const selectedPayment = paymentHistory[paymentIndex] as Payment | undefined;
    const selectedReimbursement = selectedPayment?.reimbursements?.find((entry) => entry.id === reimbursementId);
    if (!selectedPayment || !selectedReimbursement) return;
    const itemRef = doc(db, 'projects', projectId, collectionName, item.id);
    const auditRef = doc(collection(db, 'projects', projectId, 'activityLog'));
    setActiveReimbursementId(reimbursementId);
    setReimbursementError('');
    try {
      const result = await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(itemRef);
        if (!snapshot.exists() || !samePaymentTarget(item, snapshot.data())) throw new Error('ITEM_CHANGED');
        const history = Array.isArray(snapshot.data().paymentHistory) ? snapshot.data().paymentHistory as Payment[] : [];
        const { payment: currentPayment, index } = findCurrentPayment(history, selectedPayment, paymentIndex);
        const reimbursements = Array.isArray(currentPayment.reimbursements) ? currentPayment.reimbursements : [];
        const reimbursementIndex = reimbursements.findIndex((entry) => entry.id === reimbursementId);
        const reimbursement = reimbursements[reimbursementIndex];
        if (!reimbursement || reimbursement.amount !== selectedReimbursement.amount
          || reimbursement.cashMovementId !== selectedReimbursement.cashMovementId) throw new Error('REIMBURSEMENT_CHANGED');
        const cashRef = doc(db, 'projects', projectId, 'cashMovements', reimbursement.cashMovementId);
        const cashSnapshot = await transaction.get(cashRef);
        if (!cashSnapshot.exists()) throw new Error('REIMBURSEMENT_CASH_MISMATCH');
        assertReimbursementCashLink(cashSnapshot.data(), { collectionName, itemId: item.id, payment: currentPayment, reimbursement });
        assertCanChangePaymentCash(reimbursement, currentUserEmail, cashSnapshot.data());
        const nextReimbursedAmount = (getReimbursedCents(currentPayment) - toMoneyCents(reimbursement.amount)) / 100;
        const updatedHistory = history.map((payment, currentIndex) => currentIndex === index
          ? { ...currentPayment, reimbursements: reimbursements.filter((entry) => entry.id !== reimbursementId), reimbursedAmount: nextReimbursedAmount }
          : payment);
        transaction.update(itemRef, { paymentHistory: updatedHistory, lastFinancialAuditId: auditRef.id, updatedAt: serverTimestamp() });
        transaction.delete(cashRef);
        transaction.set(auditRef, {
          action: 'reimbursement_deleted', collectionName, itemId: item.id,
          paymentId: currentPayment.id, paymentIndex: index, reimbursementId,
          reimbursementIndex, cashMovementId: reimbursement.cashMovementId,
          thirdPartyPayerId: currentPayment.thirdPartyPayerId,
          amount: reimbursement.amount, oldReimbursedAmount: getReimbursedCents(currentPayment) / 100,
          newReimbursedAmount: nextReimbursedAmount,
          deletedBy: currentUserId, deletedByEmail: currentUserEmail,
          deletedByName: currentUserName, deletedByRole: currentUserRole,
          createdAt: serverTimestamp(),
        });
        return { updatedHistory, cashMovementId: reimbursement.cashMovementId };
      });
      onCashMovementDeleted?.(result.cashMovementId);
      onPaymentStateChange(item.id, collectionName, result.updatedHistory, Boolean(item.paid));
    } catch (error) {
      console.error('Error deleting reimbursement:', error);
      setReimbursementError('No se pudo anular el reintegro. Actualizá y revisá el historial.');
    } finally {
      setActiveReimbursementId('');
    }
  };

  return (
    <div
      role="dialog" aria-label="Pagos del gasto" aria-modal="true"
      className="fixed inset-0 bg-slate-950/50 backdrop-blur-sm z-[300] flex items-end sm:items-center justify-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <motion.div 
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        onMouseDown={(event) => event.stopPropagation()}
        className="bg-white rounded-t-2xl sm:rounded-2xl w-full max-w-xl max-h-[94dvh] sm:max-h-[min(92dvh,760px)] shadow-2xl overflow-hidden flex flex-col"
      >
        <div className="shrink-0 px-4 py-2 border-b border-slate-100 flex justify-between items-center bg-slate-50/30">
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Wallet className="w-4 h-4 text-emerald-600" />
            Pagos del gasto
          </h2>
          <button type="button" aria-label="Cerrar pagos" onClick={onClose} className="rounded-full p-3 text-slate-600 hover:bg-slate-100">
            <Plus className="w-5 h-5 rotate-45" />
          </button>
        </div>

        <div className="min-h-0 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-4 overflow-y-auto overscroll-contain custom-scrollbar">
          <div className="flex justify-between items-start gap-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">{item.description}</h3>
              <p className="text-sm font-medium text-slate-600 mt-1">
                {item.providerName || 'Sin Proveedor asignado'}
              </p>
            </div>
            <div className="text-right">
              <div className="wrap-anywhere text-base sm:text-lg font-bold tabular-nums text-slate-900">${item.total?.toLocaleString('es-AR')}</div>
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Costo</div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="bg-slate-50 p-3 rounded-xl border border-slate-100">
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Pagado</div>
              <div className="wrap-anywhere text-base sm:text-lg font-bold tabular-nums text-emerald-600">
                ${totalPaid.toLocaleString('es-AR')}
              </div>
            </div>
            <div className="bg-slate-900 p-3 rounded-xl">
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Saldo</div>
              <div className="wrap-anywhere text-base sm:text-lg font-bold tabular-nums text-white">
                ${balance.toLocaleString('es-AR')}
              </div>
            </div>
          </div>

          {projectId && canManagePayments && balance > 0 && <ArcaPaymentNotice targets={[{ projectId, collectionName, itemId: item.id }]} />}
          {canReconcileHistorical && historicalPreview && (
              <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm">
                <p>Conciliación histórica del {formatDate(historicalPreview.date)} por ${(historicalPreview.amountCents / 100).toLocaleString('es-AR', { minimumFractionDigits: 2 })}.</p>
                {paymentError && <p role="alert" className="text-rose-700">{paymentError}</p>}
                <button type="button" disabled={isSubmittingPayment} className="rounded-lg bg-blue-700 px-3 py-2 font-semibold text-white disabled:opacity-50"
                  onClick={async () => {
                    if (!window.confirm('¿Confirmás aplicar los pagos históricos documentados a esta rendición? Esta acción actualiza el saldo en GOAT.')) return;
                    setPaymentError('');
                    setIsSubmittingPayment(true);
                    try {
                      await providerFinanceRequest({ action: 'reconcileHistoricalPayment', projectId, collectionName, itemId: item.id, confirmed: true });
                      onClose();
                    } catch (error) {
                      setPaymentError(error instanceof Error ? error.message : 'No se pudo registrar la conciliación.');
                    } finally {
                      setIsSubmittingPayment(false);
                    }
                  }}>{isSubmittingPayment ? 'Verificando comprobantes…' : 'Conciliar pago histórico'}</button>
              </div>
            )}
          {item.thirdPartyPayoutRequired && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><p className="mb-2">Este trabajo tiene una cuenta de cobro autorizada.</p>{canManagePayments && balance > 0 && uploadAccessScope === 'global_admin' && projectId && item.providerId && <ProviderProfileButton providerId={item.providerId} nested paymentTarget={{ projectId, collectionName, expenseId: item.id }}>Pagar al tercero autorizado</ProviderProfileButton>}
            {canManagePayments && balance > 0 && uploadAccessScope === 'global_admin' && canAccessGeneralCash(currentUserEmail) && projectId && item.providerId && item.providerName &&
              <div key={historicalKey}><HolderCashForm projectId={projectId} collectionName={collectionName} itemId={item.id} providerId={item.providerId}
                name={item.providerName} balance={balance} onRecorded={result => {
                  onPaymentStateChange(item.id, collectionName, result.expense.paymentHistory, result.expense.paid, {
                    paymentLocked: result.expense.paymentLocked, paymentAuthorIds: result.expense.paymentAuthorIds,
                  });
                  onCashMovementCreated?.(result.movement);
                  setOpenedCashDelivery(result.id);
                }} /></div>}
          </div>}
          {canManagePayments && !item.thirdPartyPayoutRequired && (balance > 0 || isSubmittingPayment || Boolean(paymentError)) && (
            <form onSubmit={async (e) => {
              e.preventDefault();
              if (!projectId || item.thirdPartyPayoutRequired) return;
              
              const formData = new FormData(e.currentTarget);
              const customDate = formData.get('paymentDate') as string;
              const amount = parsePaymentAmount(formData.get('amount'));
              const formReceiptFile = formData.get('receipt') as File | null;
              const receiptFile = selectedReceipt || (formReceiptFile && formReceiptFile.size > 0 ? formReceiptFile : null);
              const useThirdParty = paymentFundingMode === 'third_party';
              const thirdPartyPayer = providers.find((provider) => provider.id === thirdPartyPayerId);
              const requestedCashBoxId = String(formData.get('cashBoxId') || selectedCashBoxId);
              const selectedCashBox = cashBoxOptions.find((option) => option.id === requestedCashBoxId);
              const useCashBox = !useThirdParty && formData.get('useCashBox') === 'on' && Boolean(selectedCashBox);
              const cashReceiptParts = useCashBox ? cashPartsFromForm(formData, amount) : undefined;
              if (cashReceiptParts && Math.round(cashReceiptParts.ars * 100)
                + Math.round(Math.round(cashReceiptParts.usd * 100) * cashReceiptParts.rate) !== Math.round(amount * 100)) {
                setPaymentError('El efectivo y la cotización deben sumar el importe en pesos registrado.');
                return;
              }

              if (useThirdParty && !thirdPartyPayer) {
                setPaymentError('Seleccioná la persona que adelantó este pago.');
                return;
              }
              
              if (!amount || amount <= 0) {
                setPaymentError('Ingresá un monto válido. Podés escribir 2530000 o 2.530.000.');
                return;
              }

              const remainingBalanceCents = Math.max(0, toMoneyCents(item.total) - totalPaidCents);
              const remainingBalance = remainingBalanceCents / 100;
              if (toMoneyCents(amount) > remainingBalanceCents) {
                setPaymentError(`El pago no puede superar el saldo pendiente de $${remainingBalance.toLocaleString('es-AR')}.`);
                return;
              }

              if (useCashBox && selectedCashBox && !selectedCashBox.unlimited && amount > selectedCashBox.balance + 0.01) {
                setPaymentError('El monto supera el saldo disponible en la caja seleccionada.');
                return;
              }

              if (receiptFile && receiptFile.size > 0) {
                const receiptError = validateReceiptFile(receiptFile);
                if (receiptError) {
                  alert(receiptError);
                  return;
                }
              }

              const currentItemId = item.id;
              const collectionName: PaymentCollection = item.__paymentCollection || paymentType;
              const scopedPayment = !canEditExistingPayments && collectionName === 'areaExpenses';
              const isRemainingBalance = toMoneyCents(amount) === remainingBalanceCents;
              const detail = String(formData.get('detail') || '');
              const expected = { id: currentItemId, area: item.area, subcategory: item.subcategory, providerId: item.providerId,
                providerName: item.providerName, description: item.description, unit: item.unit, quantity: item.quantity, unitPrice: item.unitPrice, total: item.total };
              const attemptKey = JSON.stringify([projectId, expected, amount, detail, customDate || '', paymentFundingMode,
                useCashBox ? selectedCashBox?.id : '', useThirdParty ? thirdPartyPayer?.id : '', cashReceiptParts]);
              const previousAttempt = scopedRegistration.current;
              const attempt = scopedPayment && previousAttempt?.key === attemptKey && previousAttempt.file === receiptFile ? previousAttempt : {
                key: attemptKey, id: crypto.randomUUID(), date: customDate ? new Date(customDate + 'T12:00:00') : new Date(), file: receiptFile, uploaded: false,
              };
              if (scopedPayment) scopedRegistration.current = attempt;
              const paymentId = attempt.id, paymentDate = attempt.date;

              const newPayment: Payment = {
                id: paymentId,
                amount,
                detail,
                date: paymentDate,
                type: isRemainingBalance ? 'total' : 'partial',
                method: useThirdParty ? 'tercero' : useCashBox ? 'caja_efectivo' : 'otro',
                ...(useThirdParty && thirdPartyPayer ? {
                  thirdPartyPayerId: thirdPartyPayer.id,
                  thirdPartyPayerName: providerDisplayName(thirdPartyPayer),
                  reimbursements: [],
                  reimbursedAmount: 0,
                } : {}),
                ...(useCashBox && selectedCashBox ? {
                  cashAccount: selectedCashBox.account,
                  cashBoxLabel: selectedCashBox.label,
                  cashReceiptParts,
                } : {}),
                createdByEmail: currentUserEmail,
                createdBy: currentUserId,
                createdByName: currentUserName,
                createdByRole: currentUserRole,
              };

              const docRef = doc(db, 'projects', projectId, collectionName, currentItemId);
              const cashMovementRef = useCashBox ? (scopedPayment
                ? doc(db, 'projects', projectId, 'cashMovements', `payment-${paymentId}`)
                : doc(collection(db, 'projects', projectId, 'cashMovements'))) : null;
              
              setIsSubmittingPayment(true);
              setPaymentError('');
              try {
                if (useCashBox && selectedCashBox && cashMovementRef) {
                  newPayment.paidByEmail = selectedCashBox.ownerEmail;
                  newPayment.paidByName = selectedCashBox.ownerName;
                  newPayment.cashMovementId = cashMovementRef.id;
                }

                if (receiptFile && receiptFile.size > 0) {
                  const fileName = buildReceiptFileName(paymentId, receiptFile);
                  const path = `projects/${projectId}/${collectionName}/${currentItemId}/comprobantes/${fileName}`;
                  const storageRef = ref(storage, path);

                  if (!scopedPayment || !attempt.uploaded) await uploadBytes(storageRef, receiptFile, {
                    contentType: receiptFile.type,
                    customMetadata: {
                      projectId,
                      collectionName,
                      itemId: currentItemId,
                      ...(uploadAccessScope ? { uploadAccessScope } : {}),
                      uploaderUid: currentUserId,
                      paymentId,
                      originalFileName: receiptFile.name,
                    },
                  });
                  attempt.uploaded = true;

                  const url = projectAttachmentLink(projectId, collectionName, currentItemId, 'payment', paymentId);
                  newPayment.receipt = {
                    fileName,
                    originalFileName: receiptFile.name,
                    url,
                    path,
                    contentType: receiptFile.type,
                    size: receiptFile.size,
                    uploadedAt: new Date(),
                    uploadedBy: currentUserEmail,
                  };
                }

                const movement = useCashBox && selectedCashBox && cashMovementRef ? {
                    type: 'pago',
                    cashAccount: selectedCashBox.account,
                    amount,
                    date: paymentDate,
                    fromUserEmail: selectedCashBox.ownerEmail,
                    fromUserName: selectedCashBox.ownerName,
                    area: item.area || '',
                    subcategory: item.subcategory || '',
                    collectionName,
                    itemId: currentItemId,
                    paymentId,
                    description: item.description || '',
                    notes: detail,
                    createdByEmail: selectedCashBox.ownerEmail,
                    createdByName: selectedCashBox.ownerName,
                    createdAt: serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  } : null;

                const result = scopedPayment ? await (async () => {
                  const { expense } = await providerFinanceRequest({ action: 'registerScopedAreaExpensePayment', projectId,
                    itemId: currentItemId, paymentId, expected, amount, detail: newPayment.detail, date: paymentDate.toISOString(),
                    method: newPayment.method, cashAccount: newPayment.cashAccount, thirdPartyPayerId: newPayment.thirdPartyPayerId,
                    path: newPayment.receipt?.path, cashReceiptParts }) as {
                    expense: { paymentHistory: Payment[]; paid: boolean; paymentLocked: boolean; paymentAuthorIds: string[] };
                  };
                  return { updatedHistory: expense.paymentHistory, isFullyPaid: expense.paid,
                    audit: { paymentLocked: expense.paymentLocked, paymentAuthorIds: expense.paymentAuthorIds } };
                })() : await runTransaction(db, async (transaction) => {
                  const latestItemSnap = await transaction.get(docRef);
                  if (!latestItemSnap.exists()) throw new Error('ITEM_NOT_FOUND');

                  const latestItem = latestItemSnap.data();
                  if (!samePaymentTarget(item, latestItem)) throw new Error('ITEM_CHANGED');
                  const latestHistory = Array.isArray(latestItem.paymentHistory) ? latestItem.paymentHistory as Payment[] : [];
                  const latestItemTotalCents = toMoneyCents(latestItem.total);
                  const latestTotalPaidCents = latestHistory.reduce((acc, payment) => acc + toMoneyCents(payment.amount), 0);
                  if (latestTotalPaidCents + toMoneyCents(amount) > latestItemTotalCents) throw new Error('PAYMENT_EXCEEDS_TOTAL');

                  const updatedHistory = [...latestHistory, newPayment];
                  const paymentAudit = buildPaymentAuditAppend(latestItem.paymentAuthorIds, currentUserId);
                  const nextTotalPaidCents = latestTotalPaidCents + toMoneyCents(amount);
                  const isFullyPaid = nextTotalPaidCents >= latestItemTotalCents;

                  if (movement && cashMovementRef) transaction.set(cashMovementRef, movement);
                  transaction.update(docRef, {
                    paymentHistory: updatedHistory,
                    paid: isFullyPaid,
                    updatedAt: serverTimestamp(),
                    ...paymentAudit,
                  });

                  return {
                    updatedHistory,
                    isFullyPaid,
                    audit: paymentAudit,
                  };
                });

                if (movement && cashMovementRef) {
                  onCashMovementCreated?.({ id: cashMovementRef.id, ...movement, createdAt: new Date(), updatedAt: new Date() });
                }

                onPaymentStateChange(currentItemId, collectionName, result.updatedHistory, result.isFullyPaid, result.audit);
                if (cashReceiptParts) {
                  if (item.providerId) {
                    setCashReceiptNotice('Pago registrado. Preparando la solicitud de firma.');
                    void requestRecordedCashReceipt({ projectId, collectionName, itemId: currentItemId, paymentId }, cashReceiptParts)
                      .then(() => setCashReceiptNotice('Pago registrado. El recibo quedó pendiente de firma.'))
                      .catch(() => setCashReceiptNotice('Pago registrado. Revisá la solicitud en Gestionar recibo.'));
                  } else setCashReceiptNotice('Pago registrado. Asociá un proveedor al gasto para solicitar el recibo.');
                } else setCashReceiptNotice('');
                if (scopedPayment) scopedRegistration.current = null;
                
                (e.target as HTMLFormElement).reset();
                setAmountInput('');
                setCashSelected(false);
                setSelectedReceipt(null);
                setPaymentDateInput(toDateInputValue());
                setPaymentFundingMode('company');
                setThirdPartyPayerId('');
              } catch (err: any) {
                console.error("Error updating payment:", err);
                if (err?.message === 'PAYMENT_EXCEEDS_TOTAL') {
                  setPaymentError('No se registró el pago porque el gasto ya alcanzó su valor total. Actualizá y revisá el historial.');
                  return;
                }
                if (err?.message === 'ITEM_CHANGED') {
                  setPaymentError('El gasto cambió mientras preparabas el pago. Cerrá esta ventana y revisá la fila actualizada.');
                  return;
                }
                const messageByCode: Record<string, string> = {
                  'permission-denied': 'Firebase rechazó el pago por permisos. Actualizá la página y, si continúa, enviá una captura de este mensaje.',
                  unavailable: 'No pudimos conectar con Firebase. Revisá la conexión e intentá nuevamente.',
                  aborted: 'El gasto cambió mientras se registraba el pago. Los datos siguen cargados: volvé a intentar.',
                };
                setPaymentError(messageByCode[err?.code] || `No se pudo registrar el pago${err?.code ? ` (${err.code})` : ''}. Intentá nuevamente.`);
              } finally {
                setIsSubmittingPayment(false);
              }
            }} className="space-y-3 pt-3 border-t border-slate-100">
              <div className="grid grid-cols-2 gap-3">
                <div className="flex-1">
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1.5 tracking-widest">Fecha del Pago</label>
                  <input
                    name="paymentDate"
                    type="date"
                    value={paymentDateInput}
                    onChange={(event) => setPaymentDateInput(event.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-100 rounded text-xs font-bold text-slate-800 focus:outline-none focus:border-black"
                  />
                </div>
                <div className="flex-1">
                   <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1.5 tracking-widest text-emerald-600">Saldo Pendiente</label>
                   <button 
                     type="button"
                     onClick={() => {
                       const remaining = Math.max(0, (Number(item.total) || 0) - totalPaid);
                       setAmountInput(remaining.toFixed(2));
                       amountRef.current?.focus();
                     }}
                     className="w-full px-3 py-2 bg-emerald-50 text-emerald-700 border border-emerald-100 rounded text-[10px] font-bold uppercase tracking-widest hover:bg-emerald-100 transition-all flex items-center justify-center gap-2 shadow-sm"
                   >
                     Cargar Saldo Total
                   </button>
                </div>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1.5 tracking-widest">Monto a Registrar</label>
                <div className="relative">
                  <div className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 font-bold">$</div>
                  <input 
                    ref={amountRef}
                    name="amount" 
                    type="text"
                    inputMode="decimal"
                    required
                    placeholder="0.00" 
                    value={amountInput}
                    onChange={(event) => {
                      setAmountInput(event.target.value);
                      setPaymentError('');
                    }}
                    className="w-full pl-8 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-base font-black text-slate-900 focus:outline-none focus:border-black focus:ring-4 focus:ring-slate-100 transition-all" 
                  />
                </div>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1.5 tracking-widest">Detalle / Referencia</label>
                <input name="detail" placeholder="Ej: Transferencia Banco X, Pago en efectivo..." className="w-full px-3 py-2 bg-slate-50 border border-slate-100 rounded text-xs focus:outline-none focus:border-black transition-all" />
              </div>
              <div className="rounded-xl border border-slate-200 p-3 space-y-2">
                <label className="block text-[10px] font-bold uppercase tracking-widest text-slate-500">¿Quién pagó?</label>
                <select
                  value={paymentFundingMode}
                  onChange={(event) => setPaymentFundingMode(event.target.value as 'company' | 'third_party')}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold"
                >
                  <option value="company">La empresa</option>
                  <option value="third_party">Pagó otra persona</option>
                </select>
                {paymentFundingMode === 'third_party' && (
                  <>
                    <SearchableSelect
                      value={thirdPartyPayerId}
                      onChange={setThirdPartyPayerId}
                      required
                      label="Persona que pagó"
                      placeholder="Buscar persona por nombre, email o documento..."
                      options={providers
                        .filter((provider) => provider.type !== 'empresa')
                        .sort((a, b) => providerDisplayName(a).localeCompare(providerDisplayName(b), 'es'))
                        .map((provider) => ({ value: provider.id, label: providerDisplayName(provider),
                          searchText: [provider.email, provider.dni, provider.cuit, provider.taxId, provider.businessName].filter(Boolean).join(' '),
                        }))} />
                    <p className="text-xs text-amber-700">El gasto quedará pagado al proveedor y pendiente de reintegro a esta persona. La caja de la empresa no se moverá todavía.</p>
                  </>
                )}
              </div>
              {paymentFundingMode === 'company' && cashBoxOptions.length > 0 && (
                <div className="p-3 bg-amber-50 border border-amber-100 rounded-xl space-y-3">
                  <label className="flex items-center justify-between gap-4 cursor-pointer">
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-widest text-amber-700">Usar caja en efectivo</div>
                      <div className="text-xs text-amber-700/70 mt-1">Elegí la caja que financiará este pago</div>
                    </div>
                    <input name="useCashBox" type="checkbox" checked={cashSelected} onChange={event => setCashSelected(event.target.checked)} className="w-4 h-4 accent-amber-600" />
                  </label>
                  <select
                    name="cashBoxId"
                    value={selectedCashBoxId}
                    onChange={event => setCashBoxChoice({ context: cashBoxChoiceContext, id: event.target.value })}
                    className="w-full px-3 py-2 bg-white border border-amber-200 rounded-lg text-xs font-bold text-amber-900 focus:outline-none focus:border-amber-500"
                  >
                    {cashBoxOptions.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}{option.unlimited ? ' · salida de Caja General' : ` (disponible $${option.balance.toLocaleString('es-AR')})`}
                      </option>
                    ))}
                  </select>
                  {cashSelected && <CashDeliveryParts usePaymentAmount />}
                </div>
              )}
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1.5 tracking-widest">Comprobante de Pago</label>
                <label
                  onDragEnter={(event) => {
                    event.preventDefault();
                    setIsReceiptDragOver(true);
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'copy';
                    setIsReceiptDragOver(true);
                  }}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node)) {
                      setIsReceiptDragOver(false);
                    }
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    setIsReceiptDragOver(false);
                    attachReceipt(event.dataTransfer.files.item(0));
                  }}
                  className={cn(
                    "w-full px-3 py-3 bg-slate-50 border border-dashed rounded text-[10px] font-bold uppercase tracking-widest transition-all flex flex-col items-center justify-center gap-2 cursor-pointer",
                    isReceiptDragOver
                      ? "border-emerald-500 bg-emerald-50 text-emerald-700"
                      : "border-slate-200 text-slate-400 hover:text-slate-900 hover:border-slate-900"
                  )}
                >
                  {receiptPreviewUrl ? (
                    <img src={receiptPreviewUrl} alt="Previsualizacion del comprobante" className="h-16 max-w-full rounded border border-slate-200 object-contain bg-white" />
                  ) : (
                    <Paperclip className="w-5 h-5" />
                  )}
                  <span>{selectedReceipt ? 'Comprobante adjunto' : 'Arrastrar o adjuntar PDF / Imagen'}</span>
                  {selectedReceipt && (
                    <span className="text-[10px] normal-case tracking-normal text-slate-500 font-medium">
                      {selectedReceipt.name} · {formatFileSize(selectedReceipt.size)}
                    </span>
                  )}
                  <input
                    name="receipt"
                    type="file"
                    accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp"
                    className="hidden"
                    onChange={(event) => attachReceipt(event.target.files?.[0])}
                  />
                </label>
                {selectedReceipt && (
                  <button
                    type="button"
                    onClick={() => setSelectedReceipt(null)}
                    className="mt-2 text-[10px] font-bold uppercase tracking-widest text-slate-400 hover:text-red-500 transition-colors"
                  >
                    Quitar comprobante
                  </button>
                )}
              </div>
              {cashReceiptNotice && <p role="status" className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900">{cashReceiptNotice}</p>}
              {paymentError && (
                <div role="alert" className="rounded-lg border border-red-100 bg-red-50 p-3 text-xs font-bold text-red-600">
                  {paymentError}
                </div>
              )}
              <button type="submit" disabled={balance <= 0.01 || isSubmittingPayment || Boolean(cancellingOwnPayment)} className="w-full py-3 bg-emerald-600 text-white rounded-xl text-sm font-semibold hover:bg-emerald-700 transition-colors flex items-center justify-center gap-2 disabled:bg-slate-300 disabled:cursor-not-allowed">
                 {isSubmittingPayment ? <Loader2 className="w-4 h-4 animate-spin" /> : <DollarSign className="w-4 h-4" />}
                 {isSubmittingPayment ? 'Registrando pago...' : 'Registrar Pago'}
              </button>
            </form>
          )}

          {paymentHistory.length > 0 && (
            <div className="pt-4 border-t border-slate-100">
              <h3 className="text-[10px] font-bold uppercase text-slate-400 mb-3 tracking-widest flex items-center gap-2">
                 <History className="w-3 h-3" /> Historial de Pagos
              </h3>
              <div className="space-y-2">
                {(paymentHistory as Payment[]).map((payment, idx) => {
                  const paymentAuthor = payment.createdByName || payment.paidByName || payment.createdByEmail || payment.paidByEmail || '';
                  const cashOwner = payment.paidByName || payment.paidByEmail || payment.createdByName || payment.createdByEmail || '';
                  const wasPaidWithCashBox = payment.method === 'caja_efectivo';
                  const isExternal = isThirdPartyPayment(payment);
                  const editable = !payment.cashDeliveryId && canEditPaymentRecord?.(payment, idx);
                  const ownPaymentWithoutRefunds = editable && !canEditExistingPayments && canCorrectOwnPayments
                    && !payment.reimbursements?.length && !Number(payment.reimbursedAmount) && payment.cashAccount !== 'general';
                  const simpleOwnPayment = ownPaymentWithoutRefunds && !isExternal && !payment.thirdPartyPayerId && !payment.thirdPartyPayerName
                    && (!payment.paidByEmail || payment.paidByEmail.trim().toLowerCase() === currentUserEmail);
                  const hasOwnPaymentCash = Boolean(wasPaidWithCashBox && payment.cashMovementId && simpleOwnPayment);
                  const hasNoCash = !wasPaidWithCashBox && !payment.cashAccount && !payment.cashMovementId;
                  const ownPaymentWithoutCash = ownPaymentWithoutRefunds && hasNoCash
                    && (isExternal || !payment.thirdPartyPayerId && !payment.thirdPartyPayerName);
                  const canCancelOwn = (hasOwnPaymentCash || ownPaymentWithoutCash) && Boolean(payment.correctionVersion);
                  const canAssignPersonalCash = simpleOwnPayment && ownCashBox && hasNoCash && (!payment.method || payment.method === 'otro');
                  const reimbursementBalance = getReimbursementBalanceCents(payment) / 100;
                  const editableMaxAmount = Math.max(0, (toMoneyCents(item.total) - (totalPaidCents - toMoneyCents(payment.amount))) / 100);
                  return (
                  <div key={payment.id || idx} className="p-3 bg-slate-50 rounded-lg border border-slate-100">
                    {editingPaymentIndex === idx ? (
                      <form onSubmit={(event) => updateExistingPayment(event, idx)} className="space-y-3">
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            name="editPaymentDate"
                            type="date"
                            value={editPaymentDateInput}
                            onChange={(event) => setEditPaymentDateInput(event.target.value)}
                            className="px-3 py-2 bg-white border border-slate-100 rounded text-xs font-bold text-slate-800 focus:outline-none focus:border-black"
                          />
                          <input
                            name="editAmount"
                            type="number"
                            step="0.01"
                            min={isExternal ? Math.max(0.01, getReimbursedCents(payment) / 100) : 0.01}
                            max={editableMaxAmount}
                            defaultValue={payment.amount}
                            className="px-3 py-2 bg-white border border-slate-100 rounded text-xs font-bold focus:outline-none focus:border-black"
                          />
                        </div>
                        <input
                          name="editDetail"
                          defaultValue={payment.detail || ''}
                          placeholder="Detalle"
                          className="w-full px-3 py-2 bg-white border border-slate-100 rounded text-xs focus:outline-none focus:border-black"
                        />
                        {!isExternal && canEditExistingPayments && (
                          <label className="block text-xs font-bold text-amber-900">
                            Caja del pago
                            <select name="editCashBoxId" defaultValue="keep" className="mt-1 w-full rounded border border-amber-200 bg-white px-3 py-2 text-xs">
                              {cashBoxOptions.map((option) => (
                                <option key={option.id} value={option.id}>{option.label}{option.unlimited ? '' : ` (disponible $${option.balance.toLocaleString('es-AR')})`}</option>
                              ))}
                              <option value="keep">Mantener {wasPaidWithCashBox ? payment.cashBoxLabel || 'la caja actual' : 'sin caja'}</option>
                              <option value="none">Sin caja · pagado por otro medio</option>
                            </select>
                            <span className="mt-1 block text-[11px] font-normal text-slate-500">Cambiar o quitar la caja conserva el pago y corrige el movimiento de efectivo.</span>
                          </label>
                        )}
                        {(canAssignPersonalCash || hasOwnPaymentCash) && (
                          <label className="block text-xs font-bold text-slate-700">
                            Caja del pago
                            <select name="editCashBoxId" defaultValue={hasOwnPaymentCash ? 'keep' : 'none'} disabled={savingOwnPayment}
                              className="mt-1 w-full rounded border border-slate-200 bg-white px-3 py-2 text-xs">
                              <option value="none">Sin caja · pagado por otro medio</option>
                              {hasOwnPaymentCash
                                ? <option value="keep">Mi caja del proyecto</option>
                                : <option value="personal">Mi caja del proyecto · ${ownCashBox?.balance.toLocaleString('es-AR')} disponible</option>}
                            </select>
                            <span className="mt-1 block text-[11px] font-normal text-slate-500">Al guardar, GOAT ajusta el saldo de tu caja y conserva el pago.</span>
                          </label>
                        )}
                        <label className="flex items-center justify-between gap-2 px-3 py-2 bg-white border border-dashed border-slate-200 rounded text-[10px] font-bold uppercase tracking-widest text-slate-400 cursor-pointer hover:text-slate-900 hover:border-slate-900">
                          <span>{editReceipt ? editReceipt.name : payment.receipt?.url ? 'Reemplazar comprobante' : 'Agregar comprobante'}</span>
                          <Paperclip className="w-3.5 h-3.5" />
                          <input
                            type="file"
                            accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp"
                            className="hidden"
                            onChange={(event) => attachEditReceipt(event.target.files?.[0])}
                          />
                        </label>
                        {ownPaymentError && <p role="alert" className="text-xs text-rose-700">{ownPaymentError}</p>}
                        <div className="flex gap-2">
                          <button type="submit" disabled={savingOwnPayment} className="flex-1 px-3 py-2 bg-slate-900 text-white rounded text-[10px] font-black uppercase tracking-widest disabled:opacity-60">{savingOwnPayment ? 'Guardando…' : 'Guardar'}</button>
                          <button
                            type="button"
                            disabled={savingOwnPayment}
                            onClick={() => {
                              setEditingPaymentIndex(null);
                              setEditReceipt(null);
                            }}
                            className="flex-1 px-3 py-2 bg-white border border-slate-200 rounded text-[10px] font-black uppercase tracking-widest text-slate-500"
                          >
                            Cancelar
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="flex justify-between items-center">
                        <div className="flex-1">
                          <div className="text-xs font-bold text-slate-900">${payment.amount.toLocaleString('es-AR')}</div>
                          <div className="text-[9px] text-slate-400 uppercase font-medium">{payment.detail || 'Sin detalle'}{payment.recipientName && ' · Recibió ' + payment.recipientName}{payment.ctMovementId && ' · ' + payment.ctMovementId}</div>
                          <div className="mt-1 text-[8px] font-black uppercase tracking-widest text-slate-300">
                            {paymentAuthor ? `Cargado por ${paymentAuthor}` : 'Cargado por usuario no registrado'}
                          </div>
                          {wasPaidWithCashBox && (
                            <div className="mt-2 inline-flex max-w-full items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[8px] font-black uppercase tracking-widest text-amber-700">
                              <Wallet className="h-3 w-3 shrink-0" />
                              <span className="truncate">
                                {payment.cashBoxLabel || (payment.cashAccount === 'general' ? 'Caja General' : `Caja de ${cashOwner || 'responsable sin identificar'}`)}
                              </span>
                            </div>
                          )}
                          {projectId && item?.id && item?.providerId && <CashPaymentReceiptButton key={`cash-receipt:${projectId}/${collectionName}/${item.id}/${payment.id}`} projectId={projectId} collectionName={collectionName} itemId={item.id} payment={payment} canRequest={canManagePayments} />}
                          {payment.cashDeliveryId && (uploadAccessScope === 'area_editor'
                            ? <span className="mt-2 block text-xs text-slate-600">Entrega agrupada</span>
                            : <button type="button" onClick={() => setOpenedCashDelivery(payment.cashDeliveryId!)} className="mt-2 block text-xs font-semibold text-blue-700 underline">Ver recibo de la entrega</button>)}
                          {isExternal && (
                            <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">
                              <div className="font-bold">Pagó {payment.thirdPartyPayerName || 'persona sin identificar'}</div>
                              <div>Reintegrado: ${(getReimbursedCents(payment) / 100).toLocaleString('es-AR')} · Pendiente: ${reimbursementBalance.toLocaleString('es-AR')}</div>
                            </div>
                          )}
                          {payment.sharedRecordId && projectId && <div className="mt-2"><SharedProviderFileButton id={payment.sharedRecordId} scope={{ projectId, collectionName, itemId: item.id }} /></div>}
                          {payment.receipt?.url && (
                            <a
                              href={projectAttachmentHref(payment.receipt.url)} onClick={event => handleProjectAttachmentLink(event, payment.receipt.url)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mt-2 inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-widest text-blue-600 hover:underline"
                            >
                              <ExternalLink className="w-2.5 h-2.5" />
                              Ver comprobante
                            </a>
                          )}
                        </div>
                        <div className="text-right flex flex-col items-end gap-1">
                          <div className="text-[9px] text-slate-400 font-bold uppercase flex items-center gap-1 justify-end">
                            <Calendar className="w-2.5 h-2.5" />
                            {formatDate(payment.date)}
                          </div>
                          {(canEditExistingPayments || canCorrectOwnPayments) && editable && (
                            <button
                              type="button"
                              disabled={savingOwnPayment || Boolean(cancellingOwnPayment)}
                              onClick={() => {
                                openedPayment.current = payment;
                                setEditingPaymentIndex(idx);
                                setEditPaymentDateInput(toDateInputValue(payment.date));
                                setEditReceipt(null);
                                setOwnPaymentError('');
                              }}
                              className="mt-2 text-[10px] font-bold uppercase px-3 py-1.5 rounded-lg bg-white text-slate-600 border border-slate-200 hover:border-black hover:text-black"
                            >
                              Editar
                            </button>
                          )}
                          {(canCancelOwn || canEditExistingPayments && editable && (!isExternal || !payment.reimbursements?.length)) && (
                            <button
                              type="button"
                              disabled={isDeletingPayment === idx || Boolean(cancellingOwnPayment) || Boolean(canCancelOwn && (isSubmittingPayment || editingPaymentIndex !== null))}
                              onClick={async (e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                if (canCancelOwn) await cancelOwnPayment(payment, idx);
                                else await onDeletePayment(idx);
                              }}
                              className={cn(
                                "mt-2 text-[10px] font-bold uppercase px-3 py-1.5 rounded-lg transition-all flex items-center justify-center border shadow-sm active:scale-95 w-full",
                                isDeletingPayment === idx || cancellingOwnPayment === payment.id
                                  ? "bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed"
                                  : "bg-white text-rose-600 border-rose-200 hover:bg-rose-600 hover:text-white"
                              )}
                            >
                              {isDeletingPayment === idx || cancellingOwnPayment === payment.id ? (
                                'Anulando…'
                              ) : (
                                <><Trash2 className="w-3 h-3 mr-1" /> {canCancelOwn ? 'Eliminar mi pago' : 'Eliminar pago'}</>
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                    {ownCancellationError?.paymentId === payment.id && (
                      <p role="alert" className="mt-2 text-xs text-rose-700">{ownCancellationError.message}</p>
                    )}
                    {isExternal && editingPaymentIndex !== idx && (
                      <div className="mt-3 space-y-2 border-t border-slate-200 pt-3">
                        {(payment.reimbursements || []).map((reimbursement) => (
                          <div key={reimbursement.id} className="flex items-center justify-between gap-2 rounded bg-white p-2 text-xs">
                            <span>Reintegro {formatDate(reimbursement.date)} · ${reimbursement.amount.toLocaleString('es-AR')} · {reimbursement.cashAccount === 'general' ? 'Caja General' : 'Caja personal'}{reimbursement.detail ? ` · ${reimbursement.detail}` : ''}</span>
                            {reimbursement.cashDeliveryId
                              ? uploadAccessScope === 'area_editor' ? <span className="text-slate-600">Entrega agrupada</span>
                                : <button type="button" onClick={() => setOpenedCashDelivery(reimbursement.cashDeliveryId!)} className="text-blue-700 underline">Ver recibo</button>
                              : canEditExistingPayments && <button type="button" disabled={Boolean(activeReimbursementId)} onClick={() => void deleteReimbursement(idx, reimbursement.id)} className="text-rose-600 disabled:opacity-40">Anular</button>}
                          </div>
                        ))}
                        {canEditExistingPayments && reimbursementBalance > 0.009 && (
                          <form onSubmit={(event) => void recordReimbursement(event, idx)} className="space-y-2 rounded-lg border border-slate-200 bg-white p-3">
                            <div className="text-xs font-bold">Registrar reintegro a {payment.thirdPartyPayerName}</div>
                            <div className="grid grid-cols-2 gap-2">
                              <input name="reimbursementDate" type="date" required defaultValue={toDateInputValue()} className="rounded border border-slate-200 p-2 text-xs" />
                              <input name="reimbursementAmount" type="number" min="0.01" max={reimbursementBalance} step="0.01" required placeholder="Importe" className="rounded border border-slate-200 p-2 text-xs" />
                            </div>
                            <select name="reimbursementCashBoxId" required defaultValue="" className="w-full rounded border border-slate-200 p-2 text-xs">
                              <option value="">Seleccionar caja de salida...</option>
                              {cashBoxOptions.map((option) => <option key={option.id} value={option.id}>{option.label}{option.unlimited ? ' · sin límite' : ` (disponible $${option.balance.toLocaleString('es-AR')})`}</option>)}
                            </select>
                            <input name="reimbursementDetail" required placeholder="Referencia del pago real" className="w-full rounded border border-slate-200 p-2 text-xs" />
                            <CashDeliveryParts usePaymentAmount />
                            <p className="text-[11px] text-slate-500">Se registra la salida de efectivo y se prepara el recibo para el destinatario.</p>
                            <button type="submit" disabled={Boolean(activeReimbursementId) || cashBoxOptions.length === 0} className="rounded bg-slate-900 px-3 py-2 text-xs font-bold text-white disabled:opacity-40">Registrar reintegro</button>
                          </form>
                        )}
                      </div>
                    )}
                  </div>
                  );
                })}
              </div>
              {reimbursementError && <p role="alert" className="mt-3 text-xs font-bold text-rose-600">{reimbursementError}</p>}
            </div>
          )}
        </div>
      </motion.div>
      {openedCashDelivery && <ProjectDialog title="Recibo de la entrega" onClose={() => setOpenedCashDelivery('')}>
        <GroupedCashHistory deliveryId={openedCashDelivery} onChanged={onClose} />
      </ProjectDialog>}
    </div>
  );
}
