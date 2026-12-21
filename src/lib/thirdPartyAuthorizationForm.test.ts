import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { ThirdPartyAuthorizationForm } from '../components/ThirdPartyAuthorizationForm';
import { thirdPartyFormDefaults, type ThirdPartyChoice } from './thirdPartyDefaults';

const choices: ThirdPartyChoice[] = [
  { source: 'signed', party: { name: 'Persona autorizada', cuit: '20333333334', alias: 'cuenta.firmada' } },
  { source: 'saved', party: { name: 'Persona guardada', cuit: '20444444445', cbu: '0000003101234567891235' } },
];
const works = [
  { key: 'p/areaExpenses/w', projectName: 'Rodaje', description: 'Sonido', total: 100, paid: 0 },
  { key: 'p/areaExpenses/v', projectName: 'Rodaje', description: 'Locación', total: 100, paid: 0 },
  { key: 'p2/areaExpenses/v', projectName: 'Segundo proyecto', description: 'Fotografía', total: 100, paid: 0 },
];

test('la solicitud del tercero muestra emisor, CUIT y cuenta, sin requerir documentos ni datos adicionales', () => {
  const html = renderToStaticMarkup(createElement(ThirdPartyAuthorizationForm, {
    works, party: thirdPartyFormDefaults(null), onChange: () => {}, onPrepare: async () => {}, busy: false,
  }));
  assert(!html.includes('<form') && !html.includes('Revisar y firmar'));
  assert.match(html, /Nueva autorización/);
});

test('reutiliza datos guardados y firmados y envía únicamente los trabajos elegidos tras confirmar', async () => {
  const dom = new JSDOM('<div id="app"></div>');
  Object.assign(dom.window.HTMLElement.prototype, { attachEvent() {}, detachEvent() {} });
  const original = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const container = dom.window.document.getElementById('app')!, root = createRoot(container);
  const prepared: any[] = [];
  const saved: any[] = [];
  function Example() {
    const [party, setParty] = useState(() => thirdPartyFormDefaults({ thirdPartyChoices: choices }));
    return createElement(ThirdPartyAuthorizationForm, { choices, works, party, onChange: setParty, busy: false,
      authorizations: [{ id: 'signed', party: choices[0].party, status: 'active', issue: undefined, works: [{ key: 'old', project: 'Rodaje anterior', description: 'Sonido', locked: false }] }],
      onRevoke: () => {}, onPrepare: async input => { prepared.push(input); }, onSave: async input => { saved.push(input); } });
  }
  try {
    await act(async () => root.render(createElement(Example)));
    assert.match(container.textContent!, /Revocar permiso/);
    assert.match(container.textContent!, /No tenés que volver a firmar/);
    assert(!container.textContent!.includes('cuenta.firmada'));
    await act(async () => [...container.querySelectorAll('button')].find(b => b.textContent === 'Nueva autorización')!.click());
    assert.equal(container.querySelectorAll('input[type=text]').length, 4);
    assert(!container.querySelector('input[type=file], input[type=date]'));
    assert.match(container.textContent!, /Tu cuenta propia se conserva en Mis datos/);
    assert.match(container.textContent!, /bajo mi responsabilidad/);
    const select = container.querySelector('select')!;
    const [name, cuit, cbu, alias] = [...container.querySelectorAll<HTMLInputElement>('input[type=text]')];
    const [project, first, second, other, consent] = [...container.querySelectorAll<HTMLInputElement>('input[type=checkbox]')];
    const submit = container.querySelector<HTMLButtonElement>('button[type=submit]')!;
    const save = [...container.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Guardar datos del tercero')!;
    const click = async (element: HTMLInputElement | HTMLButtonElement) => { await act(async () => element.click()); };
    const choose = async (value: string) => {
      select.value = value;
      await act(async () => select.dispatchEvent(new dom.window.Event('change', { bubbles: true })));
    };
    assert.match(container.textContent!, /Usado en un permiso firmado/);
    assert.match(select.options[2].text, /•••• /);
    assert.deepEqual([cbu.value, alias.value], ['', 'cuenta.firmada']);
    assert(submit.disabled && !first.checked && !second.checked && !other.checked);
    container.querySelector('summary')!.click();
    await click(project);
    assert(first.checked && second.checked && !other.checked);
    await click(second);
    assert(project.indeterminate && first.checked && !second.checked);
    await click(consent);
    assert(!submit.disabled);
    await click(submit);
    await click(save);
    assert.equal(prepared.length, 0);
    assert.equal(saved.length, 0);
    assert.equal(dom.window.document.activeElement, cbu);
    assert.match(container.querySelector('[role=alert]')!.textContent!, /Ingresá el CBU o CVU del tercero/);
    await choose('1');
    assert.deepEqual([name.value, cuit.value, cbu.value, alias.value], ['Persona guardada', '20444444445', '0000003101234567891235', '']);
    assert(!consent.checked && submit.disabled);
    await click(save);
    await click(consent);
    await click(submit);
    assert.deepEqual(prepared[0].workKeys, [works[0].key]);
    assert.equal(prepared[0].cbu, '0000003101234567891235');
    assert.equal(prepared[0].alias, '');
    assert.equal(saved[0].cbu, prepared[0].cbu);
    await choose('0');
    assert.equal(name.value, 'Persona autorizada');
    assert(!consent.checked);
    await click(consent);
    await click(submit);
    assert.equal(prepared.length, 1, 'un permiso firmado con alias requiere completar el CBU/CVU al reutilizar sus datos');
  } finally {
    await act(async () => root.unmount());
    Object.assign(globalThis, original);
    dom.window.close();
  }
});
