const { canAccessGeneralCash, canReadPersonalCashMovement } = require('./generalCashAccess');
const { authorizedParty } = require('./providerAuthorization');
const { providerDeclarations, declarationRows, latestThirdPartyByWork, effectiveThirdParty } = require('./providerAuthorizationValidity');
const { isInternalBudgetEstimate } = require('./internalBudgetEstimate');
const { createHash } = require('node:crypto');
const { HttpsError } = require('firebase-functions/v2/https');
const { FieldValue } = require('firebase-admin/firestore');
const { projectFinanceAccess, linkedAllocation } = require('./projectFinanceAccess');
const { createOwnPaymentCorrection } = require('./ownPaymentCorrection');
const { distinctInvoiceExpenseCount } = require('./providerInvoiceMetadata');
const { createRemoveExpenseInvoiceFile } = require('./removeExpenseInvoiceFile');
const { parseAiInvoiceIntake, resolveAiInvoiceExpense } = require('./aiInvoiceIntake');
const { activeRecordAllocations } = require('./providerFinanceAllocations');
const { historicalPaymentReconciliation } = require('./historicalPaymentReconciliation');
const { readDirectPaymentInvoice } = require('./directPaymentInvoice');
const { createDeleteUnpaidAreaExpense } = require('./deleteUnpaidAreaExpense');
const { createDetachProviderInvite } = require('./detachProviderInvite');
const { createProjectScopedReads, scopedCashMovement, canReadRecordOriginal } = require('./projectScopedReads');
const { canReadTab, canReadExpense, deny } = require('./projectReadScope');

const fail = message => { throw new HttpsError('failed-precondition', message); };
const text = (value, max = 500) => String(value || '').trim().slice(0, max);
const id = value => {
  const result = text(value, 160);
  if (!/^[\w-]{1,160}$/.test(result)) fail('Identificador inválido.');
  return result;
};
const cents = value => {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > 1e10) fail('Importe inválido.');
  return Math.round(amount * 100);
};
const key = row => `${row.projectId}/${row.collectionName}/${row.itemId}`;
const list = value => Array.isArray(value) ? value : [];
const paid = row => list(row.paymentHistory).reduce((sum, payment) => sum + cents(payment.amount), 0);
const projectIndex = records => ({
  records,
  managedAreas: [...new Set(Object.values(records).flat().filter(row => row.collectionName === 'areaExpenses').map(row => row.area))],
  budgetAreas: [...new Set(Object.values(records).flat().filter(row => row.collectionName === 'budgetItems').map(row => row.area))],
});
function normalizeRecord(input, intake = null) {
  if (!['invoice', 'payment', 'other'].includes(input.kind)) fail('Tipo de comprobante inválido.');
  const documentOnly = input.documentOnly === true;
  if (documentOnly && input.kind === 'payment') fail('El pago requiere su carga habitual.');
  if (input.currency && !['ARS', 'USD'].includes(input.currency)) fail('Moneda inválida.');
  if (list(input.allocations).length > 30) fail('Elegí hasta 30 gastos.');
  const result = {
    ...(documentOnly ? { documentOnly: true, dateSource: 'upload' } : {}),
    ...(input.thirdPartyAuthorizationId?{thirdPartyAuthorizationId:id(input.thirdPartyAuthorizationId)}:{}),
    providerId: id(input.providerId), kind: input.kind, date: text(input.date, 10),
    notes: text(input.notes, 2000), currency: input.currency === 'USD' ? 'USD' : 'ARS',
    issuerName: text(input.issuerName), issuerCuit: text(input.issuerCuit).replace(/\D/g, ''),
    recipientCuit: text(input.recipientCuit).replace(/\D/g, ''), number: text(input.number, 60).toUpperCase(),
    payeeName: text(input.payeeName), ...(input.payeeCuit ? { payeeCuit: text(input.payeeCuit, 30).replace(/\D/g, '') } : {}), account: text(input.account), method: text(input.method, 30),
    reference: text(input.reference, 160),
    cashProjectId: input.cashProjectId ? id(input.cashProjectId) : '',
    netCents: cents(input.net || 0), totalCents: cents(input.total || 0),
    withheldCents: cents(input.withheld || 0), feeCents: cents(input.fee || 0),
    exchangeRate: input.currency === 'USD' ? Number(input.exchangeRate) : 1,
    allocations: list(input.allocations).map(row => ({
      projectId: id(row.projectId), collectionName: text(row.collectionName), itemId: id(row.itemId),
      amountCents: cents(row.amount), invoiceId: row.invoiceId ? id(row.invoiceId) : '',
    })),
  };
  if (documentOnly) {
    // These amounts describe the selected work, never an invented fiscal total.
    Object.assign(result, { currency: 'ARS', exchangeRate: 1, totalCents: null, withheldCents: 0, feeCents: 0,
      number: '', issuerName: '', issuerCuit: '', recipientCuit: '', notes: '',
      netCents: result.allocations.reduce((sum, row) => sum + row.amountCents, 0) });
    if (!result.allocations.length) fail('Seleccioná al menos un proyecto.');
  }
  const date = new Date(result.date + 'T12:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result.date) || Number.isNaN(date.getTime())
    || date.toISOString().slice(0, 10) !== result.date) fail('Fecha inválida.');
  if (!(result.exchangeRate > 0 && result.exchangeRate <= 1e6)) fail('Indicá la cotización a pesos.');
  if (result.allocations.length > 30 || new Set(result.allocations.map(key)).size !== result.allocations.length) fail('Elegí hasta 30 gastos, sin repetir filas.');
  if (result.allocations.some(row => !['areaExpenses', 'budgetItems'].includes(row.collectionName) || row.amountCents <= 0)) fail('Aplicación inválida.');
  result.netArsCents = Math.round(result.netCents * result.exchangeRate);
  if (!Number.isSafeInteger(result.netArsCents)) fail('El importe convertido supera el límite permitido.');
  if (intake?.mode === 'new') result.allocations = [{ projectId: intake.projectId, collectionName: intake.collectionName,
    itemId: intake.itemId, amountCents: result.netArsCents, invoiceId: '' }];
  if (input.kind !== 'other') {
    if (!result.allocations.length || result.netArsCents <= 0
      || result.allocations.reduce((sum, row) => sum + row.amountCents, 0) !== result.netArsCents) fail('Las aplicaciones deben sumar exactamente el neto aplicado en pesos.');
    if (!documentOnly && (result.totalCents <= 0 || result.netCents > result.totalCents + (input.kind === 'payment' ? result.withheldCents : 0))) fail('Revisá neto, total y retenciones.');
  }
  if (input.kind === 'invoice' && !documentOnly) {
    if (!result.issuerName || result.issuerCuit.length !== 11 || result.recipientCuit.length !== 11
      || !/^(A|B|C|E|FCE-A|FCE-B) \d{5}-\d{8}$/.test(result.number)) fail('Completá emisor, ambos CUIT y número (ejemplo: C 00001-00000123).');
    if (result.allocations.some(row => row.invoiceId)) fail('Una factura se aplica a gastos, no a otras facturas.');
    result.fiscalKey = createHash('sha256').update([result.issuerCuit, result.recipientCuit, result.number].join('|')).digest('hex');
  }
  if (documentOnly && result.allocations.some(row => row.invoiceId)) fail('El documento se aplica a trabajos, no a facturas.');
  if (input.kind === 'payment') {
    if (!result.payeeName || !result.account || !result.reference || !['transfer', 'cash'].includes(result.method)) fail('Indicá destinatario, cuenta, referencia única y medio del pago.');
    result.paymentKey = createHash('sha256').update([result.account.toUpperCase(), result.reference.toUpperCase()].join('|')).digest('hex');
    if (result.method === 'cash' && (!result.cashProjectId || result.currency !== 'ARS'
      || !result.allocations.some(row => row.projectId === result.cashProjectId))) fail('El efectivo se registra una sola vez en Caja General de un proyecto aplicado, en pesos.');
  }
  if (input.kind === 'other' && !documentOnly && !result.notes) fail('Indicá qué respalda el comprobante.');
  return result;
}

