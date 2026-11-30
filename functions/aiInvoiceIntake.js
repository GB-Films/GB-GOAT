const { fail, hash, list } = require('./providerPortalModel');
const { isInternalBudgetEstimate } = require('./internalBudgetEstimate');
const { providerName } = require('./scopedProviderPicker');
const { identifiers } = require('./providerRegistration');
const { HttpsError } = require('firebase-functions/v2/https');

const REVIEW_AREA = 'Facturas IA por revisar';
const COLLECTIONS = ['areaExpenses', 'budgetItems'];
const normalized = value => String(value || '').normalize('NFD').replace(/\p{M}/gu, '').trim().replace(/\s+/g, ' ').toLowerCase();

function parseAiInvoiceIntake(input, recordId) {
  if (input.aiIntake === undefined) return null;
  const intake = input.aiIntake;
  if (input.kind !== 'invoice' || input.documentOnly === true || !intake || typeof intake !== 'object' || Array.isArray(intake))
    fail('La carga asistida requiere una factura con datos fiscales.');
  if (intake.mode === 'existing' && Object.keys(intake).length === 1) return { mode: 'existing' };
  if (intake.mode !== 'new' || Object.keys(intake).some(key => !['mode', 'projectId', 'description', 'reviewedCandidates'].includes(key))
    || typeof intake.projectId !== 'string' || !/^[\w-]{1,160}$/.test(intake.projectId)
    || typeof intake.description !== 'string' || !intake.description.trim() || intake.description.trim().length > 2000
    || intake.reviewedCandidates !== undefined && (typeof intake.reviewedCandidates !== 'string' || !/^[a-f0-9]{64}$/.test(intake.reviewedCandidates))
    || input.allocations != null && (!Array.isArray(input.allocations) || input.allocations.length) || input.thirdPartyAuthorizationId)
    fail('Indicá un proyecto y un concepto para el gasto nuevo, o elegí los gastos existentes.');
  const projectId = intake.projectId;
  return { mode: 'new', projectId, recordId, description: intake.description.trim(), reviewedCandidates: intake.reviewedCandidates || '',
    collectionName: 'areaExpenses', itemId: 'ai-invoice-' + hash({ projectId, recordId }) };
}

function defaultInvoiceReviewAreas(project, role, categories) {
  return project?.aiInvoiceReviewEnabled === true && role === 'jefe_produccion'
    && list(project.activeAreas).includes(REVIEW_AREA) && !categories.includes(REVIEW_AREA)
    ? [...categories, REVIEW_AREA] : categories;
}

