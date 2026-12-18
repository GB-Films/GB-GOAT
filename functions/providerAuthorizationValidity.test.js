const test = require('node:test');
const assert = require('node:assert/strict');
const { latestThirdPartyByWork, effectiveThirdParty, thirdPartyWorkStatus } = require('./providerAuthorizationValidity');

const A = 'project/areaExpenses/one', B = 'project/areaExpenses/two';
const now = new Date('2026-11-19T12:00:00Z');
const signed = (id, day, workKeys, extra = {}) => ({
  id, kind: 'third_party', status: 'active', effectiveRoles: ['invoice', 'payment'],
  content: { termsVersion: 'third-party-v5', validity: 'until_revoked', workKeys },
  proof: { complete: true, signedAt: `2026-11-${day}T14:00:00Z` },
  ...extra,
});

test('the signed time determines validity independently per work, even when the older application completed last', () => {
  const old = signed('old', '06', [A, B], { signedAt: now, activation: { at: now } });
  const latest = signed('new', '17', [A]);
  const cancelled = signed('cancelled', '18', [A, B], { status: 'cancelled' });
  const pending = signed('pending', '19', [A, B], { status: 'pending_signature' });
  const incomplete = signed('incomplete', '18', [A, B], { proof: { complete: false, signedAt: '2026-11-18T14:00:00Z' } });
  for (const data of [[latest, old, pending, cancelled, incomplete], [cancelled, old, incomplete, pending, latest]]) {
    const byWork = latestThirdPartyByWork(data);
    assert.equal(effectiveThirdParty(byWork, A, now).id, latest.id);
    assert.equal(effectiveThirdParty(byWork, B, now).id, old.id);
    assert.deepEqual(thirdPartyWorkStatus(old, byWork, now), { effectiveWorkKeys: [B], supersededWorkKeys: [A] });
  }
});

test('an expired or revoked latest authorization leaves its scope vacant until a newer signature', () => {
  const old = signed('old', '06', [A, B]);
  for (const newest of [
    signed('revoked', '17', [A], { status: 'revoked' }),
    signed('expired', '17', [A], { content: { termsVersion: 'third-party-v3', expiresOn: '2026-11-18', workKeys: [A] } }),
  ]) {
    const byWork = latestThirdPartyByWork([newest, old]);
    assert.equal(effectiveThirdParty(byWork, A, now), undefined);
    assert.equal(effectiveThirdParty(byWork, B, now).id, old.id);
    assert.deepEqual(thirdPartyWorkStatus(old, byWork, now).supersededWorkKeys, [A]);
    const newSignature = signed('restored', '19', [A]);
    assert.equal(effectiveThirdParty(latestThirdPartyByWork([newSignature, newest, old]), A, now).id, newSignature.id);
  }
});

test('legacy alias-only stays usable for its scope and a new unsigned draft cannot replace it', () => {
  const previous = signed('previous', '06', [A, B]);
  const aliasOnly = signed('alias', '17', [A], { content: {
    termsVersion: 'third-party-v4', validity: 'until_revoked', workKeys: [A], party: { cbu: '', alias: 'cuenta.historica' },
  } });
  const draft = signed('draft', '18', [A, B], { status: 'preparing' });
  const latest = latestThirdPartyByWork([draft, previous, aliasOnly]);
  assert.equal(effectiveThirdParty(latest, A, now).content.party.alias, 'cuenta.historica');
  assert.equal(effectiveThirdParty(latest, B, now).id, 'previous');
});

test('an exact signature timestamp tie has a deterministic winner', () => {
  const left = signed('a', '18', [A]), right = signed('b', '18', [A]);
  assert.equal(effectiveThirdParty(latestThirdPartyByWork([left, right]), A, now).id, 'b');
  assert.equal(effectiveThirdParty(latestThirdPartyByWork([right, left]), A, now).id, 'b');
});
