import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter } from 'react-router-dom';

test('desktop area edits save numeric values and show description failures against the saved value', async () => {
  const dom = new JSDOM('<div id="app"></div>');
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const { createRoot } = await import('react-dom/client');
  const { BudgetRowCell } = await import('../pages/project-detail/BudgetRowCell');
  const root = createRoot(dom.window.document.getElementById('app')!);
  const item = { id: 'gasto-ficticio', description: 'Detalle guardado', unitPrice: 80, quantity: 2, total: 160 };
  const writes: Array<{ id: string; updates: Record<string, unknown> }> = [];
  const onUpdate = async (id: string, updates: Record<string, unknown>) => {
    if (updates.description === 'Intento sin guardar') throw new Error('El gasto cambió. Volvé a editar la fila.');
    writes.push({ id, updates });
  };

  try {
    await act(async () => root.render(createElement(MemoryRouter, null,
      createElement(BudgetRowCell, { item, collectionName: 'areaExpenses', type: 'price', onUpdate }),
      createElement(BudgetRowCell, { item, collectionName: 'areaExpenses', type: 'quantity', onUpdate }),
      createElement(BudgetRowCell, { item, collectionName: 'areaExpenses', type: 'description', onUpdate }),
    )));
    const [price, quantity] = [...dom.window.document.querySelectorAll<HTMLInputElement>('input[type=number]')];
    assert.ok(price && quantity);
    const finish = async (input: HTMLInputElement, value: string) => {
      await act(async () => {
        input.value = value;
        input.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true }));
      });
    };
    await finish(price, '425.5');
    await finish(quantity, '3');
    assert.deepEqual(writes, [
      { id: item.id, updates: { unitPrice: 425.5, total: 851 } },
      { id: item.id, updates: { quantity: 3, total: 240 } },
    ]);
    await finish(quantity, '');
    assert.equal(quantity.value, '2', 'clearing an input restores the saved value');
    assert.equal(writes.length, 2, 'clearing an input does not save a zero amount');
    await finish(price, '0');
    assert.deepEqual(writes.at(-1), { id: item.id, updates: { unitPrice: 0, total: 0 } });
    const description = dom.window.document.querySelector<HTMLInputElement>('input[aria-label="Descripción del gasto"]')!;
    await finish(description, 'Detalle nuevo');
    assert.deepEqual(writes.at(-1), { id: item.id, updates: { description: 'Detalle nuevo' } });
    await finish(description, 'Intento sin guardar');
    assert.equal(description.value, item.description);
    const recover = dom.window.document.querySelector<HTMLButtonElement>('[role="alert"] button')!;
    assert.equal(recover.textContent, 'Recuperar edición');
    assert([...dom.window.document.querySelectorAll('[role="alert"]')].some(alert => alert.textContent?.includes('El gasto cambió')));
    const beforeRecovery = writes.length;
    await act(async () => recover.click());
    assert.equal(description.value, 'Intento sin guardar');
    assert.equal(writes.length, beforeRecovery, 'recovery never retries the write automatically');
    await act(async () => { description.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    assert.equal(description.value, item.description);
    assert.equal(writes.length, beforeRecovery);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
