import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ProviderPendingSignatures } from './ProviderPendingSignatures';

test('Documentos evita el atajo repetido y conserva la firma y el reclamo de recibos', () => {
  const document = { id: 'contrato', projectId: 'demo' };
  const receipt = { ...document, id: 'recibo', declarationKind: 'cash_receipt' };
  const props = { documents: [document, receipt], onOpen() {}, onSign() {}, onDifference: async () => {} };
  assert.match(renderToStaticMarkup(createElement(ProviderPendingSignatures, props)), /Ir a firmar/);
  const html = renderToStaticMarkup(createElement(ProviderPendingSignatures, { ...props, hideDocumentShortcut: true }));
  assert.doesNotMatch(html, /Ir a firmar/);
  assert.match(html, /Revisar y firmar/);
  assert.match(html, /Informar una diferencia/);
  assert.equal(renderToStaticMarkup(createElement(ProviderPendingSignatures, {
    ...props, documents: [{ ...document, signed: true }, { ...receipt, status: 'cancelled' }],
  })), '');
});