async function resolveAiInvoiceExpense({ tx, root, project, record, intake, provider, actor, now }) {
  if (!project) fail('El proyecto elegido para la factura no existe.');
  const known = await Promise.all(COLLECTIONS.map(name => tx.get(root.collection(name).where('providerId', '==', record.providerId).limit(501))));
  if (known.some(snapshot => snapshot.size > 500)) fail('El proveedor tiene demasiados gastos en este proyecto. Elegí la fila existente antes de cargar la factura.');
  const candidates = known.flatMap((snapshot, index) => snapshot.docs
    .filter(row => {
      const expense = row.data();
      return !isInternalBudgetEstimate(expense) && list(project.activeAreas).includes(expense.area) === (index === 0)
        && (normalized(expense.description) === normalized(intake.description)
          || typeof expense.total === 'number' && Math.round(expense.total * 100) === record.netArsCents);
    })
    .map(row => {
      const expense = row.data();
      return {
        itemId: row.id, collectionName: COLLECTIONS[index], area: expense.area, description: String(expense.description || '').slice(0, 240),
        total: Number(expense.total) || 0, paid: expense.paid === true,
        invoiceCount: list(expense.sharedInvoices).length + Math.max(list(expense.invoices).length, expense.invoice ? 1 : 0),
        version: row.updateTime ? [row.updateTime.seconds, row.updateTime.nanoseconds] : [],
      };
    })).sort((a, b) => `${a.collectionName}/${a.itemId}`.localeCompare(`${b.collectionName}/${b.itemId}`));
  // Similar amounts and descriptions recur. Only the operator can confirm
  // the same work when a row does not carry a reliable invoice period.
  const candidateReview = candidates.length ? hash({ projectId: intake.projectId, recordId: intake.recordId, providerId: record.providerId,
    fiscalKey: record.fiscalKey, description: intake.description, candidates }) : '';
  if (candidateReview !== intake.reviewedCandidates)
    throw new HttpsError('failed-precondition', candidates.length
      ? 'Hay gastos del proveedor con el mismo concepto o importe. Elegí el gasto respaldado o confirmá que corresponde a un gasto distinto.'
      : 'Los gastos a revisar cambiaron. Volvé a comprobar la factura antes de crear el gasto.', {
      reason: 'AI_INVOICE_REVIEW_CANDIDATES', candidateReview, candidateCount: candidates.length,
      candidates: candidates.slice(0, 20).map(({ version, ...candidate }) => candidate),
    });

  const ref = root.collection('areaExpenses').doc(intake.itemId);
  if ((await tx.get(ref)).exists) fail('El identificador del gasto ya está en uso. Revisá la factura antes de reintentar.');
  const providerCuit = identifiers(provider).cuit;
  if (providerCuit && providerCuit !== record.issuerCuit)
    fail('El CUIT emisor no coincide con el proveedor. Si factura otra persona, elegí el gasto y su autorización vigente.');
  const name = providerName(provider) || String(provider.businessName || '').trim().slice(0, 300);
  if (!name) fail('Completá el nombre de la ficha del proveedor antes de crear el gasto.');
  const alreadyEnabled = project.aiInvoiceReviewEnabled === true;
  const active = list(project.activeAreas).includes(REVIEW_AREA), registered = list(project.categories).includes(REVIEW_AREA);
  let grants = [];
  if (!alreadyEnabled) {
    const [areas, budget, leads] = await Promise.all([
      ...COLLECTIONS.map(collection => tx.get(root.collection(collection).where('area', '==', REVIEW_AREA).limit(1))),
      tx.get(root.collection('collaborators').where('role', '==', 'jefe_produccion').limit(301)),
    ]);
    if (active || registered || !areas.empty || !budget.empty)
      fail('Ya hay una categoría con el nombre reservado «Facturas IA por revisar». Administración debe revisar su contenido y sus permisos.');
    if (leads.size > 300) fail('El proyecto tiene demasiados permisos para habilitar esta categoría de una vez.');
    grants = leads.docs.filter(row => !list(row.data().allowedCategories).includes(REVIEW_AREA));
  } else if (active !== registered) {
    fail('La categoría «Facturas IA por revisar» quedó inconsistente. Pedile a Administración que la revise.');
  }
  const revision = (Number(project.budgetRevision) || 0) + 1;
  if (!Number.isSafeInteger(revision) || revision < 1) fail('La estructura del proyecto requiere revisión.');
  const projectPatch = {
    ...(!registered ? { categories: [...list(project.categories), REVIEW_AREA] } : {}),
    ...(!active ? { activeAreas: [...list(project.activeAreas), REVIEW_AREA] } : {}),
    ...(!alreadyEnabled ? { aiInvoiceReviewEnabled: true } : {}),
    budgetRevision: revision, updatedAt: now,
  };
  const amount = record.netArsCents / 100;
  const expense = {
    projectId: intake.projectId, area: REVIEW_AREA, subcategory: '', description: intake.description, unit: 'global',
    providerId: record.providerId, providerName: name, quantity: 1, unitPrice: amount, total: amount,
    order: Date.now(), areaStructureRevision: revision, paid: false, paymentHistory: [], paymentAuthorIds: [], paymentLocked: false,
    invoiceIntakeSource: 'ai', invoiceIntakeRecordId: intake.recordId,
    createdBy: actor.uid, createdByEmail: actor.email, createdAt: now, updatedAt: now,
  };
  return { ref, expense, projectPatch, grants };
}

module.exports = { REVIEW_AREA, parseAiInvoiceIntake, resolveAiInvoiceExpense, defaultInvoiceReviewAreas };
