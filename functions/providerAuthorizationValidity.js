const { fail, list } = require('./providerPortalModel');
const { THIRD_PARTY_VERSIONS, thirdPartyIsCurrent } = require('./providerThirdPartyDeclaration');

async function providerDeclarations(db, providerId, transaction) {
  const query = db.collection('providerPortalDeclarations').where('providerId', '==', providerId).limit(501);
  const snapshot = await (transaction ? transaction.get(query) : query.get());
  if (snapshot.size > 500) fail('El historial de declaraciones requiere paginación.');
  return snapshot;
}

// Index by signature time, even after the winner lapses. Filtering by current
// validity before choosing a winner would silently restore a replaced account.
function latestThirdPartyByWork(declarations) {
  const latest = new Map();
  for (const declaration of declarations) {
    const signedAt = Date.parse(declaration.proof?.signedAt || '');
    if (declaration.kind !== 'third_party' || !['active', 'revoked', 'expired'].includes(declaration.status)
      || declaration.proof?.complete !== true || !Number.isFinite(signedAt)
      || !THIRD_PARTY_VERSIONS.includes(declaration.content?.termsVersion)
      || !['invoice', 'payment'].every(role => list(declaration.effectiveRoles).includes(role))) continue;
    for (const key of list(declaration.content.workKeys)) {
      const prior = latest.get(key);
      if (!prior || signedAt > prior.signedAt || signedAt === prior.signedAt && declaration.id > prior.declaration.id)
        latest.set(key, { declaration, signedAt });
    }
  }
  return latest;
}

const declarationRows = snapshot => snapshot.docs.map(row => ({ ...row.data(), id: row.id }));

function effectiveThirdParty(latest, work, now) {
  const entry = latest.get(work)?.declaration;
  return entry?.status === 'active' && thirdPartyIsCurrent(entry.content, now) ? entry : undefined;
}

function thirdPartyWorkStatus(declaration, latest, now) {
  const workKeys = list(declaration.content?.workKeys);
  return {
    effectiveWorkKeys: workKeys.filter(key => effectiveThirdParty(latest, key, now)?.id === declaration.id),
    supersededWorkKeys: workKeys.filter(key => latest.has(key) && latest.get(key).declaration.id !== declaration.id),
  };
}

module.exports = { providerDeclarations, declarationRows, latestThirdPartyByWork, effectiveThirdParty, thirdPartyWorkStatus };
