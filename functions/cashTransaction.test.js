'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { HttpsError } = require('firebase-functions/v2/https');
const { runCashTransaction } = require('./cashTransaction');

const closed = () => Object.assign(new Error('3 INVALID_ARGUMENT: Transaction is invalid or closed.'), { code: 3 });

test('cash rechecks the current ledger and permission after losing the transaction lock', async () => {
  for (const rejected of ['permission-denied', 'failed-precondition']) {
    let reads = 0;
    const db = { runTransaction: callback => callback({ attempt: ++reads }) };
    await assert.rejects(runCashTransaction(db, async tx => {
      if (tx.attempt === 1) throw closed();
      throw new HttpsError(rejected, 'Current state changed');
    }), { code: rejected });
    assert.equal(reads, 2);
  }
});

test('cash bounds retries and never retries unrelated errors or business decisions', async () => {
  for (const error of [new HttpsError('aborted', 'user decision'), new HttpsError('permission-denied', 'denied'),
    Object.assign(new Error('invalid document'), { code: 3 }), Object.assign(new Error('unavailable'), { code: 14 })]) {
    let attempts = 0;
    await assert.rejects(runCashTransaction({ runTransaction() { attempts++; throw error; } }, () => {}), e => e === error);
    assert.equal(attempts, 1);
  }
  let attempts = 0;
  await assert.rejects(runCashTransaction({ runTransaction() { attempts++; throw closed(); } }, () => {}), { code: 'aborted' });
  assert.equal(attempts, 2);
});
