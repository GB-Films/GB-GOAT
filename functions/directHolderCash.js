const { HttpsError } = require('firebase-functions/v2/https');
const { dateKey, hash } = require('./providerPortalModel');
const { providerDeclarations, declarationRows, latestThirdPartyByWork, effectiveThirdParty } = require('./providerAuthorizationValidity');
const { standardTerms } = require('./providerThirdPartyDeclaration');
const { checkSignedThirdParty } = require('./signedThirdPartyDeclaration');

const fail = msg => { throw new HttpsError('failed-precondition', msg); };

function holderIntent(input, apps, parts, date, now) {
  if (input.holderCash === undefined) return {};
  const app = apps[0];
  if (input.action !== 'registerGroupedCashDelivery' || input.holderCash !== true || input.confirmedInHand !== true
    || input.cashAccount !== 'general' || apps.length !== 1 || app.kind !== 'payment'
    || app.projectId !== input.sourceProjectId || parts.usdCents || date > dateKey(now)) {
    fail('Confirmá una entrega en mano al titular en pesos desde Caja General para un único gasto.');
  }
  const ctMovementId = String(input.ctMovementId ?? '').trim().toUpperCase();
  if (ctMovementId && (!/^MC-EF-\d{8}-[A-Z0-9-]{1,100}$/.test(ctMovementId)
    || !ctMovementId.startsWith('MC-EF-' + date.replaceAll('-', '') + '-'))) {
    fail('Revisá la referencia MC-EF y la fecha del movimiento de CT.');
  }
  return { holderCash: true, ctMovementId };
}

async function verifyHolderCash(db, tx, delivery, provider, row, now) {
  if (row?.providerId !== delivery.providerId || row.thirdPartyPayoutRequired !== true || row.paid
    || (row.currency && row.currency !== 'ARS')) fail('Actualizá el gasto y revisá el titular, la moneda y el saldo.');
  const app = delivery.applications[0];
  const key = [app.projectId, app.collectionName, app.itemId].join('/');
  const latest = latestThirdPartyByWork(declarationRows(await providerDeclarations(db, delivery.providerId, tx)));
  const d = effectiveThirdParty(latest, key, now);
  if (!d?.actor?.uid || !d.content.party || !['third-party-v4', 'third-party-v5'].includes(d.content.termsVersion)
    || d.content.terms !== standardTerms(provider, d.actor, d.content)
    || d.content.exclusive || d.content.exclusivePayment || d.content.paymentExclusive
    || dateKey(new Date(d.proof.signedAt)) > delivery.date) {
    fail('No se pudo confirmar que la autorización sea compatible con la entrega. Revisá el texto firmado y la fecha.');
  }
  const membership = await tx.get(db.doc('providerPortalUsers/' + d.actor.uid + '/memberships/' + delivery.providerId));
  checkSignedThirdParty(d, provider, membership.data(), d.proof, now);
  if (delivery.ctMovementId) {
    const lock = db.doc('cashCtReferences/' + hash(delivery.ctMovementId));
    if ((await tx.get(lock)).exists) fail('Ese movimiento de CT ya se registró en GOAT.');
    tx.create(lock, { deliveryId: delivery.id, ctMovementId: delivery.ctMovementId, workKey: key });
  }
  return { recipientProviderId: delivery.providerId, authorizationAtDelivery: d.id,
    ...(delivery.ctMovementId ? { ctMovementId: delivery.ctMovementId, alreadyInCT: true } : {}) };
}

module.exports = { holderIntent, verifyHolderCash };
