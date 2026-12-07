const { canReadDocument, canReadExpenseArea } = require('./projectReadScope');
const { thirdPartyIsCurrent } = require('./providerThirdPartyDeclaration');

const kinds = ['project', 'provider', 'authorizations', 'contracts'];
const docId = value => typeof value === 'string' && /^[\w-]{1,160}$/.test(value);
const subjectId = value => typeof value === 'string' && /^\d{15,30}$/.test(value);
const label = value => typeof value === 'string' ? value.trim().slice(0, 300) : '';
const status = (value, allowed) => allowed.includes(value) ? value : 'unknown';
const documentStates = ['pending', 'partially_signed', 'signed', 'completed', 'cancelled', 'revoked', 'replaced'];

function grantsFor(configuration, subject, projectId, kind) {
  if (!subjectId(subject) || !docId(projectId) || !kinds.includes(kind)) return null;
  const acl = JSON.parse(configuration);
  const projects = Object.hasOwn(acl, subject) ? acl[subject] : {};
  const grant = projects && Object.hasOwn(projects, projectId) ? projects[projectId] : null;
  if (!Array.isArray(grant?.kinds) || !grant.kinds.includes(kind)) return null;
  if (grant.fullProject === true) return { admin: true };
  if (!Array.isArray(grant.areas) || !grant.areas.length || grant.areas.some(area => typeof area !== 'string' || !area.trim())) return null;
  return { admin: false, collaborator: { allowedCategories: grant.areas, allowedTabs: ['areas', 'documentos'] } };
}

function error(code) {
  throw Object.assign(new Error(code), { code });
}

async function readAdministration({ db, sign, clock }, input, scope) {
  const { projectId, kind, collection, itemId } = input;
  const project = db.doc(`projects/${projectId}`);
  const p = await project.get();
  if (!p.exists) error(404);
  const projectData = p.data();
  if (kind === 'project') return {
    id: p.id, name: label(projectData.name), code: label(projectData.projectCode), status: label(projectData.status),
  };

  if (kind === 'contracts') {
    const docs = await project.collection('projectDocuments').where('family', '==', 'contratos').limit(101).get();
    if (docs.size > 100) error(413);
    const visible = docs.docs.filter(doc => canReadDocument(scope, doc.data()));
    const projected = new Map(visible.map(doc => [doc.id, { id: doc.id, source: 'goat', status: 'on_file' }]));
    if (!projected.size) return [];
    const remote = await sign.projectDocuments(projectId);
    for (const row of remote.documents || []) {
      if (row?.source !== 'sign_project' || !projected.has(row.sourceDocumentId) || !docId(row.id)) continue;
      projected.set(row.sourceDocumentId, {
        id: row.sourceDocumentId, signingDocumentId: row.id, source: 'gb_sign',
        status: status(row.status, documentStates),
      });
    }
    return [...projected.values()];
  }

  const expense = (await project.collection(collection).doc(itemId).get()).data();
  if (!canReadExpenseArea(scope, collection, expense)) error(404);
  if (!docId(expense.providerId)) error(404);
  const providerSnap = await db.doc(`providers/${expense.providerId}`).get();
  if (!providerSnap.exists) error(404);
  const provider = providerSnap.data();
  if (kind === 'provider') return {
    id: providerSnap.id, name: label(provider.businessName || [provider.name, provider.lastName].filter(Boolean).join(' ')),
    type: status(provider.type, ['persona', 'empresa']),
    registrationStatus: status(provider.registration?.status, ['complete', 'pending']),
  };

  const workKey = `${projectId}/${collection}/${itemId}`;
  const declarations = await db.collection('providerPortalDeclarations').where('providerId', '==', expense.providerId).limit(101).get();
  if (declarations.size > 100) error(413);
  return declarations.docs.flatMap(doc => {
    const declaration = doc.data();
    if (declaration.kind !== 'third_party' || !Array.isArray(declaration.content?.workKeys)
      || !declaration.content.workKeys.includes(workKey)) return [];
    return [{
      id: doc.id,
      status: status(declaration.status, [...documentStates, 'preparing', 'pending_signature', 'pending_review', 'active', 'rejected']),
      valid: provider.type === 'persona' && declaration.status === 'active' && declaration.proof?.complete === true
        && thirdPartyIsCurrent(declaration.content, clock()) && Array.isArray(declaration.effectiveRoles)
        && ['invoice', 'payment'].every(role => declaration.effectiveRoles.includes(role)),
    }];
  });
}

function createAdministrationRead({ verifyToken, configuration, audit, db, sign, clock = () => new Date() }) {
  return async (request, response) => {
    response.set('Cache-Control', 'private, no-store');
    const token = request.get('Authorization')?.match(/^Bearer ([A-Za-z0-9_.-]{1,8192})$/i)?.[1];
    const input = request.query || {};
    let subject, code = 200, value;
    try {
      if (!token || request.get('Origin')) error(401);
      try { subject = await verifyToken(token); } catch { error(401); }
      if (!subjectId(subject)) error(401);
      if (request.method !== 'GET') { response.set('Allow', 'GET'); error(405); }
      if (Object.keys(input).some(key => !['projectId', 'kind', 'collection', 'itemId'].includes(key))
        || !kinds.includes(input.kind) || !docId(input.projectId)) error(400);
      const needsRow = ['provider', 'authorizations'].includes(input.kind);
      if (needsRow ? !['areaExpenses', 'budgetItems'].includes(input.collection) || !docId(input.itemId)
        : input.collection !== undefined || input.itemId !== undefined) error(400);
      const scope = grantsFor(configuration(), subject, input.projectId, input.kind);
      if (!scope) error(403);
      value = await readAdministration({ db, sign, clock }, input, scope);
    } catch (exception) {
      code = [400, 401, 403, 404, 405, 413].includes(exception.code) ? exception.code : 503;
    }
    audit({ subject: subjectId(subject) ? subject : null, kind: kinds.includes(input.kind) ? input.kind : null,
      projectId: docId(input.projectId) ? input.projectId : null, status: code });
    return response.status(code).json(code === 200 ? { schemaVersion: 1, result: value } : { error: {
      400: 'invalid_query', 401: 'unauthenticated', 403: 'not_allowed', 404: 'not_found',
      405: 'method_not_allowed', 413: 'scope_limit', 503: 'unavailable',
    }[code] });
  };
}

module.exports = { createAdministrationRead };
