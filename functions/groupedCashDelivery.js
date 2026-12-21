const { holderIntent, verifyHolderCash } = require('./directHolderCash');
const { HttpsError } = require('firebase-functions/v2/https');
const { id, email, text, hash, list } = require('./providerPortalModel');
const { projectFinanceAccess } = require('./projectFinanceAccess');

const { canAccessGeneralCash } = require('./generalCashAccess');
const { availablePersonalCents } = require('./cashSubdelivery');
const { isInternalBudgetEstimate } = require('./internalBudgetEstimate');
const { settledReceiptCurrent, settledCashMode } = require('./settledCashReceipt');

const fail = message => { throw new HttpsError('failed-precondition', message); };
const deny = () => { throw new HttpsError('permission-denied', 'No tenés permiso para registrar esta entrega de efectivo.'); };
const centAmount = value => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1e10
    || Math.abs(value * 100 - Math.round(value * 100)) > .0001) fail('Revisá los importes. Usá hasta dos decimales.');
  return Math.round(value * 100);
};
const rowPath = row => `projects/${row.projectId}/${row.collectionName}/${row.itemId}`;
const entryId = (deliveryId, index) => `${deliveryId}-${index}`;
const totalPaid = history => history.reduce((sum, payment) => sum + centAmount(payment?.amount), 0);
const cashMovementPath = delivery => `projects/${delivery.sourceProjectId}/cashMovements/${delivery.id}`;
const activeCashReceiptId = deliveryId => `cash_receipt_${deliveryId}`;
const deliveryReceiptId = delivery => delivery.receiptId || activeCashReceiptId(delivery.id);

function normalizeDelivery(input, now) {
  const { cashParts, cashDate } = require('./providerCashReceipts');
  const deliveryId = id(input.deliveryId);
  if (!/^[a-f0-9-]{36}$/i.test(deliveryId)) fail('Volvé a abrir la entrega e intentá de nuevo.');
  const account = input.cashAccount;
  if (!['personal', 'general'].includes(account)) fail('Elegí la caja de origen.');
  const providerId = id(input.providerId), sourceProjectId = id(input.sourceProjectId);
  const date = cashDate(input.date), amountCents = centAmount(input.amount);
  const parts = cashParts(input.parts, amountCents);
  if (!Array.isArray(input.applications) || input.applications.length < 1 || input.applications.length > 30) fail('Elegí entre 1 y 30 aplicaciones.');
  const apps = input.applications.map(app => {
    if (!app || !['budgetItems', 'areaExpenses'].includes(app.collectionName)) fail('La fila de gasto no es válida.');
    if (!['payment', 'reimbursement'].includes(app.kind)) fail('El tipo de aplicación no es válido.');
    const amountCents = centAmount(app.amount);
    const expectedCents = centAmount(app.expectedBalance);
    if (!amountCents || amountCents > expectedCents) fail('Revisá el importe de cada aplicación.');
    return { projectId: id(app.projectId), collectionName: app.collectionName, itemId: id(app.itemId), kind: app.kind,
      paymentId: app.kind === 'reimbursement' ? id(app.paymentId) : '', amountCents, expectedCents };
  });
  if (new Set(apps.map(app => `${rowPath(app)}/${app.kind}/${app.paymentId}`)).size !== apps.length) fail('Hay una aplicación repetida.');
  if (apps.reduce((sum, app) => sum + app.amountCents, 0) !== amountCents) fail('Las aplicaciones deben sumar el equivalente en pesos del efectivo entregado.');
  return { ...holderIntent(input, apps, parts, date, now), id: deliveryId, providerId, sourceProjectId, cashAccount: account, date, amountCents, parts, applications: apps,
    detail: text(input.detail, 500) };
}

function reimbursementState(payment, providerId) {
  if (payment?.method !== 'tercero' || payment.thirdPartyPayerId !== providerId) fail('El adelanto ya no corresponde a este destinatario.');
  const entries = list(payment.reimbursements);
  const refunded = entries.reduce((sum, entry) => sum + centAmount(entry?.amount), 0);
  if (payment.reimbursedAmount != null && centAmount(payment.reimbursedAmount) !== refunded) {
    fail('Este adelanto tiene reintegros históricos sin detalle. Revisá su saldo antes de registrarlo.');
  }
  return { entries, refunded, balance: centAmount(payment.amount) - refunded };
}

