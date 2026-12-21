const { HttpsError } = require('firebase-functions/v2/https');
const { companySigningAuthority } = require('./providerRepresentation');
const { CASH_RECEIPT_PDF_LAYOUT } = require('./providerCashReceiptPdf');
const { administrativeRecordRef, isAdministrativeRecord } = require('./providerAdministrativeRecords');
const { email, id, text, hash } = require('./providerPortalModel');
const { createGroupedCashDelivery, groupedDeliveryCurrent, deliveryReceiptId, activeCashReceiptId, view, rowPath } = require('./groupedCashDelivery');
const { createSettledCashReceipt, settledReceiptCurrent, settledCashMode } = require('./settledCashReceipt');

const titles = {
  payment: 'Recibo de pago en efectivo',
  reimbursement: 'Recibo de reintegro en efectivo',
  mixed: 'Recibo de entrega en efectivo',
};

async function recipientFor({ db, tx, providerId, provider, account }) {
  const address = email(provider?.portalAccessEmail || provider?.personalGoogleAccount?.email);
  if (!address || !account?.uid || account.disabled || account.emailVerified !== true || email(account.email) !== address) return null;
  const membership = (await tx.get(db.doc(`providerPortalUsers/${id(account.uid)}/memberships/${providerId}`))).data();
  if (membership?.status !== 'active' || email(membership.email) !== address) return null;
  let signerDni = text(provider.dni).replace(/\D/g, '');
  let signerName = text([provider.name, provider.lastName].filter(Boolean).join(' ') || provider.fullName);
  if (provider.type === 'empresa') {
    const approval = (await tx.get(db.doc(`providerPortalCompanyApprovals/${providerId}`))).data();
    const declaration = approval?.declarationId && (await tx.get(db.doc(`providerPortalDeclarations/${id(approval.declarationId)}`))).data();
    if (!approval || !declaration || approval.uid !== account.uid) return null;
    try {
      companySigningAuthority(provider, approval, membership, declaration);
    } catch (error) {
      if (error instanceof HttpsError) return null;
      throw error;
    }
    signerDni = text(declaration.content.signerDni).replace(/\D/g, '');
    signerName = text(declaration.content.profile?.name || declaration.content.profile?.fullName);
  }
  return /^\d{7,8}$/.test(signerDni) && signerName ? { address, signerDni, signerName } : null;
}

