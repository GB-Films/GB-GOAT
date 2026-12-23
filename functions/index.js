const { setGlobalOptions } = require('firebase-functions/v2');
const { HttpsError, onCall, onRequest } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const { defineString, defineBoolean } = require('firebase-functions/params');
const { onDocumentWritten } = require('firebase-functions/v2/firestore');
const { syncGoatProject } = require('./baniProjectSync');
const { createImportHandler } = require('./crmProjectImport');
const admin = require('firebase-admin');
const { createControlTotalHandler } = require('./controlTotalSync');
const { createProviderFinanceHandler } = require('./providerFinance');

setGlobalOptions({ region: 'us-central1', maxInstances: 5, memory: '256MiB' });
admin.initializeApp();

const db = admin.firestore();
const { processChange } = require('./projectChanges');
const cleanupExpenseAttachments = defineBoolean('GOAT_EXPENSE_CLEANUP', { default: false });
exports.projectViewChanged = onDocumentWritten({
  document: 'projects/{projectId}/{collectionName}/{itemId}', database: '(default)', retry: true,
}, event => processChange({
  db, bucket: admin.storage().bucket(), timestamp: () => admin.firestore.FieldValue.serverTimestamp(),
  cleanupEnabled: cleanupExpenseAttachments.value(), scope: event.params, before: event.data?.before.data(), after: event.data?.after.data(), eventTime: event.time,
}));
exports.projectHeaderChanged = onDocumentWritten({
  document: 'projects/{projectId}', database: '(default)', retry: true,
}, async event => {
  const ref = db.doc('projectViewSignals/' + event.params.projectId);
  if ((await db.doc('projects/' + event.params.projectId).get()).exists)
    await ref.set({ changedAt: admin.firestore.FieldValue.serverTimestamp() });
  else await ref.delete();
});
const invoiceStorage = {
  inspectFile: async path => {
    try {
      return (await admin.storage().bucket().file(path).getMetadata())[0];
    } catch (error) {
      if (Number(error.code) === 404) return null;
      throw error;
    }
  },
  downloadFile: async (path, generation) => {
    try {
      return (await admin.storage().bucket().file(path, { generation }).download())[0];
    } catch (error) {
      if (Number(error.code) === 404) return null;
      throw error;
    }
  },
};
// Activation requires a reviewed server-side WSAA ticket provider. No automatic
// secret discovery, public endpoint, or scheduled execution without it.
const enableArca = process.env.GOAT_ARCA_ENABLED === 'true';
const { createArcaReview } = require('./arcaReview');
const arca = createArcaReview({ db, enabled: enableArca });
if (enableArca) {
  const cert = defineSecret('GOAT_ARCA_WSAA_CERT_PEM');
  const key = defineSecret('GOAT_ARCA_WSAA_KEY_PEM');
  const getTicket = require('./arcaWsaa').createWsaa({
    material: () => ({ certificatePem: cert.value(), keyPem: key.value() }),
  });
  const client = require('./arcaSoap').createArcaClient({ getTicket });
  const bridge = require('./arcaPrivate');
  exports.verifyArcaFiscal = onRequest({
    serviceAccount: bridge.identity, invoker: [bridge.caller],
    secrets: [cert, key], timeoutSeconds: 45, maxInstances: 1, concurrency: 4,
  }, bridge.handler(client));
  const worker = createArcaReview({ db, client: bridge.remote, storage: invoiceStorage });
  exports.reviewArcaBatch = require('firebase-functions/v2/scheduler').onSchedule({
    schedule: 'every 5 minutes', timeoutSeconds: 150, memory: '512MiB', maxInstances: 1, concurrency: 1,
    serviceAccount: bridge.caller,
  }, async () => { await worker.batch(); });
}