function ownedProjectCash(access, actor, account) {
  if (!access.admin || account === 'general' && !canAccessGeneralCash(actor.email)) deny();
}

function canApply(access, app, row) {
  if (!access.admin) deny();
  if (!row || isInternalBudgetEstimate(row) || (app.collectionName === 'areaExpenses') !== list(access.project.activeAreas).includes(row.area)) {
    fail('La fila cambió de gestión. Actualizá la ficha del proveedor.');
  }

}

function createGroupedCashDelivery({ db, timestamp, clock = () => new Date() }) {
  const deliveries = db.collection('providerCashDeliveries');
  async function load(actor, deliveryId) {
    const snap = await deliveries.doc(id(deliveryId)).get();
    const delivery = snap.data();
    if (!delivery) throw new HttpsError('not-found', 'La entrega no existe.');
    const access = await projectFinanceAccess({ db, actor, projectId: delivery.sourceProjectId });
    ownedProjectCash(access, actor, delivery.cashAccount);
    if (!access.globalAdmin && delivery.applications.some(app => app.projectId !== delivery.sourceProjectId)) deny();
    if (delivery.cashAccount === 'personal' && delivery.requestedBy.email !== actor.email) deny();
    if (delivery.mode === settledCashMode) {
      if (!access.globalAdmin) deny();
      const otherProjects = [...new Set(delivery.applications.map(app => app.projectId))].filter(projectId => projectId !== delivery.sourceProjectId);
      await Promise.all(otherProjects.map(projectId => projectFinanceAccess({ db, actor, projectId })));
    }
    return delivery;
  }
  return {
    load,
    async balance(actor, input) {
      const projectId = id(input.sourceProjectId), account = input.cashAccount;
      if (!['personal', 'general'].includes(account)) fail('Elegí la caja de origen.');
      const access = await projectFinanceAccess({ db, actor, projectId });
      ownedProjectCash(access, actor, account);
      if (account === 'general') return { availableCents: null };
      const snapshot = await db.collection(`projects/${projectId}/cashMovements`).limit(2001).get();
      if (snapshot.size > 2000) fail('La caja requiere revisión por su volumen de movimientos.');
      return { availableCents: availablePersonalCents(snapshot.docs.map(item => item.data()), actor.email) };
    },
    async list(actor, input) {
      const uid = id(input.providerId);
      const result = await deliveries.where('providerId', '==', uid).limit(200).get();
      const visibleByBox = result.docs.map(snap => snap.data()).filter(delivery =>
        delivery.cashAccount === 'general' ? canAccessGeneralCash(actor.email) : delivery.requestedBy.email === actor.email);
      const visibleByScope = await Promise.all(visibleByBox.map(async record => {
        if (record.mode !== settledCashMode) return true;
        try { await load(actor, record.id); return true; }
        catch (error) { if (error.code === 'permission-denied') return false; throw error; }
      }));
      const records = visibleByBox.filter((_, index) => visibleByScope[index]);
      const receipts = await Promise.all(records.map(record => db.doc(`providerCashReceipts/${deliveryReceiptId(record)}`).get()));
      return { deliveries: records.map((record, index) => view(record, receipts[index].data())).sort((a, b) => b.date.localeCompare(a.date)) };
    },
    async register(actor, input) {
      const delivery = normalizeDelivery(input, clock()), ref = deliveries.doc(delivery.id);
      const fingerprint = hash({ actor, delivery });
      return db.runTransaction(async tx => {
        const projects = [...new Set([delivery.sourceProjectId, ...delivery.applications.map(app => app.projectId)])];
        const access = new Map(await Promise.all(projects.map(async projectId =>
          [projectId, await projectFinanceAccess({ db, transaction: tx, actor, projectId })])));
        const origin = access.get(delivery.sourceProjectId);
        ownedProjectCash(origin, actor, delivery.cashAccount);
        if (delivery.holderCash && !origin.globalAdmin) deny();
        const prior = (await tx.get(ref)).data();
        if (prior) {
          if (prior.fingerprint !== fingerprint) fail('Ese intento ya corresponde a otra entrega. Volvé a abrir el formulario.');
          return prior;
        }
        const [providerSnap, ledger] = await Promise.all([
          tx.get(db.doc(`providers/${delivery.providerId}`)),
          delivery.cashAccount === 'personal' ? tx.get(db.collection(`projects/${delivery.sourceProjectId}/cashMovements`).limit(2001)) : null,
        ]);
        if (ledger && (ledger.size > 2000 || availablePersonalCents(ledger.docs.map(snap => snap.data()), actor.email) < delivery.amountCents)) {
          fail('La caja personal no tiene saldo disponible para esta entrega.');
        }
        const provider = providerSnap.data();
        if (!provider) fail('El destinatario ya no está disponible.');
        const providerName = text(provider.businessName || [provider.name, provider.lastName].filter(Boolean).join(' ') || provider.fullName);
        if (!providerName) fail('Falta el nombre del destinatario.');
        const ownerName = text(origin.user?.displayName || actor.email);
        const boxLabel = delivery.cashAccount === 'general' ? 'Caja General' : `Caja del proyecto · ${ownerName}`;
        const paths = [...new Set(delivery.applications.map(rowPath))];
        const rows = new Map(await Promise.all(paths.map(async path => [path, (await tx.get(db.doc(path))).data()])));
        const recipient = delivery.holderCash ? { ...await verifyHolderCash(db, tx, delivery, provider, rows.get(paths[0]), clock()), recipientName: providerName } : {};
        const histories = new Map(paths.map(path => [path, [...list(rows.get(path)?.paymentHistory)]]));
        const applications = delivery.applications.map((app, index) => {
          const path = rowPath(app), row = rows.get(path), acl = access.get(app.projectId);
          canApply(acl, app, row);
          const history = histories.get(path), applicationId = entryId(delivery.id, index);
          const amount = app.amountCents / 100;
          const proof = { ...recipient, id: applicationId, amount, date: delivery.date, detail: delivery.detail, cashDeliveryId: delivery.id,
            createdBy: actor.uid, createdByEmail: actor.email, createdByName: ownerName };
          let balance;
          if (app.kind === 'payment') {
            if (row.providerId !== delivery.providerId || (row.thirdPartyPayoutRequired && !delivery.holderCash)) fail('El destinatario de un pago directo cambió o requiere autorización de un tercero.');
            balance = centAmount(row.total) - totalPaid(history);
            history.push({ ...proof, method: 'caja_efectivo', type: app.amountCents >= balance ? 'total' : 'partial',
              cashAccount: delivery.cashAccount, cashBoxLabel: boxLabel, paidByEmail: actor.email, paidByName: ownerName });
          } else {
            const index = history.findIndex(payment => payment?.id === app.paymentId);
            const old = history[index], state = reimbursementState(old, delivery.providerId);
            balance = state.balance;
            history[index] = { ...old, reimbursements: [...state.entries, { ...proof, cashAccount: delivery.cashAccount,
              cashMovementId: delivery.id, cashProjectId: delivery.sourceProjectId }], reimbursedAmount: (state.refunded + app.amountCents) / 100 };
          }
          if (balance !== app.expectedCents || app.amountCents > balance) fail('Cambió el saldo de una fila. Actualizá los importes antes de confirmar.');
          return { ...app, applicationId, projectName: text(acl.project.name) || app.projectId, concept: text(row.description || row.providerName || 'Gasto', 500),
            remainingCents: balance - app.amountCents };
        });
        const now = timestamp();
        for (const [path, history] of histories) {
          const total = centAmount(rows.get(path).total);
          const authorIds = [...new Set([...list(rows.get(path).paymentAuthorIds), actor.uid])];
          tx.update(db.doc(path), { paymentHistory: history, paid: history.length > 0 && totalPaid(history) >= total,
            paymentLocked: true, paymentAuthorIds: authorIds, lastFinancialAuditId: delivery.id, updatedAt: now });
        }
        const kind = applications.every(app => app.kind === applications[0].kind) ? applications[0].kind : 'mixed';
        const record = { ...delivery, ...recipient, kind, applications, fingerprint, providerName, boxLabel, deliveredBy: ownerName,
          sourceProjectName: text(origin.project.name) || delivery.sourceProjectId, requestedBy: actor, status: 'recorded', createdAt: now };
        tx.create(ref, record);
        tx.create(db.doc(cashMovementPath(record)), { ...recipient, type: kind === 'reimbursement' ? 'reintegro' : 'pago',
          cashAccount: record.cashAccount, amount: record.amountCents / 100, date: record.date, sharedRecordId: record.id, cashDeliveryId: record.id,
          providerId: record.providerId, providerName, thirdPartyPayerName: providerName, description: `Efectivo entregado · ${providerName}`,
          notes: [record.ctMovementId, record.detail, `Entrega ${record.id}`].filter(Boolean).join(' · '), fromUserEmail: actor.email, fromUserName: ownerName, createdBy: actor.uid, createdByEmail: actor.email,
          createdByName: ownerName, createdAt: now, updatedAt: now });
        tx.update(db.doc(`projects/${delivery.sourceProjectId}`), { cashSubdeliveryRevision: (Number(origin.project.cashSubdeliveryRevision) || 0) + 1 });
        for (const projectId of projects) {
          const projectApps = applications.filter(app => app.projectId === projectId);
          tx.create(db.doc(`projects/${projectId}/activityLog/${record.id}`), { ...recipient, action: 'cash_delivery_recorded', cashDeliveryId: record.id,
            sourceProjectId: record.sourceProjectId, localAmountCents: projectApps.reduce((sum, app) => sum + app.amountCents, 0),
            ...(projectId === record.sourceProjectId ? { debitCents: record.amountCents } : {}), createdBy: actor.uid, createdByEmail: actor.email, createdAt: now });
        }
        return record;
      });
    },
    async cancel(actor, input) {
      const ref = deliveries.doc(id(input.deliveryId)), reason = text(input.reason, 300);
      if (!reason) fail('Indicá el motivo de anulación.');
      return db.runTransaction(async tx => {
        const record = (await tx.get(ref)).data();
        if (!record) fail('La entrega no existe.');
        const projects = [...new Set([record.sourceProjectId, ...record.applications.map(app => app.projectId)])];
        const access = new Map(await Promise.all(projects.map(async projectId =>
          [projectId, await projectFinanceAccess({ db, transaction: tx, actor, projectId })])));
        const origin = access.get(record.sourceProjectId);
        ownedProjectCash(origin, actor, record.cashAccount);
        if (record.cashAccount === 'personal' && record.requestedBy.email !== actor.email) deny();
        if (record.ctMovementId) fail('Esta salida está vinculada a CT. Requiere conciliación antes de anularla.');
        if (record.mode === settledCashMode) fail('Para esta constancia podés anular la solicitud de firma desde la ficha.');
        if (record.status === 'cancelled') return { status: 'cancelled' };
        const [receipt, movement] = await Promise.all([tx.get(db.doc(`providerCashReceipts/${deliveryReceiptId(record)}`)), tx.get(db.doc(cashMovementPath(record)))]);
        const savedReceipt = receipt.data();
        if (savedReceipt?.proof?.complete || savedReceipt && !['cancelled', 'replaced'].includes(savedReceipt.status)) {
          fail('Esta entrega tiene un recibo vigente o firmado. Anulá primero la solicitud de firma si todavía está pendiente.');
        }
        if (!cashDebitMatches(record, movement.data())) fail('No coincide el débito original de la entrega.');
        const paths = [...new Set(record.applications.map(rowPath))];
        const rows = new Map(await Promise.all(paths.map(async path => [path, (await tx.get(db.doc(path))).data()])));
        const histories = new Map(paths.map(path => [path, [...list(rows.get(path)?.paymentHistory)]]));
        for (const app of record.applications) {
          const path = rowPath(app), row = rows.get(path), history = histories.get(path);
          canApply(access.get(app.projectId), app, row);
          if (!applicationMatches(app, row, record)) fail('Cambió una aplicación. Revisá la entrega antes de anularla.');
          if (app.kind === 'payment') histories.set(path, history.filter(payment => payment.id !== app.applicationId));
          else {
            const index = history.findIndex(payment => payment?.id === app.paymentId), payment = history[index];
            const state = reimbursementState(payment, record.providerId);
            history[index] = { ...payment, reimbursements: state.entries.filter(entry => entry.id !== app.applicationId),
              reimbursedAmount: (state.refunded - app.amountCents) / 100 };
          }
        }
        const now = timestamp(), auditId = `${record.id}-cancelled`;
        for (const [path, history] of histories) tx.update(db.doc(path), { paymentHistory: history,
          paid: history.length > 0 && totalPaid(history) >= centAmount(rows.get(path).total), lastFinancialAuditId: auditId, updatedAt: now });
        tx.delete(movement.ref);
        tx.update(ref, { status: 'cancelled', cancelled: { reason, actor, at: now, previousCashMovement: movement.data() } });
        tx.update(db.doc(`projects/${record.sourceProjectId}`), { cashSubdeliveryRevision: (Number(origin.project.cashSubdeliveryRevision) || 0) + 1 });
        for (const projectId of projects) tx.create(db.doc(`projects/${projectId}/activityLog/${auditId}`), { action: 'cash_delivery_cancelled',
          cashDeliveryId: record.id, reason, deletedBy: actor.uid, deletedByEmail: actor.email, createdAt: now });
        return { status: 'cancelled' };
      });
    },
  };
}