function createGroupedCashReceiptService({ db, timestamp, sign, clock, findAccount }) {
  const ledger = createGroupedCashDelivery({ db, timestamp, clock });
  const settled = createSettledCashReceipt({ db, timestamp });
  async function request(actor, deliveryId, reissue = false) {
    const delivery = await ledger.load(actor, deliveryId);
    const ref = db.doc(`providerCashDeliveries/${delivery.id}`);
    const receipts = db.collection('providerCashReceipts');
    if (delivery.status !== 'recorded') return view(delivery);
    const providerRef = db.doc(`providers/${delivery.providerId}`);
    const provider = (await providerRef.get()).data();
    const address = email(provider?.portalAccessEmail || provider?.personalGoogleAccount?.email);
    let account;
    try {
      if (address && findAccount) account = await findAccount(address);
    } catch (error) {
      if (error.code !== 'auth/user-not-found') throw error;
    }
    const preparedAt = clock().toISOString();
    const result = await db.runTransaction(async tx => {
      const [deliveryDoc, providerDoc, classification] = await Promise.all([
        tx.get(ref), tx.get(providerRef), tx.get(administrativeRecordRef(db, delivery.providerId)),
      ]);
      const current = deliveryDoc.data();
      if (!current || current.status !== 'recorded') return {};
      const currentId = deliveryReceiptId(current);
      const existing = (await tx.get(receipts.doc(currentId))).data();
      if (current.mode === settledCashMode && !await settledReceiptCurrent(db, current, tx)) {
        return { sourceChanged: true, receipt: existing };
      }
      const canReissue = reissue && existing && ['cancelled', 'replaced'].includes(existing.status) && !existing.proof?.complete;
      if (existing && !canReissue) return { receipt: existing };
      const profile = providerDoc.data();
      const recipient = profile && !isAdministrativeRecord(classification.data(), delivery.providerId)
        ? await recipientFor({ db, tx, providerId: delivery.providerId, provider: profile, account }) : null;
      if (!recipient) {
        tx.update(ref, { receiptStatus: 'waiting_identity' });
        return { waiting: true };
      }
      const receiptVersion = existing ? (current.receiptVersion || 1) + 1 : 1;
      const receiptId = receiptVersion === 1 ? currentId : `${activeCashReceiptId(current.id)}_${receiptVersion}`;
      const title = titles[current.kind];
      const scope = { projectId: current.sourceProjectId, collectionName: current.applications[0].collectionName,
        itemId: current.applications[0].itemId, paymentId: current.id };
      const content = {
        version: 'cash-delivery-v2', pdfLayoutVersion: CASH_RECEIPT_PDF_LAYOUT, ...scope, preparedAt,
        projectName: current.applications.length === 1 ? current.applications[0].projectName : 'Varios proyectos',
        projectIds: [...new Set(current.applications.map(app => app.projectId))],
        provider: { name: current.providerName, cuit: text(profile.cuit), type: profile.type || 'persona' },
        signerName: recipient.signerName, signerDni: recipient.signerDni,
        payment: { date: current.date, amountCents: current.amountCents, deliveredBy: current.deliveredBy,
          cashBoxLabel: current.boxLabel, detail: current.detail },
        parts: current.parts,
        applications: current.applications.map(({ projectName, concept, kind, amountCents }) => ({ projectName, concept, kind, amountCents })),
        title,
      };
      const receipt = { id: receiptId, kind: 'cash_receipt', deliveryId: current.id, providerId: current.providerId, scope,
        paymentFingerprint: current.fingerprint, title: `${title} · ${current.date}`, actor: { email: recipient.address },
        requestedBy: current.requestedBy, status: 'preparing', content, contentHash: hash(content), createdAt: timestamp(), preparedAt };
      tx.create(receipts.doc(receiptId), receipt);
      tx.update(ref, { receiptStatus: 'preparing', receiptId, receiptVersion });
      tx.create(db.doc(`projects/${current.sourceProjectId}/activityLog/${receiptId}`), {
        action: 'cash_receipt_requested', actor, receiptId, paymentId: current.id, contentHash: receipt.contentHash, createdAt: timestamp(),
      });
      return { receipt };
    });
    if (result.sourceChanged) return {
      ...view(delivery, result.receipt), receiptError: 'Algún reintegro cambió desde que preparaste esta solicitud. Revisá el historial de los gastos.',
    };
    if (result.waiting) return view({ ...delivery, receiptStatus: 'waiting_identity' });
    const receipt = result.receipt;
    if (!receipt || receipt.status !== 'preparing') return view(delivery, receipt);
    const receiptRef = receipts.doc(receipt.id);
    try {
      if (!await groupedDeliveryCurrent(db, receipt)) throw new Error('La entrega o la cuenta asociada cambió.');
      const signing = await sign.prepare(receipt);
      const updated = await db.runTransaction(async tx => {
        const [receiptSnapshot, current] = await Promise.all([tx.get(receiptRef), groupedDeliveryCurrent(db, receipt, tx)]);
        const saved = receiptSnapshot.data();
        const status = saved.status === 'cancelled' ? 'cancelled' : !current ? 'replaced' : saved.proof?.complete ? 'signed' : 'requested';
        tx.update(receiptRef, { signing, status });
        return { ...saved, signing, status };
      });
      if (['cancelled', 'replaced'].includes(updated.status)) await sign.cancelCashReceipt(signing);
      return view(delivery, updated);
    } catch {
      const current = (await receiptRef.get()).data();
      // The cash transaction is already committed. Keep the same receipt ID
      // and PDF snapshot for retries, including after an ambiguous Sign result.
      return { ...view(delivery, current), receiptError: 'La entrega quedó registrada. Reintentá la solicitud de firma.' };
    }
  }
  return {
    async handle(actor, input) {
      if (input.action === 'settledCashReceiptCandidates') return settled.candidates(actor, input);
      if (input.action === 'requestSettledCashReceipt') {
        const selection = await settled.reserve(actor, input);
        const delivery = await ledger.load(actor, selection.id);
        try {
          return await request(actor, delivery.id);
        } catch {
          return { ...view(delivery), receiptError: 'La selección quedó guardada. Reintentá la solicitud de firma.' };
        }
      }
      if (input.action === 'groupedCashDeliveries') return ledger.list(actor, input);
      if (input.action === 'groupedCashDelivery') {
        const record = await ledger.load(actor, input.deliveryId);
        const receipt = (await db.doc(`providerCashReceipts/${deliveryReceiptId(record)}`).get()).data();
        return view(record, receipt);
      }
      if (input.action === 'groupedCashBalance') return ledger.balance(actor, input);
      if (input.action === 'cancelGroupedCashDelivery') return ledger.cancel(actor, input);
      if (input.action === 'requestGroupedCashReceipt') return request(actor, input.deliveryId, true);
      const one = input.action === 'registerCashReimbursement';
      if (one && (input.applications?.length !== 1 || input.applications[0]?.kind !== 'reimbursement'
        || input.applications[0]?.projectId !== input.sourceProjectId)) {
        throw new HttpsError('invalid-argument', 'El reintegro individual se registra desde su proyecto.');
      }
      const delivery = await ledger.register(actor, input);
      let result;
      try {
        result = await request(actor, delivery.id);
      } catch {
        result = { ...view(delivery), receiptError: 'La entrega quedó registrada. Reintentá la solicitud de firma.' };
      }
      if (!one && !delivery.holderCash) return result;

      const [row, movement] = await Promise.all([db.doc(rowPath(delivery.applications[0])).get(),
        db.doc(`projects/${delivery.sourceProjectId}/cashMovements/${delivery.id}`).get()]);
      const { scopedFiles, wire } = require('./projectScopedReads');
      const app = delivery.applications[0];
      const expense = scopedFiles(app.projectId, app.collectionName, { ...row.data(), id: app.itemId });
      if (delivery.holderCash) {
        const payment = expense.paymentHistory.find(p => p.cashDeliveryId === delivery.id);
        if (payment) Object.assign(payment, { recipientProviderId: delivery.providerId, recipientName: delivery.providerName,
          ctMovementId: delivery.ctMovementId });
      }
      return { ...result, expense: wire(expense),
        movement: wire({ ...movement.data(), id: movement.id }) };
    },
  };
}
module.exports = { createGroupedCashReceiptService };
