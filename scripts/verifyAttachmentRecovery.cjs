'use strict';
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { createRequire } = require('node:module');
const deps = createRequire(require.resolve('../functions/package.json'));
const { processChange } = require('../functions/projectChanges');

// The isolated bucket contains only test objects. Never accept a user-selected
// object name or a production bucket. No Firestore connection is required.
async function checkRecovery(bucket) {
  assert.match(bucket.name, /^gb-goat-(test|sandbox)-[a-z0-9-]+$/);
  const [settings] = await bucket.getMetadata();
  assert(Number(settings.softDeletePolicy?.retentionDurationSeconds) >= 604800, 'Se requieren siete días de recuperación.');
  assert(!settings.versioning?.enabled, 'Esta prueba requiere un bucket sin versionado.');
  const scope = { projectId: 'test-' + randomUUID(), collectionName: 'areaExpenses', itemId: 'sample' };
  const path = 'projects/' + scope.projectId + '/areaExpenses/sample/comprobantes/sample.bin';
  const file = bucket.file(path);
  const bytes = randomBytes(64);
  const metadata = { ...scope, expenseId: scope.itemId, expenseLifecycle: 'exclusive-v1', probe: randomUUID() };
  await file.save(bytes, { resumable: false, preconditionOpts: { ifGenerationMatch: 0 }, metadata: { metadata } });
  const [created] = await file.getMetadata();
  assert.equal(created.metadata.probe, metadata.probe);
  const empty = { get: async () => ({ docs: [], empty: true }), doc: () => ({ get: async () => ({ data: () => undefined }) }) };
  const db = {
    doc: () => ({ set: async () => {}, get: async () => ({ exists: true }), collection: () => empty }),
    collection: () => ({ where: () => ({ limit: () => empty }) }),
  };
  const run = () => processChange({ db, bucket, scope, timestamp: Date.now, cleanupEnabled: true,
    eventTime: created.timeCreated, before: { otherReceipts: [{ path, storageGeneration: created.generation }] } });
  await run();
  await assert.rejects(file.getMetadata(), { code: 404 });
  await run();
  await file.restore({ generation: created.generation, ifGenerationMatch: 0 });
  const [restored] = await file.getMetadata();
  assert.notEqual(restored.generation, created.generation);
  assert.equal(restored.metadata.probe, metadata.probe);
  // Replaying the original event must never remove a restored generation.
  await run();
  const [actual] = await file.download();
  assert.deepEqual(actual, bytes);
  await file.delete({ ifGenerationMatch: restored.generation, ifMetagenerationMatch: restored.metageneration });
}

module.exports = { checkRecovery };
if (require.main === module) {
  const { Storage } = deps('@google-cloud/storage');
  const name = process.env.GOAT_TEST_BUCKET || '';
  assert.match(name, /^gb-goat-(test|sandbox)-[a-z0-9-]+$/);
  checkRecovery(new Storage().bucket(name)).then(() => console.log('PASS attachment recovery'));
}
