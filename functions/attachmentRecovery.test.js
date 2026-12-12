'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkRecovery } = require('../scripts/verifyAttachmentRecovery.cjs');

test('the recovery drill refuses production and buckets with insufficient retention before writing', async () => {
  await assert.rejects(checkRecovery({ name: 'gb-goat.firebasestorage.app' }), assert.AssertionError);
  await assert.rejects(checkRecovery({ name: 'gb-goat-test-docs', getMetadata: async () => [{}] }), /siete días/);
});

test('rehearse a soft deletion, retry and recovery with a new object generation in memory', async () => {
  let live, recycled, writes = 0, deletions = 0;
  const file = {
    save: async (content, options) => {
      assert.equal(options.preconditionOpts.ifGenerationMatch, 0);
      assert(!live);
      writes++;
      live = { content, metadata: options.metadata.metadata, generation: '100', metageneration: '1', timeCreated: '2026-01-01T00:00:00Z' };
    },
    getMetadata: async () => {
      if (!live) throw Object.assign(new Error('missing'), { code: 404 });
      return [live];
    },
    delete: async options => {
      assert.deepEqual(options, { ifGenerationMatch: live.generation, ifMetagenerationMatch: live.metageneration });
      recycled = live;
      live = undefined;
      deletions++;
    },
    restore: async options => {
      assert.deepEqual(options, { generation: recycled.generation, ifGenerationMatch: 0 });
      assert(!live);
      live = { ...recycled, generation: '101' };
    },
    download: async () => [live.content],
  };
  await checkRecovery({ name: 'gb-goat-test-docs', file: () => file,
    getMetadata: async () => [{ softDeletePolicy: { retentionDurationSeconds: '604800' } }] });
  assert.equal(writes, 1);
  assert.equal(deletions, 2);
  assert.equal(recycled.generation, '101');
});