function cashDebitMatches(delivery, movement) {
  return Boolean((!delivery.holderCash || (movement?.recipientProviderId === delivery.providerId && (movement?.ctMovementId || '') === delivery.ctMovementId))
    && movement?.sharedRecordId === delivery.id && movement.cashAccount === delivery.cashAccount
    && movement.amount === delivery.amountCents / 100 && movement.providerId === delivery.providerId
    && movement.date === delivery.date && email(movement.fromUserEmail) === delivery.requestedBy.email);
}

function applicationMatches(app, row, delivery) {
  const history = list(row?.paymentHistory);
  if (app.kind === 'payment') {
    return row?.providerId === delivery.providerId && history.some(payment =>
      (!delivery.holderCash || payment.recipientProviderId === delivery.providerId) && payment.id === app.applicationId && payment.cashDeliveryId === delivery.id && payment.amount === app.amountCents / 100);
  }
  const payment = history.find(payment => payment.id === app.paymentId);
  return payment?.thirdPartyPayerId === delivery.providerId && list(payment.reimbursements).some(refund =>
    refund.id === app.applicationId && refund.cashDeliveryId === delivery.id && refund.amount === app.amountCents / 100);
}

async function groupedDeliveryCurrent(db, receipt, tx) {
  const read = path => tx ? tx.get(db.doc(path)) : db.doc(path).get();
  const [source, provider] = await Promise.all([read(`providerCashDeliveries/${receipt.deliveryId}`), read(`providers/${receipt.providerId}`)]);
  const data = source.data();
  if (!data || data.status !== 'recorded' || deliveryReceiptId(data) !== receipt.id
    || data.fingerprint !== receipt.paymentFingerprint || data.providerId !== receipt.providerId
    || email(provider.data()?.portalAccessEmail || provider.data()?.personalGoogleAccount?.email) !== receipt.actor.email) return false;
  if (data.mode === settledCashMode) return settledReceiptCurrent(db, data, tx);
  const paths = [...new Set(data.applications.map(rowPath))];
  const [debit, ...rows] = await Promise.all([read(cashMovementPath(data)), ...paths.map(read)]);
  const liveRows = new Map(rows.map((item, index) => [paths[index], item.data()]));
  return cashDebitMatches(data, debit.data()) && data.applications.every(app => applicationMatches(app, liveRows.get(rowPath(app)), data));
}

function view(record, receipt) {
  return { id: record.id, providerId: record.providerId, date: record.date, amountCents: record.amountCents, parts: record.parts,
    ...(record.ctMovementId ? { linkedToCT: true } : {}),
    ...(record.mode === settledCashMode ? { receiptsOnly: true } : {}),
    sourceProjectName: record.sourceProjectName, boxLabel: record.boxLabel, status: record.status, kind: record.kind,
    applications: record.applications, receiptId: receipt?.id || '', receiptStatus: receipt?.status || record.receiptStatus || 'preparing',
    fileAvailable: Boolean(receipt?.signing), signed: Boolean(receipt?.proof?.complete), reportedDifference: receipt?.difference?.message || '' };
}

module.exports = { createGroupedCashDelivery, groupedDeliveryCurrent, activeCashReceiptId, deliveryReceiptId, view, rowPath };
