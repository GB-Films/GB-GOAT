const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
process.env.GCLOUD_PROJECT = 'demo-goat-studio-feed';
const { studioProductionFeed } = require('./studioProductionFeedEntrypoint');

test('SDK manifest restricts invocation to the Studio sync job and uses a separate source reader', () => {
  const endpoint = studioProductionFeed.__endpoint;
  assert.deepEqual(endpoint.httpsTrigger.invoker, ['studio-project-sync@gb-studio-260bc.iam.gserviceaccount.com']);
  assert.equal(endpoint.serviceAccountEmail, 'studio-project-feed@gb-goat.iam.gserviceaccount.com');
  assert.equal(endpoint.minInstances, 0);
  assert.equal(endpoint.maxInstances, 2);
  assert.equal(endpoint.timeoutSeconds, 30);
  assert.equal(endpoint.secretEnvironmentVariables?.length || 0, 0);
});

test('worker cold start does not initialize commercial or unrelated integrations', () => {
  const script = `const assert=require('node:assert/strict');const fn=require('./entrypoint');
    assert.deepEqual(Object.keys(fn),['studioProductionFeed']);
    assert.ok(!require.cache[require.resolve('./index')]);
    assert.ok(!require.cache[require.resolve('./crmProjectImport')]);`;
  execFileSync(process.execPath, ['-e', script], {
    cwd: __dirname, env: { ...process.env, FUNCTION_TARGET: 'studioProductionFeed' }
  });
});
