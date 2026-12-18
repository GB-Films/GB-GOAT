const { HttpsError } = require('firebase-functions/v2/https');
const { id, list, fail } = require('./providerPortalModel');
const { projectFinanceAccess } = require('./projectFinanceAccess');
const { canReadExpense, deny } = require('./projectReadScope');
const { providerDeclarations, declarationRows, latestThirdPartyByWork, effectiveThirdParty } = require('./providerAuthorizationValidity');
const { isInternalBudgetEstimate } = require('./internalBudgetEstimate');

// Read-only: never applies, approves or repairs a declaration while showing bank data.
function createProviderWorkAuthorizations({ db, sign, clock = () => new Date() }) {
  return async (actor, input) => {
    const projectId = id(input.projectId), itemId = id(input.itemId);
    if (!['areaExpenses', 'budgetItems'].includes(input.collectionName)) fail('Elegí un gasto válido.');
    const access = await projectFinanceAccess({ db, actor, projectId });
    const key = `${projectId}/${input.collectionName}/${itemId}`;
    const expense = (await db.doc(`projects/${key}`).get()).data();
    if (!expense?.providerId || isInternalBudgetEstimate(expense)) fail('El gasto ya no tiene un proveedor asignado.');
    if (!canReadExpense(access, input.collectionName, expense)) deny();
    if (input.providerId !== expense.providerId) fail('El proveedor del gasto cambió. Actualizá la página.');
    const provider = (await db.doc(`providers/${id(expense.providerId)}`).get()).data();
    const belongs = d => d?.kind === 'third_party' && d.providerId === expense.providerId
      && d.proof?.complete === true && list(d.content?.workKeys).includes(key);
    const canDownload = async d => access.globalAdmin || (await Promise.all(list(d.content.workKeys).map(async work => {
      const [p, collectionName, itemId] = work.split('/');
      if (p !== projectId || !['areaExpenses', 'budgetItems'].includes(collectionName)) return false;
      const row = (await db.doc(`projects/${projectId}/${collectionName}/${id(itemId)}`).get()).data();
      return row?.providerId === expense.providerId && canReadExpense(access, collectionName, row);
    }))).every(Boolean);
    if (input.action === 'workAuthorizationFile') {
      const d = (await db.doc(`providerPortalDeclarations/${id(input.declarationId)}`).get()).data();
      if (!belongs(d)) throw new HttpsError('permission-denied', 'La declaración no corresponde a este gasto.');
      if (!await canDownload(d)) throw new HttpsError('permission-denied', 'La constancia incluye otros proyectos. Pedila a administración.');
      return sign.declarationFile(d.signing, 'signed');
    }
    const declarations = declarationRows(await providerDeclarations(db, expense.providerId));
    const latest = latestThirdPartyByWork(declarations);
    const current = provider?.type === 'persona' ? effectiveThirdParty(latest, key, clock())?.id : undefined;
    return { required: expense.thirdPartyPayoutRequired === true, authorizations: await Promise.all(declarations.filter(belongs).map(async d => ({
        id: d.id, status: d.status,
        valid: current === d.id,
        supersededWorkKeys: latest.has(key) && latest.get(key).declaration.id !== d.id ? [key] : [],
        effectiveRoles: list(d.effectiveRoles), signedByEmail: d.actor?.email || '', signedAt: d.proof.signedAt || '',
        canDownload: await canDownload(d),
        content: { validity: d.content.validity || '', expiresOn: d.content.expiresOn || '',
          party: Object.fromEntries(['name', 'cuit', 'holder', 'holderCuit', 'cbu', 'alias'].map(field => [field, current !== d.id && ['holder', 'holderCuit', 'cbu', 'alias'].includes(field) ? '' : String(d.content.party?.[field] || '')])) },
      }))) };
  };
}
module.exports = { createProviderWorkAuthorizations };