function createProviderFinanceHandler({ db, timestamp, verifyFile, readFile, bucketName, readMetadata, inspectUpload, verifyPaymentReceipt, invoiceStorage, arca, reviewExpenseInvoices, clock=()=>new Date() }) {
  const dashboardTotals = require('./dashboardTotals').createDashboardTotals(db);
  const readProject = createProjectScopedReads({ db, readFile, bucketName, readMetadata, timestamp });
  const { readProductionProviderDirectory } = require('./productionProviderDirectory');
  const editAreaExpense = require('./scopedAreaExpenseEdits').createScopedAreaExpenseEdits({ db, inspectUpload });
  const detachProviderInvite = createDetachProviderInvite({ db, timestamp });
  return async request => {
    if (!request.auth?.uid || !request.auth.token?.email) throw new HttpsError('unauthenticated', 'Iniciá sesión.');
    const user = await db.doc(`users/${request.auth.uid}`).get();
    const input = request.data || {};
    const actor = { uid: request.auth.uid, email: String(request.auth.token.email).trim().toLowerCase() };
    if (['shootCandidates', 'configureShoot', 'shootOptions', 'addShootExpense', 'distributeShootExpense', 'redistributeShootExpense', 'editShootDescription', 'correctShootExpense', 'shootCosts'].includes(input.action)) {
      if (request.auth.token.email_verified !== true) deny();
      return require('./sharedShoot').sharedShoot(db, actor, input);
    }
    if (['productionProviderDirectory', 'productionProviderDetail'].includes(input.action)) {
      if (request.auth.token.email_verified !== true) deny();
      return readProductionProviderDirectory({ db, actor, user: user.data(), input });
    }
    if (['projectSummaries', 'projectAccess', 'projectScopedSnapshot', 'projectScopedAttachment', 'projectAdminAttachment', 'scopedProviderCatalog', 'projectTeamCandidate', 'projectAssignCollaborator', 'projectCreateDocument'].includes(input.action)) {
      if (request.auth.token.email_verified !== true) deny();
      return readProject(actor, input);
    }
    if (['previewDeleteUnpaidAreaExpense', 'deleteUnpaidAreaExpense'].includes(input.action)) {
      if (request.auth.token.email_verified !== true) throw new HttpsError('permission-denied', 'Verificá tu correo.');
      return createDeleteUnpaidAreaExpense({ db, timestamp })(actor, input);
    }
    if (input.action === 'detachProviderInvite') {
      if (request.auth.token.email_verified !== true) deny();
      return detachProviderInvite(actor, input);
    }
    if (input.action === 'reclassifyAreaExpenses') {
      if (request.auth.token.email_verified !== true) throw new HttpsError('permission-denied', 'Verificá tu correo.');
      return require('./areaStructureChange').createAreaStructureChange({ db, timestamp })(actor, input);
    }
    if (['editScopedAreaExpense', 'attachScopedAreaExpenseFile', 'registerScopedAreaExpensePayment', 'scheduleScopedAreaExpenseDates',
      'searchScopedExpenseProviders', 'assignScopedExpenseProvider'].includes(input.action)) {
      if (request.auth.token.email_verified !== true) deny();
      return editAreaExpense(actor, input);
    }
    const admin = actor.email === 'info@granbertafilms.com' || user.data()?.role === 'admin' && require('./teamWorkAccess').hasTeamWorkAccess(user.data());
    if (['previewHistoricalPaymentReconciliation', 'reconcileHistoricalPayment'].includes(input.action)) {
      if (!admin || request.auth.token.email_verified !== true) deny();
      return historicalPaymentReconciliation({ db, actor, input, timestamp, invoiceStorage });
    }
    if (input.action === 'dashboardTotals') {
      if (!admin || request.auth.token.email_verified !== true) deny();
      return dashboardTotals(actor, input);
    }
    if (input.action === 'reviewArcaBeforePayment') {
      if (request.auth.token.email_verified !== true) deny();
      return arca ? arca.beforePayment(actor, input) : { enabled: false };
    }
    if (input.action === 'reviewExistingExpenseInvoices') {
      if (!admin || request.auth.token.email_verified !== true) deny();
      const projectId = id(input.projectId), itemId = id(input.itemId);
      const collectionName = input.collectionName;
      if (!['areaExpenses', 'budgetItems'].includes(collectionName)) fail('Gasto inválido.');
      await projectFinanceAccess({ db, actor, projectId });
      const snapshot = await db.doc(`projects/${projectId}/${collectionName}/${itemId}`).get();
      if (!snapshot.exists) fail('No se encontró el gasto.');
      await reviewExpenseInvoices({ params: { projectId, collectionName, itemId },
        data: { before: snapshot, after: snapshot }, reviewOnly: true });
      return { reviewed: true };
    }
    if (input.action === 'removeExpenseInvoiceFile') {
      if (request.auth.token.email_verified !== true) throw new HttpsError('permission-denied', 'Verificá tu correo.');
      return createRemoveExpenseInvoiceFile({ db, timestamp })(actor, input);
    }
    const assertGeneralCash = () => {
      if (request.auth.token.email_verified !== true || !canAccessGeneralCash(actor.email))
        throw new HttpsError('permission-denied', 'Caja General sólo está habilitada para sus responsables.');
    };
    if (input.action === 'personalCashMovements') {
      if (request.auth.token.email_verified !== true) throw new HttpsError('permission-denied', 'Verificá tu correo.');
      const projectId = id(input.projectId);
      const access = await projectFinanceAccess({ db, actor, projectId });
      const canReadOwnCash = canReadTab(access, 'cajas', 'areas', 'saldos');
      if (access.admin && canAccessGeneralCash(actor.email) && input.includeGeneral === true) {
        const snap = await db.collection(`projects/${projectId}/cashMovements`).limit(2001).get();
        if (snap.size > 2000) fail('La caja requiere revisión por su volumen de movimientos.');
        return { movements: snap.docs.map(row => ({ ...row.data(), id: row.id })) };
      }
      const ledger = db.collection(`projects/${projectId}/cashMovements`);
      // A named recipient must be able to see and acknowledge a pending handover
      // even if their project access doesn't include a financial tab.
      const parts = canReadOwnCash
        ? await Promise.all(['fromUserEmail', 'toUserEmail'].map(field => ledger.where(field, '==', actor.email).limit(2001).get()))
        : [await ledger.where('toUserEmail', '==', actor.email).where('type', '==', 'transferencia').where('status', '==', 'pending').limit(2001).get()];
      const rows = [...new Map(parts.flatMap(part => part.docs).map(row => [row.id, row])).values()];
      if (rows.length > 2000) fail('La caja requiere revisión por su volumen de movimientos.');
      const clientValue = value => value?.toDate ? value.toDate().toISOString() : value instanceof Date ? value.toISOString()
        : Array.isArray(value) ? value.map(clientValue) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, clientValue(entry)])) : value;
      const movements = await Promise.all(rows.filter(row => {
        const value = row.data();
        return canReadPersonalCashMovement(actor.email, value)
          && (canReadOwnCash || value.cashAccount === 'personal' && value.subdelivery === true && value.receiptVersion === 1
            && (!value.toUserId || value.toUserId === actor.uid));
      }).map(async row => {
        const movement = { ...row.data(), id: row.id };
        const item = ['budgetItems', 'areaExpenses'].includes(movement.collectionName) && movement.itemId
          ? (await db.doc(`projects/${projectId}/${movement.collectionName}/${id(movement.itemId)}`).get()).data() : null;
        return scopedCashMovement(access, actor, movement, item);
      }));
      return { movements: movements.filter(Boolean).map(clientValue) };
    }
    if (input.action === 'checkCashLinks') {
      if (request.auth.token.email_verified !== true) throw new HttpsError('permission-denied', 'Verificá tu correo.');
      const projectId = id(input.projectId);
      const access = await projectFinanceAccess({ db, actor, projectId });
      if (!access.admin) throw new HttpsError('permission-denied', 'Sólo administración puede revisar el vínculo financiero.');
      if (input.checkAnyCash === true) return { hasLinkedCash: !(await db.collection(`projects/${projectId}/cashMovements`).limit(1).get()).empty };
      if (!['budgetItems', 'areaExpenses'].includes(input.collectionName) || !Array.isArray(input.itemIds) || !input.itemIds.length || input.itemIds.length > 450) fail('Elegí hasta450 gastos.');
      const items = new Set(input.itemIds.map(id));
      const records = await db.collection(`projects/${projectId}/cashMovements`).where('collectionName', '==', input.collectionName).get();
      return { hasLinkedCash: records.docs.some(row => ['pago', 'reintegro'].includes(row.data().type) && items.has(row.data().itemId)) };
    }
    if (['correctOwnPayment', 'assignOwnPaymentCash', 'removeOwnPaymentCash'].includes(input.action)) {
      if (request.auth.token.email_verified !== true) throw new HttpsError('permission-denied', 'Verificá tu correo.');
      return createOwnPaymentCorrection({ db, timestamp, verifyPaymentReceipt })(actor, input);
    }
    if (input.action === 'cancelOwnPayment') {
      if (request.auth.token.email_verified !== true) throw new HttpsError('permission-denied', 'Verificá tu correo.');
      return require('./ownPaymentCancellation').createOwnPaymentCancellation({ db, timestamp })(actor, input);
    }
    if (input.action === 'projectDocuments') {
      if (request.auth.token.email_verified !== true) throw new HttpsError('permission-denied', 'Verificá tu correo.');
      const projectId = id(input.projectId);
      const access = await projectFinanceAccess({ db, actor, projectId });
      if (!Array.isArray(input.recordIds) || input.recordIds.length > 100) fail('Consultá hasta 100 comprobantes por vez.');
      const ids = [...new Set(input.recordIds.map(id))];
      const records = await Promise.all(ids.map(async recordId => {
        const record = { ...(await db.doc(`providerFinancialRecords/${recordId}`).get()).data(), id: recordId };
        if (record.status !== 'active' || !record.file) return null;
        const allocations = activeRecordAllocations(record).filter(row => row.projectId === projectId);
        const linked = await Promise.all(allocations.map(async row => {
          if (!['areaExpenses', 'budgetItems'].includes(row.collectionName)) return false;
          const expense = (await db.doc(`projects/${projectId}/${row.collectionName}/${id(row.itemId)}`).get()).data();
          return canReadExpense(access, row.collectionName, expense) && linkedAllocation(record, projectId, row.itemId, row.collectionName, expense);
        }));
        if (!linked.some(Boolean)) return null;
        if (!access.globalAdmin && !await canReadRecordOriginal({ db, actor, access, projectId, record })) return null;
        return { id: recordId, kind: record.kind, status: record.status, number: record.number || '',
          distinctExpenseCount: distinctInvoiceExpenseCount(activeRecordAllocations(record)),
          ...(record.kind === 'invoice' ? { issuerName: text(record.issuerName), issuerCuit: text(record.issuerCuit).replace(/\D/g, '') } : {}),
          file: { fileName: record.file.fileName }, allocations: allocations.filter((_, index) => linked[index]).map(row => ({ projectId, collectionName: row.collectionName, itemId: row.itemId })) };
      }));
      return { records: records.filter(Boolean) };
    }
    if (!admin && input.action !== 'download') throw new HttpsError('permission-denied', 'Sólo administradores pueden registrar operaciones compartidas.');
    const recordId = id(input.id);
    const recordRef = db.doc(`providerFinancialRecords/${recordId}`);
    const now = timestamp();
    if (input.action === 'download') {
      const snapshot = await recordRef.get();
      const record = { ...snapshot.data(), id: recordId };
      if (!admin) {
        if (request.auth.token.email_verified !== true) throw new HttpsError('permission-denied', 'Verificá tu correo.');
        const projectId = id(input.projectId), itemId = id(input.itemId), collectionName = input.collectionName;
        if (!['areaExpenses', 'budgetItems'].includes(collectionName)) fail('Gasto inválido.');
        const access = await projectFinanceAccess({ db, actor, projectId });
        const expense = (await db.doc(`projects/${projectId}/${collectionName}/${itemId}`).get()).data();
        if (record.status !== 'active' || !canReadExpense(access, collectionName, expense)
          || !linkedAllocation(record, projectId, itemId, collectionName, expense)) deny();
        if (!await canReadRecordOriginal({ db, actor, access, projectId, record })) deny();
      }
      const file = record.file;
      if (!file || !readFile) fail('El registro no tiene un archivo descargable.');
      return { fileName: file.fileName, contentType: file.contentType, base64: await readFile(file) };
    }
    if (input.action === 'cancel') {
      const reason = text(input.reason, 1000);
      if (!reason) fail('Indicá el motivo de anulación.');
      return db.runTransaction(async tx => {
        const snapshot = await tx.get(recordRef);
        if (!snapshot.exists) fail('No se encontró el registro.');
        const record = snapshot.data();
        if (record.kind === 'payment' && record.method === 'cash') assertGeneralCash();
        if (record.status === 'cancelled') return { id: recordId, status: 'cancelled' };
        if (record.kind === 'invoice' && Object.keys(record.settlements || {}).length) fail('Primero anulá los pagos aplicados a esta factura.');
        const allocations = activeRecordAllocations(record);
        const refs = allocations.map(row => db.doc(`projects/${key(row)}`));
        const rows = await Promise.all(refs.map(ref => tx.get(ref)));
        const invoiceIds = [...new Set(allocations.map(row => row.invoiceId).filter(Boolean))];
        const invoices = await Promise.all(invoiceIds.map(value => tx.get(db.doc(`providerFinancialRecords/${value}`))));
        const projectIds = [...new Set(allocations.map(row => row.projectId))];
        const indices = await Promise.all(projectIds.map(value => tx.get(db.doc(`providerFinanceProjectIndex/${value}`))));
        const cashRef = record.cashProjectId && record.kind === 'payment' && record.method === 'cash'
          ? db.doc(`projects/${record.cashProjectId}/cashMovements/shared-${recordId}`) : null;
        const cash = cashRef ? await tx.get(cashRef) : null;
        rows.forEach((snapshot, index) => {
          if (!snapshot.exists) fail('Un gasto fue eliminado: revisá la operación antes de anular.');
          const row = snapshot.data();
          const field = record.kind === 'invoice' ? 'sharedInvoices' : record.kind === 'other' ? 'sharedReceipts' : 'paymentHistory';
          const values = list(row[field]);
          if (!values.some(value => (record.kind === 'payment' ? value.sharedRecordId : value.id) === recordId)) fail('Una aplicación cambió: no se anuló ninguna fila.');
          const next = values.filter(value => (record.kind === 'payment' ? value.sharedRecordId : value.id) !== recordId);
          const updates = { [field]: next, updatedAt: now };
          if (record.kind !== 'payment' && !next.length) updates[field] = FieldValue.delete();
          if (record.kind === 'payment') {
            const ids = list(row.sharedPaymentIds).filter(value => value !== recordId);
            const protectedPayments = next.filter(payment => payment.sharedRecordId);
            updates.sharedPaymentIds = ids.length ? ids : FieldValue.delete();
            updates.sharedPaymentRecords = protectedPayments.length ? protectedPayments : FieldValue.delete();
            updates.paid = paid({ paymentHistory: next }) >= cents(row.total);
            updates.paymentLocked = true;
          }
          tx.update(refs[index], updates);
          tx.set(db.doc(`projects/${allocations[index].projectId}/activityLog/${recordId}-cancel-${allocations[index].itemId}`), {
            action: 'shared_supplier_record_cancelled', recordId, reason, actor, createdAt: now,
          });
        });
        invoices.forEach(snapshot => {
          if (!snapshot.exists) fail('La factura vinculada ya no existe.');
          const settlements = { ...(snapshot.data().settlements || {}) };
          delete settlements[recordId];
          tx.update(snapshot.ref, { settlements, updatedAt: now });
        });
        if (cashRef) {
          if (!cash.exists || cash.data().sharedRecordId !== recordId) fail('No coincide el movimiento de caja.');
          tx.delete(cashRef);
        }
        indices.forEach(snapshot => {
          const records = { ...(snapshot.data()?.records || {}) }; delete records[recordId];
          tx.set(snapshot.ref, { ...projectIndex(records), updatedAt: now });
        });
        tx.update(recordRef, { status: 'cancelled', cancellation: { reason, actor, at: now }, updatedAt: now });
        return { id: recordId, status: 'cancelled' };
      });
    }
    if (input.action !== 'create') fail('Acción desconocida.');
    const intake = parseAiInvoiceIntake(input, recordId);
    const allowedAiActor = profile => profile?.role === 'admin' && require('./teamWorkAccess').hasTeamWorkAccess(profile)
      && String(profile.email || '').trim().toLowerCase() === actor.email;
    if (intake && (request.auth.token.email_verified !== true || !allowedAiActor(user.data())))
      throw new HttpsError('permission-denied', 'La carga asistida requiere una cuenta de Administración verificada.');
    const record = normalizeRecord(input, intake);
    if (intake) record.intakeSource = 'ai';
    if (record.kind === 'payment' && record.method === 'cash') assertGeneralCash();
    const fingerprint = createHash('sha256').update(JSON.stringify({ ...record,
      ...(intake ? { aiIntake: intake, aiActor: actor } : {}), filePath: input.file?.path || '' })).digest('hex');
    // Uploads are immutable once committed. Only the caller's staging path is accepted.
    const authorizedPayment = record.kind === 'payment' && Boolean(record.thirdPartyAuthorizationId);
    if (authorizedPayment && request.auth.token.email_verified !== true) deny();
    const requiresFileHash = record.documentOnly === true || Boolean(intake) || authorizedPayment;
    const file = input.file ? await verifyFile(record.providerId, recordId, input.file, { hash: requiresFileHash }) : null;
    if (record.kind !== 'payment' && !file) fail('Adjuntá el documento original.');
    if (authorizedPayment && !file) fail('Adjuntá el comprobante de la transferencia.');
    if (requiresFileHash && !/^[a-f0-9]{64}$/.test(file?.sha256 || '')) fail('No se pudo verificar el archivo original.');
    if (record.documentOnly) record.title = file.fileName;
    const documentKeyRef = record.documentOnly ? db.doc(`providerDocumentKeys/${createHash('sha256').update([record.providerId, record.kind, file.sha256].join('|')).digest('hex')}`) : null;
    return db.runTransaction(async tx => {
      if (intake && !allowedAiActor((await tx.get(user.ref)).data()))
        throw new HttpsError('permission-denied', 'La carga asistida requiere una cuenta de Administración verificada.');
      const response = (saved, status) => ({ id: recordId, status, ...(intake ? {
        createdExpense: saved.aiExpenseCreated === true,
        targets: activeRecordAllocations(saved).map(({ projectId, collectionName, itemId }) => ({ projectId, collectionName, itemId })),
      } : {}) });
      const existing = await tx.get(recordRef);
      if (existing.exists) {
        if (existing.data().fingerprint !== fingerprint) fail('El intento anterior tiene otros datos. Actualizá la ficha.');
        return response(existing.data(), existing.data().status);
      }
      const provider = await tx.get(db.doc(`providers/${record.providerId}`));
      if (!provider.exists) fail('No existe el proveedor.');
      if (record.thirdPartyAuthorizationId && provider.data().type !== 'persona') fail('Sólo personas físicas pueden usar autorizaciones de terceros para operaciones nuevas.');
      const declarations = record.thirdPartyAuthorizationId ? declarationRows(await providerDeclarations(db, record.providerId, tx)) : [];
      const authority = declarations.find(row => row.id === record.thirdPartyAuthorizationId);
      if (record.documentOnly && authority) Object.assign(record, { issuerName: text(authority.content?.party?.name), issuerCuit: text(authority.content?.party?.cuit) });
      const today = clock();
      const authorization = record.thirdPartyAuthorizationId ? authorizedParty(record, authority, today, { allowDirectInvoice: authorizedPayment }) : null;
      if (authorization) {
        const latest = latestThirdPartyByWork(declarations);
        if (record.allocations.some(row => effectiveThirdParty(latest, key(row), today)?.id !== record.thirdPartyAuthorizationId))
          fail('La autorización elegida ya no está vigente para todos los gastos. Actualizá la ficha y revisá quién factura y cobra.');
      }
      const previousDocument = documentKeyRef ? await tx.get(documentKeyRef) : null;
      if (previousDocument?.exists) {
        const original = await tx.get(db.doc(`providerFinancialRecords/${previousDocument.data().recordId}`));
        if (original.data()?.status !== 'cancelled') fail('Este archivo ya está cargado. Buscalo en la ficha antes de volver a cargarlo.');
      }
      const fiscalRef = record.fiscalKey ? db.doc(`providerFiscalKeys/${record.fiscalKey}`) : null;
      const fiscal = fiscalRef ? await tx.get(fiscalRef) : null;
      if (fiscal?.exists) {
        const original = await tx.get(db.doc(`providerFinancialRecords/${fiscal.data().recordId}`));
        if (original.data()?.status !== 'cancelled') fail('Esta factura ya está registrada. Buscala en la ficha antes de volver a cargarla.');
      }
      const directFiscalRef = fiscalRef ? db.doc(`expenseInvoicePdfApplications/${record.fiscalKey}`) : null;
      if (directFiscalRef && (await tx.get(directFiscalRef)).data()?.usedForPayment === true) fail('Esta factura ya está vinculada como original de un gasto.');
      const receiptKeyRef = authorizedPayment ? db.doc(`providerPaymentKeys/receipt-${file.sha256}`) : null;
      if (receiptKeyRef) {
        const priorReceipt = (await tx.get(receiptKeyRef)).data();
        if (priorReceipt?.historicalReconciliationId) fail('Este comprobante ya se usó en una conciliación histórica.');
        if (priorReceipt && (await tx.get(db.doc(`providerFinancialRecords/${priorReceipt.recordId}`))).data()?.status !== 'cancelled')
          fail('Este comprobante de pago ya está registrado.');
      }
      const paymentKeyRef = record.paymentKey ? db.doc(`providerPaymentKeys/${record.paymentKey}`) : null;
      const previousPayment = paymentKeyRef ? await tx.get(paymentKeyRef) : null;
      if (previousPayment?.exists) {
        const original = await tx.get(db.doc(`providerFinancialRecords/${previousPayment.data().recordId}`));
        if (original.data()?.status !== 'cancelled') fail('Esta referencia de pago ya está registrada en esa cuenta.');
      }
      const projectIds = [...new Set(record.allocations.map(row => row.projectId))];
      const projects = await Promise.all(projectIds.map(value => tx.get(db.doc(`projects/${value}`))));
      const indices = await Promise.all(projectIds.map(value => tx.get(db.doc(`providerFinanceProjectIndex/${value}`))));
      const projectMap = new Map(projects.map(snapshot => [snapshot.id, snapshot.data()]));
      const planned = intake?.mode === 'new' ? await resolveAiInvoiceExpense({ tx, root: projects[0].ref,
        project: projects[0].data(), record, intake, provider: provider.data(), actor, now }) : null;
      const requestedAllocations = record.allocations;
      const refs = requestedAllocations.map(row => db.doc(`projects/${key(row)}`));
      const rows = planned ? [] : await Promise.all(refs.map(ref => tx.get(ref)));
      const invoiceIds = [...new Set(requestedAllocations.map(row => row.invoiceId).filter(Boolean))];
      const invoices = await Promise.all(invoiceIds.map(value => tx.get(db.doc(`providerFinancialRecords/${value}`))));
      const invoiceMap = new Map(invoices.map(snapshot => [snapshot.id, snapshot.data()]));
      const allocations = requestedAllocations.map((allocation, index) => {
        const expense = planned?.expense || rows[index]?.data(), project = projectMap.get(allocation.projectId);
        if (!expense || !project || expense.providerId !== record.providerId) fail('El proveedor o el gasto cambió. Volvé a cargar la ficha.');
        if (isInternalBudgetEstimate(expense)) fail('Esta fila es una estimación interna de presupuesto; no admite facturas ni pagos a proveedor.');
        if (expense.thirdPartyPayoutRequired && ['invoice', 'payment'].includes(record.kind) && !authorization) fail('Este trabajo requiere la declaración firmada y vigente del tercero y su cuenta de cobro.');
        const active = list(planned?.projectPatch?.activeAreas || project.activeAreas).includes(expense.area);
        if ((allocation.collectionName === 'areaExpenses') !== active) fail('El gasto ya no pertenece a la gestión activa del proyecto.');
        if (allocation.amountCents > cents(expense.total)) fail('La aplicación supera el costo del gasto.');
        if (record.kind === 'payment' && allocation.amountCents + paid(expense) > cents(expense.total)) fail('El pago supera el saldo actual de un gasto.');
        if (record.kind === 'invoice' && allocation.amountCents + list(expense.sharedInvoices).reduce((sum, item) => sum + item.amountCents, 0) > cents(expense.total)) fail('Este gasto ya tiene facturas compartidas por ese importe.');
        if (record.documentOnly && record.kind === 'invoice' && allocation.amountCents !== cents(expense.total) - list(expense.sharedInvoices).reduce((sum, item) => sum + item.amountCents, 0)) fail('Cambió el saldo pendiente de facturar. Actualizá la selección de proyectos.');
        if (record.kind === 'invoice' && (expense.invoice?.url || expense.invoice?.path || list(expense.invoices).some(invoice => invoice.url || invoice.path))) fail('Este gasto tiene una factura anterior. Revisá y retirala antes de reemplazarla por una compartida.');
        if (allocation.invoiceId) {
          const invoice = invoiceMap.get(allocation.invoiceId);
          const original = activeRecordAllocations(invoice).find(row => key(row) === key(allocation));
          const settled = Object.values(invoice?.settlements || {}).flat().filter(row => key(row) === key(allocation)).reduce((sum, row) => sum + row.amountCents, 0);
          if (record.kind !== 'payment' || invoice?.kind !== 'invoice' || invoice.providerId !== record.providerId
            || invoice.status !== 'active' || !original || settled + allocation.amountCents > original.amountCents) fail('La aplicación supera el saldo de la factura vinculada.');
          if (authorization && invoice.issuerCuit !== authorization.party.cuit) fail('La factura vinculada no fue emitida por el titular de la cuenta autorizada.');
          const invoicedAuthorizationId = invoice.thirdPartyAuthorizationId || invoice.thirdPartyAuthorization?.declarationId;
          if (authorization && invoicedAuthorizationId) {
            const invoicedParty = invoice.thirdPartyAuthorization?.party
              || declarations.find(row => row.id === invoicedAuthorizationId)?.content?.party;
            if (!invoicedParty || invoicedParty.cuit !== authorization.party.cuit
              || text(invoicedParty.cbu || invoicedParty.alias).toLowerCase() !== text(authorization.party.cbu || authorization.party.alias).toLowerCase())
              fail('La factura se registró con otra cuenta autorizada. Revisá la factura y su declaración antes de registrar el pago.');
          }
        }
        return { ...allocation, area: text(expense.area), projectName: text(project.name), projectCode: text(project.projectCode), description: text(expense.description) };
      });
      let directInvoice;
      if (authorizedPayment && allocations.some(row => !row.invoiceId)) {
        if (allocations.length !== 1) fail('Para usar la factura adjunta, registrá el pago de esa fila por separado.');
        const expense = rows[0].data();
        const allocation = allocations[0];
        directInvoice = await readDirectPaymentInvoice({ db, tx, expense, allocation, authorization,
          invoiceStorage, priorPaidCents: paid(expense) });
        allocation.directInvoice = directInvoice.evidence;
      }
      if (directInvoice) tx.set(directInvoice.sourceRef, { workKey: key(allocations[0]),
        invoiceId: directInvoice.evidence.id, path: directInvoice.evidence.path,
        generation: directInvoice.evidence.generation, usedForPayment: true, updatedAt: now }, { merge: true });
      allocations.forEach((allocation, index) => {
        const expense = planned?.expense || rows[index].data();
        const updates = { updatedAt: now };
        if (record.kind === 'payment') {
          const payment = {
            id: `shared-${recordId}`, sharedRecordId: recordId, ...(authorization?{thirdPartyAuthorizationId:record.thirdPartyAuthorizationId}:{}), amount: allocation.amountCents / 100,
            ...(allocation.directInvoice ? { directInvoicePath: allocation.directInvoice.path } : {}),
            date: record.date, detail: `${record.notes || 'Pago compartido'} · Destinatario: ${record.payeeName}`,
            method: 'otro', type: 'partial', createdBy: actor.uid, createdByEmail: actor.email,
          };
          updates.paymentHistory = [...list(expense.paymentHistory), payment];
          updates.paymentLocked = true;
          updates.paymentAuthorIds = [...list(expense.paymentAuthorIds), actor.uid];
          updates.sharedPaymentIds = [...list(expense.sharedPaymentIds), recordId];
          updates.sharedPaymentRecords = updates.paymentHistory.filter(entry => entry.sharedRecordId);
          updates.paid = paid({ paymentHistory: updates.paymentHistory }) >= cents(expense.total);
        } else {
          const field = record.kind === 'invoice' ? 'sharedInvoices' : 'sharedReceipts';
          updates[field] = [...list(expense[field]), { id: recordId, amountCents: allocation.amountCents, number: record.number, title: record.documentOnly ? file.fileName : record.notes || record.number, issuerName: record.issuerName, issuerCuit: record.issuerCuit,
            ...(authorization ? { thirdPartyAuthorizationId: record.thirdPartyAuthorizationId, payeeAccount: authorization.party.cbu || authorization.party.alias } : {}) }];
        }
        if (planned?.expense) tx.create(planned.ref, { ...expense, ...updates });
        else tx.update(refs[index], updates);
        tx.set(db.doc(`projects/${allocation.projectId}/activityLog/${recordId}-${allocation.itemId}`), {
          action: 'shared_supplier_record_created', recordId, kind: record.kind, itemId: allocation.itemId,
          collectionName: allocation.collectionName, amount: allocation.amountCents / 100, actor, createdAt: now,
          ...(intake ? { intakeSource: 'ai', aiExpenseCreated: Boolean(planned?.expense) } : {}),
        });
      });
      if (planned?.projectPatch) {
        tx.update(projects[0].ref, planned.projectPatch);
        for (const lead of planned.grants) tx.update(lead.ref, {
          allowedCategories: [...list(lead.data().allowedCategories), planned.expense.area], updatedAt: now,
        });
      }
      invoices.forEach(snapshot => tx.update(snapshot.ref, {
        settlements: { ...(snapshot.data().settlements || {}), [recordId]: allocations.filter(row => row.invoiceId === snapshot.id) }, updatedAt: now,
      }));
      if (record.kind === 'payment' && record.method === 'cash') {
        tx.create(db.doc(`projects/${record.cashProjectId}/cashMovements/shared-${recordId}`), {
          sharedRecordId: recordId, type: 'pago', cashAccount: 'general',
          amount: (record.totalCents + record.feeCents) / 100, date: record.date,
          description: `Pago compartido a ${record.payeeName}`, notes: record.notes,
          fromUserEmail: actor.email, fromUserName: actor.email, createdBy: actor.uid, createdByEmail: actor.email, createdAt: now,
        });
      }
      const saved = { ...record, ...(authorization?{thirdPartyAuthorization:authorization}:{}), allocations, file, fingerprint,
        ...(intake ? { aiExpenseCreated: Boolean(planned?.expense) } : {}),
        status: 'active', settlements: {}, createdBy: actor, createdAt: now, updatedAt: now };
      tx.create(recordRef, saved);
      tx.set(db.doc(`providerFinanceProviderIndex/${record.providerId}`), { updatedAt: now });
      indices.forEach(snapshot => tx.set(snapshot.ref, {
        ...projectIndex({ ...(snapshot.data()?.records || {}), [recordId]: allocations.filter(row => row.projectId === snapshot.id).map(row => ({ area: row.area, collectionName: row.collectionName })) }), updatedAt: now,
      }));
      if (fiscalRef) tx.set(fiscalRef, { recordId, previousRecordId: fiscal?.data()?.recordId || '', createdAt: now });
      if (receiptKeyRef) tx.set(receiptKeyRef, { recordId, createdAt: now });
      if (paymentKeyRef) tx.set(paymentKeyRef, { recordId, previousRecordId: previousPayment?.data()?.recordId || '', createdAt: now });
      if (documentKeyRef) tx.set(documentKeyRef, { recordId, previousRecordId: previousDocument?.data()?.recordId || '', createdAt: now });
      return response(saved, 'active');
    });
  };
}
module.exports = { normalizeRecord, createProviderFinanceHandler };
