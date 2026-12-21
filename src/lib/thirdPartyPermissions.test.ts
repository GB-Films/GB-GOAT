import assert from 'node:assert/strict';
import test from 'node:test';
import { maskedAccount, portalPermissions, samePayee } from './thirdPartyPermissions';
import type { PortalDeclaration } from './providerDeclarationUi';

const current: PortalDeclaration = {
  id: 'signed', kind: 'third_party', status: 'active', owned: true,
  content: { workKeys: ['a','b'], party: { name: 'Demo' } }, effectiveWorkKeys: ['a'],
};

test('separa pendientes, conserva solo trabajos vigentes y distingue los pagos registrados', () => {
  const [active, pending, ...others] = portalPermissions([
    { ...current, id: 'review', status: 'pending_review', effectiveWorkKeys: [] },
    { ...current, id: 'old', effectiveWorkKeys: [] },
    { ...current, id: 'expired', thirdPartyCurrent: false },
    { ...current, id: 'revoked', status: 'revoked' },
    current,
  ], [{ key: 'a', description: 'Edición', thirdPartyAuthorizationLocked: true }]);
  assert.equal(active.id, 'signed');
  assert.deepEqual(active.works.map(w => w.key), ['a']);
  assert.equal(active.works[0].locked, true);
  assert.equal(pending.id, 'review');
  assert.deepEqual(pending.works.map(w => w.key), ['a', 'b']);
  assert.equal(others.length, 0);
});

test('la misma cuenta no requiere nueva firma por cambios de formato o alias', () => {
  const party = { cuit: '00-00000000-0', cbu: '0000000000000000001234' };
  assert.equal(maskedAccount(party), 'CBU/CVU •••• 1234');
  assert.ok(samePayee(party, { ...party, cuit: '00000000000', alias: 'nuevo' }));
  assert.ok(!samePayee(party, { ...party, cbu: '1000000000000000001234' }));
  assert.ok(!samePayee(party, { ...party, cuit: '00000000001' }));
});
