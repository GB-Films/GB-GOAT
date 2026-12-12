'use strict';
const { HttpsError } = require('firebase-functions/v2/https');
const { setTimeout: wait } = require('node:timers/promises');

// The SDK already retries ABORTED. A lock timeout can instead invalidate
// a transaction during its reads (gRPC INVALID_ARGUMENT). Never retry a
// general invalid argument or a business error.
function closedByContention(error) {
  if (error instanceof HttpsError) return false;
  const detail = String(error?.details || error?.message || '').trim();
  return error?.code === 10 ||
    (error?.code === 3 && /^(?:3 INVALID_ARGUMENT: )?Transaction is invalid or closed\.?$/i.test(detail)) ||
    ([2, 4, 13, 14].includes(error?.code) && /\bTransaction lock timeout\b/i.test(detail));
}

// Only for cash operations with a stable request/movement ID and replay
// protection inside the transaction. Repeat all authorization and ledger reads.
async function runCashTransaction(db, operation) {
  const started = Date.now();
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.runTransaction(operation);
    } catch (error) {
      if (!closedByContention(error)) throw error;
      if (attempt >= 1 || Date.now() - started > 20000) {
        throw new HttpsError('aborted', 'Otra persona está actualizando la caja. Revisá el movimiento antes de volver a intentar.');
      }
      await wait(60 + Math.floor(Math.random() * 120));
    }
  }
}

module.exports = { runCashTransaction };
