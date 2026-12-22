import test from 'node:test';
import assert from 'node:assert/strict';
import { appendCreatedExpense, canStartLocalPost, hasOnlyLocalDestination, newerShootRevision, shouldRefreshAfterShootSave } from './shootEntry';

test('Post arranca individual, Producción conserva el selector y no se omiten estados cerrados', () => {
  for (const area of ['Post Producción', 'Post-producción', 'POSPRODUCCIÓN', 'Post']) {
    assert.ok(canStartLocalPost({ status: 'Presupuesto' }, area));
    assert.equal(canStartLocalPost({ status: 'Post', archived: true }, area), false);
    assert.equal(canStartLocalPost({ status: 'Cerrado' }, area), false);
  }
  assert.equal(canStartLocalPost({ status: 'Rodaje' }, 'Producción de Campo'), false);
  assert.ok(hasOnlyLocalDestination('a', [{ id: 'a' }], false));
  assert.ok(!hasOnlyLocalDestination('a', [{ id: 'b' }], false));
  assert.ok(!hasOnlyLocalDestination('a', [{ id: 'a' }, { id: 'b' }], true));
  assert.ok(!hasOnlyLocalDestination('a', undefined, false));
});

test('la confirmación tardía no duplica ni pisa la fila que llegó por el listener', () => {
  const rows = [{id: 'a', total: 100}];
  assert.strictEqual(appendCreatedExpense(rows, {id: 'a', total: 0}), rows);
  assert.equal(appendCreatedExpense(rows, {id: 'b', total: 0}).length, 2);
});

test('el administrador usa los listeners, el colaborador y la configuración vuelven a consultar', () => {
  assert.equal(shouldRefreshAfterShootSave(true, 'Post Producción'), false);
  assert.equal(shouldRefreshAfterShootSave(false, 'Arte'), true);
  assert.equal(shouldRefreshAfterShootSave(true), true);
  let revision = 3;
  const reads = [3, 2, 3, 4, 4, 6].filter(next => {
    if (!newerShootRevision(revision, next)) return false;
    revision = next;
    return true;
  });
  assert.deepEqual(reads, [4, 6]);
});
