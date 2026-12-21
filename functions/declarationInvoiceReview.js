'use strict';

const { isDeepStrictEqual } = require('node:util');

// The event only determines the rows to revisit. The PDF checker reads the
// current declaration history in its transaction, even for out-of-order events.
function validationInputs(row) {
  if (row?.kind !== 'third_party' || !['active', 'expired', 'revoked'].includes(row.status)) return null;
  const { workKeys, termsVersion, validity, expiresOn, party } = row.content || {};
  return {
    providerId: row.providerId, workKeys, termsVersion, validity, expiresOn,
    status: row.status, roles: row.effectiveRoles, cuit: party?.cuit, holder: party?.holderCuit,
    signedAt: row.proof?.signedAt, complete: row.proof?.complete, hash: row.proof?.signedPdfSha256,
  };
}

function createDeclarationInvoiceReview(db, check) {
  return async event => {
    const before = validationInputs(event.data?.before.data());
    const after = validationInputs(event.data?.after.data());
    if (isDeepStrictEqual(before, after)) return;
    const targets = new Map();
    for (const entry of [before, after]) {
      if (!entry?.providerId || !Array.isArray(entry.workKeys)) continue;
      for (const key of entry.workKeys) {
        if (typeof key !== 'string' || !/^[\w-]{1,160}\/(areaExpenses|budgetItems)\/[\w-]{1,160}$/.test(key)) continue;
        if (!targets.has(key)) targets.set(key, new Set());
        targets.get(key).add(entry.providerId);
      }
    }
    const queue = [...targets];
    async function worker() {
      while (queue.length) {
        const [key, owners] = queue.shift();
        const snapshot = await db.doc('projects/' + key).get();
        if (!snapshot.exists || !owners.has(snapshot.get('providerId'))) continue;
        const [projectId, collectionName, itemId] = key.split('/');
        await check({ params: { projectId, collectionName, itemId },
          data: { before: snapshot, after: snapshot }, reviewOnly: true, declarationReview: true });
      }
    }
    const results = await Promise.allSettled(Array.from({ length: Math.min(3, queue.length) }, worker));
    const failed = results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
  };
}

module.exports = { createDeclarationInvoiceReview };
