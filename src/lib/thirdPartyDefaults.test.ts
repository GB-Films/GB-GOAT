import test from 'node:test';
import assert from 'node:assert/strict';
import { thirdPartyFormDefaults } from './thirdPartyDefaults';
test('recupera al emisor y su cuenta sin autorizar trabajos nuevos ni confirmar responsabilidad', () => {
  const state = thirdPartyFormDefaults({ thirdPartyDefaults: { name: 'Emisor', cuit: '20111111112', alias: 'emisor.cuenta' }, thirdPartyIntake: { party: { name: 'Anterior' }, workKeys: ['viejo'] } });
  assert.equal(state.name, 'Emisor'); assert.equal(state.alias, 'emisor.cuenta'); assert.equal(state.cbu, '');
  assert.deepEqual(state.workKeys, []); assert.equal(state.responsibilityConfirmed, false);
  assert.equal(thirdPartyFormDefaults(null).name, '');
});

test('los datos firmados prevalecen sobre otro borrador sin reutilizar el consentimiento', () => {
  const state = thirdPartyFormDefaults({ thirdPartyLastSigned: { party: { name: 'Persona firmada', cuit: '20111111112', cbu: '0000000000000000000001' } },
    thirdPartyDefaults: { name: 'Otra persona', cuit: '20111111113', alias: 'cuenta.borrador' },
    thirdPartyIntake: { party: { name: 'Anterior' }, workKeys: ['trabajo-anterior'] } });
  assert.equal(state.name, 'Persona firmada');
  assert.equal(state.cbu, '0000000000000000000001');
  assert.deepEqual(state.workKeys, []);
  assert.equal(state.responsibilityConfirmed, false);
});