exports.createCashSubdelivery = require('./cashSubdeliveryEntrypoint').createCashSubdelivery;
exports.manageProviderFinance = onCall({ timeoutSeconds: 60, maxInstances: 2 }, createProviderFinanceHandler({
  db,
  invoiceStorage,
  arca,
  reviewExpenseInvoices: reviewAndQueue,
  timestamp: () => admin.firestore.FieldValue.serverTimestamp(),
  bucketName: () => admin.storage().bucket().name,
  readMetadata: async path => (await admin.storage().bucket().file(path).getMetadata())[0].metadata,
  inspectUpload: async path => {
    try {
      return (await admin.storage().bucket().file(path).getMetadata())[0];
    } catch (error) {
      if (Number(error.code) === 404) throw new HttpsError('failed-precondition', 'No se encontró el comprobante cargado.');
      throw error;
    }
  },
  verifyPaymentReceipt: (...args) => require('./paymentReceiptVerification').createPaymentReceiptVerifier(admin.storage().bucket())(...args),
  verifyFile: async (providerId, recordId, input, options = {}) => {
    const prefix = `providerFinance/${providerId}/${recordId}/`;
    if (typeof input.path !== 'string' || !input.path.startsWith(prefix)
      || input.path.slice(prefix.length).includes('/')) throw new HttpsError('invalid-argument', 'Ruta de archivo inválida.');
    const [metadata] = await admin.storage().bucket().file(input.path).getMetadata();
    if (!['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(metadata.contentType)
      || Number(metadata.size) <= 0 || Number(metadata.size) > 2 * 1024 * 1024) throw new HttpsError('invalid-argument', 'El documento debe ser PDF o imagen de hasta 2 MB.');
    // Compute the digest on the server; upload metadata is client supplied.
    let digest = {};
    if (options.hash) {
      const [bytes] = await admin.storage().bucket().file(input.path).download();
      digest = { sha256: require('node:crypto').createHash('sha256').update(bytes).digest('hex') };
    }
    return { path: input.path, fileName: input.path.slice(prefix.length), contentType: metadata.contentType, size: Number(metadata.size), ...digest };
  },
  readFile: async file => {
    const source = admin.storage().bucket().file(file.path);
    const [metadata] = await source.getMetadata();
    const limit = file.projectAttachment ? 10 : 2;
    if (Number(metadata.size) > limit * 1024 * 1024) throw new HttpsError('failed-precondition', 'El documento supera el tamaño permitido.');
    if (file.projectAttachment && !['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(metadata.contentType))
      throw new HttpsError('failed-precondition', 'El comprobante tiene un tipo de archivo no admitido.');
    const [bytes] = await source.download();
    const base64 = bytes.toString('base64');
    return file.projectAttachment ? { base64, contentType: metadata.contentType, fileName: file.path.split('/').pop() } : base64;
  },
}));
// On-demand only. Server-only state uses collections denied to browser SDKs by default.
// A fresh user Sheets grant is checked against the verified Firebase administrator.
exports.updateProjectControlTotal = onCall({
  region: 'us-central1', timeoutSeconds: 120, maxInstances: 2, concurrency: 10,
}, createControlTotalHandler({ db }));
exports.importCrmProject = onRequest({
  region: 'us-central1',
  // Keep the caller declarative: 'private' clears manually added invokers on
  // the next Firebase deployment, silently breaking the CRM delivery queue.
  invoker: ['crm-goat-caller@gb-goat.iam.gserviceaccount.com'],
  serviceAccount: 'crm-project-import@gb-goat.iam.gserviceaccount.com',
  maxInstances: 2,
  minInstances: 0,
  concurrency: 4,
  timeoutSeconds: 30,
  memory: '256MiB',
  cpu: 1,
}, createImportHandler({ db, timestamp: () => admin.firestore.FieldValue.serverTimestamp() }));

const checkExpenseInvoice = require('./expenseInvoiceCheck').createExpenseInvoiceCheck({
  db,
  timestamp: () => admin.firestore.FieldValue.serverTimestamp(),
  ...invoiceStorage,
});
exports.reviewDeclarationInvoices = onDocumentWritten({
  document: 'providerPortalDeclarations/{declarationId}', database: '(default)',
  timeoutSeconds: 540, memory: '1GiB', concurrency: 1, maxInstances: 2, retry: true,
}, require('./declarationInvoiceReview').createDeclarationInvoiceReview(db, checkExpenseInvoice));

async function reviewAndQueue(event) {
  await checkExpenseInvoice(event);
  await arca.changed(event);
}
function reviewExpenseInvoices(collectionName) {
  return onDocumentWritten({
    document: 'projects/{projectId}/' + collectionName + '/{itemId}', database: '(default)',
    timeoutSeconds: 120, memory: '512MiB', concurrency: 2, maxInstances: 2, retry: true,
  }, event => reviewAndQueue({ data: event.data, params: { ...event.params, collectionName } }));
}
exports.reviewAreaExpenseInvoice = reviewExpenseInvoices('areaExpenses');
exports.reviewBudgetItemInvoice = reviewExpenseInvoices('budgetItems');

const baniProjectId = defineString('BANI_PROJECT_ID', { default: 'gran-berta-films' });
const baniDatabaseId = defineString('BANI_DATABASE_ID', { default: 'ai-studio-1ef504c9-77ed-4378-b361-4b3659b5d837' });
const baniOwnerUid = defineString('BANI_OWNER_UID');
let baniDb;

exports.syncProjectToBani = onDocumentWritten({
  document: 'projects/{projectId}',
  database: '(default)',
  region: 'us-central1',
  serviceAccount: 'bani-project-sync@gb-goat.iam.gserviceaccount.com',
  retry: true,
}, async event => {
  if (!event.data?.after.exists) return;
  if (!baniDb) {
    const app = admin.initializeApp({ projectId: baniProjectId.value() }, 'bani-project-sync');
    baniDb = require('firebase-admin/firestore').getFirestore(app, baniDatabaseId.value());
  }
  const result = await syncGoatProject({ sourceDb: db, targetDb: baniDb, ownerUid: baniOwnerUid.value(), projectId: event.params.projectId });
  console.info('BANI project sync', result);
});

const deepseekApiKey = defineSecret('DEEPSEEK_API_KEY');

const DEEPSEEK_BASE_URL = 'https://api.deepseek.com/v1';
const { assistantModelConfig, assistantRequestBody, assistantResponseMessage } = require('./assistantProtocol');
const assistantConfig = assistantModelConfig();
const DEFAULT_MODEL = assistantConfig.model;
const REASONING_EFFORT = assistantConfig.effort;
const DAILY_MESSAGE_LIMIT = Math.max(1, Number(process.env.ASSISTANT_DAILY_LIMIT) || 300);
const MAX_MESSAGES = 40;
const MAX_MESSAGE_CHARS = 120_000;
const MAX_TOOLS = Math.max(1, Number(process.env.ASSISTANT_MAX_TOOLS) || 64);
const MAX_PAYLOAD_BYTES = 400_000;
const REQUEST_TIMEOUT_MS = 90_000;

const todayKey = () => new Date().toISOString().slice(0, 10);

// Cuota diaria por usuario para proteger los créditos de DeepSeek. Se guarda en
// Firestore con el Admin SDK, así el cliente no puede alterarla.
const assertWithinDailyQuota = async (uid) => {
  const usageRef = db.collection('assistantUsage').doc(uid);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(usageRef);
    const data = snapshot.data() || {};
    const date = todayKey();
    const usedToday = data.date === date ? Number(data.count) || 0 : 0;
    if (usedToday >= DAILY_MESSAGE_LIMIT) {
      throw new HttpsError('resource-exhausted', 'Se alcanzó el límite diario de consultas del asistente. Probá mañana o pedile a un administrador que lo amplíe.');
    }
    transaction.set(usageRef, {
      date,
      count: usedToday + 1,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
  });
};

const validatePayload = (data) => {
  const messages = Array.isArray(data?.messages) ? data.messages : null;
  if (!messages || messages.length === 0) {
    throw new HttpsError('invalid-argument', 'Falta la conversación para el asistente.');
  }
  if (messages.length > MAX_MESSAGES) {
    throw new HttpsError('invalid-argument', `La conversación supera el máximo de ${MAX_MESSAGES} mensajes.`);
  }
  const tools = Array.isArray(data?.tools) ? data.tools : [];
  if (tools.length > MAX_TOOLS) {
    throw new HttpsError('invalid-argument', `El asistente no puede recibir más de ${MAX_TOOLS} herramientas.`);
  }
  const size = Buffer.byteLength(JSON.stringify({ messages, tools }), 'utf8');
  if (size > MAX_PAYLOAD_BYTES) {
    throw new HttpsError('invalid-argument', 'La consulta es demasiado grande. Probá con una pregunta más corta.');
  }
  return messages.map((message) => {
    const role = ['system', 'user', 'assistant', 'tool'].includes(message?.role) ? message.role : 'user';
    const content = typeof message?.content === 'string' ? message.content.slice(0, MAX_MESSAGE_CHARS) : '';
    return {
      ...message,
      role,
      content,
    };
  });
};

const mapDeepSeekError = (status, payload) => {
  const detail = String(payload?.error?.message || payload?.message || '').slice(0, 300);
  if (status === 401 || status === 403) {
    return new HttpsError('failed-precondition', `La clave de DeepSeek no autoriza la consulta. Revisá el secreto DEEPSEEK_API_KEY.${detail ? ` (${detail})` : ''}`);
  }
  if (status === 429) {
    return new HttpsError('resource-exhausted', `DeepSeek está limitando las consultas en este momento.${detail ? ` (${detail})` : ''}`);
  }
  if (status === 400 || status === 422) {
    return new HttpsError('invalid-argument', `DeepSeek rechazó la consulta.${detail ? ` (${detail})` : ''}`);
  }
  if (status >= 500) {
    return new HttpsError('unavailable', `DeepSeek no está respondiendo bien ahora.${detail ? ` (${detail})` : ''}`);
  }
  return new HttpsError('internal', `No se pudo completar la consulta al asistente.${detail ? ` (${detail})` : ''}`);
};

exports.assistantChat = onCall(
  {
    secrets: [deepseekApiKey],
    cors: true,
    timeoutSeconds: 120,
    memory: '256MiB',
  },
  async (request) => {
    try {
      if (!request.auth) {
        throw new HttpsError('unauthenticated', 'Iniciá sesión para usar el asistente.');
      }
      const profile = (await db.doc(`users/${request.auth.uid}`).get()).data();
      if (request.auth.token?.email_verified !== true || !require('./teamWorkAccess').hasTeamWorkAccess(profile))
        throw new HttpsError('permission-denied', 'Completá tu acceso al equipo antes de usar el asistente.');

    const messages = validatePayload(request.data);
    const tools = Array.isArray(request.data?.tools) ? request.data.tools : [];
    await assertWithinDailyQuota(request.auth.uid);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let response;
    try {
      response = await fetch(`${DEEPSEEK_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deepseekApiKey.value()}`,
        },
        body: JSON.stringify(assistantRequestBody(messages, tools, assistantConfig)),
        signal: controller.signal,
      });
    } catch (error) {
      throw new HttpsError('unavailable', `No se pudo contactar a DeepSeek: ${error?.message || 'error de red'}`);
    } finally {
      clearTimeout(timeout);
    }

    let payload = null;
    try {
      payload = await response.json();
    } catch (error) {
      payload = null;
    }

    if (!response.ok) {
      console.error('DeepSeek respondió con error', { status: response.status, code: payload?.error?.code });
      throw mapDeepSeekError(response.status, payload);
    }

    const message = payload?.choices?.[0]?.message;
    if (payload?.choices?.[0]?.finish_reason === 'length') {
      throw new HttpsError('resource-exhausted', 'La respuesta quedó incompleta por su tamaño. Pedí un grupo más chico o una tarea por vez.');
    }
    if (!message || (!(typeof message.content === 'string' && message.content.trim()) && !message.tool_calls?.length)) {
      console.error('DeepSeek devolvió una respuesta sin mensaje', { model: payload?.model, finishReason: payload?.choices?.[0]?.finish_reason });
      throw new HttpsError('unavailable', 'DeepSeek devolvió una respuesta vacía. Volvé a intentar.');
    }

    return {
      model: payload?.model || DEFAULT_MODEL,
      reasoningEffort: REASONING_EFFORT,
      message: assistantResponseMessage(message),
      usage: payload?.usage || null,
    };
    } catch (error) {
      if (error instanceof HttpsError) throw error;
      console.error('assistantChat falló:', error);
      throw new HttpsError('internal', `Error inesperado del asistente: ${error?.message || 'sin detalle'}`);
    }
  },
);
