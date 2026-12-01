import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import { registerHooks } from 'node:module';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';

test('expense invoices use a scoped preview with an explicit download on desktop and mobile', async ({ mock }) => {
  const pdfMock = `export const GlobalWorkerOptions = {};
    export function getDocument() { return { destroy() {}, promise: Promise.resolve({ numPages: 2,
      async getPage() { return { getViewport({scale}) { return { width: 595*scale, height: 842*scale }; },
        render() { return { promise: Promise.resolve(), cancel() {} }; } }; } }) }; }`;
  const callableMock = `export const getFunctions = () => ({});
    export const httpsCallable = (_, name) => input => globalThis.invoicePreviewTestCall(name, input);`;
  const hook = registerHooks({ resolve: (name, context, next) => {
    const stub = { 'pdfjs-dist': pdfMock, 'firebase/functions': callableMock }[name];
    return stub ? { url: `data:text/javascript,${encodeURIComponent(stub)}`, format: 'module', shortCircuit: true } : next(name, context);
  } });
  const dom = new JSDOM('<div id="app"></div>', { pretendToBeVisual: true, url: 'https://goat.example.test/' });
  let viewportWidth = 1120;
  const resizeCallbacks = new Set<() => void>();
  class TestResizeObserver {
    constructor(private callback: () => void) {}
    observe() { resizeCallbacks.add(this.callback); this.callback(); }
    disconnect() { resizeCallbacks.delete(this.callback); }
  }
  class TestIntersectionObserver { constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) {} observe() { this.callback([{ isIntersecting: true }]); } disconnect() {} }
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const image = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const globals = {
    window: dom.window, document: dom.window.document, ResizeObserver: TestResizeObserver, IntersectionObserver: TestIntersectionObserver,
    IS_REACT_ACT_ENVIRONMENT: true,
    invoicePreviewTestCall: async (name: string, input: Record<string, unknown>) => {
      calls.push({ name, input });
      if (input.fileId === 'denied') throw Object.assign(Error('No access'), { code: 'functions/permission-denied' });
      const file = input.action === 'internalInvoice'
        ? { base64: Buffer.from(image).toString('base64'), contentType: 'image/png', fileName: 'registrada.png' }
        : { base64: Buffer.from('%PDF-1.4\n').toString('base64'), contentType: 'application/pdf', fileName: 'original.pdf' };
      return { data: file };
    },
  };
  const previous = Object.entries(globals).map(([key, value]) => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    return [key, descriptor] as const;
  });
  Object.defineProperties(dom.window.HTMLElement.prototype, { clientWidth: { get: () => viewportWidth }, clientHeight: { value: 500 }, scrollTo: { value: () => {} } });
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  const { document } = dom.window;
  const app = document.getElementById('app')!;
  const root = createRoot(app);
  const button = (label: string, parent: ParentNode = app) => {
    const found = [...parent.querySelectorAll<HTMLButtonElement>('button')].find(node => node.getAttribute('aria-label') === label || node.textContent?.trim() === label);
    assert.ok(found, `Expected button ${label}`);
    return found;
  };
  const click = (element: HTMLElement) => act(async () => element.click());
  const dialog = (label: string) => {
    const found = document.querySelector<HTMLDialogElement>(`dialog[aria-label="${label}"][open]`);
    assert.ok(found, `Expected dialog ${label}`);
    return found;
  };
  try {
    const { ExpenseInvoiceCell } = await import('../pages/project-detail/ExpenseFileCells');
    const { ExpenseDocumentsPanel } = await import('../pages/project-detail/MobileExpenseDocuments');
    const { InvoiceContext } = await import('../components/SharedExpenseInvoices');
    const scope = { projectId: 'project', collectionName: 'areaExpenses', itemId: 'row' };
    const invoice = (id: string, name: string) => ({ id, fileName: name,
      url: 'goat-file:' + encodeURIComponent(JSON.stringify({ ...scope, kind: 'invoices', fileId: id })) });
    const props = { scope, canManage: false, canRemove: false, uploadingInvoice: false, uploadingReceipt: false, generatingLink: false,
      onUploadInvoice() {}, onUploadReceipt() {}, onRemoveInvoice() {}, onRemoveReceipt() {}, onCreateInvoiceLink() {} };
    let downloads = 0;
    document.addEventListener('click', event => {
      if (event.target instanceof dom.window.HTMLAnchorElement && event.target.hasAttribute('download')) {
        downloads += 1; event.preventDefault();
      }
    });

    await act(async () => root.render(createElement(ExpenseInvoiceCell, { ...props, item: { invoices: [invoice('one', 'uno.pdf'), invoice('denied', 'dos.pdf')] } })));
    const listButton = app.querySelector<HTMLButtonElement>('button[title="Ver 2 facturas"]')!;
    await click(listButton);
    const list = dialog('Facturas del gasto');
    assert.equal(calls.length, 0);
    await click(button('Ver uno.pdf', list));
    const pdf = dialog('Vista previa de factura');
    for (let i = 0; i < 25 && !pdf.querySelector('[data-pdf-page="2"]'); i++) await act(() => new Promise(resolve => setTimeout(resolve, 10)));
    assert.ok(pdf.querySelector('[data-pdf-page="2"]'));
    assert.ok(pdf.classList.contains('max-w-7xl'));
    assert.equal(pdf.querySelector<HTMLSelectElement>('[aria-label="Ajuste del documento"]')?.value, 'width');
    const firstPage = pdf.querySelector<HTMLElement>('[data-pdf-page="1"]')!;
    assert.ok(Math.abs(parseFloat(firstPage.style.width) - (viewportWidth - 16)) < 1);
    await act(async () => {
      viewportWidth = 360;
      resizeCallbacks.forEach(callback => callback());
    });
    assert.ok(Math.abs(parseFloat(firstPage.style.width) - (viewportWidth - 16)) < 1);
    assert.equal(pdf.querySelector('a[target="_blank"]'), null);
    assert.equal(calls[0].input.action, 'projectScopedAttachment');
    assert.equal(calls[0].input.fileId, 'one');
    assert.equal(downloads, 0);
    const download = pdf.querySelector<HTMLAnchorElement>('a[download="uno.pdf"]')!;
    const url = download.href;
    assert.equal((await resolveObjectURL(url)?.text()), '%PDF-1.4\n');
    await click(download);
    assert.equal(downloads, 1);
    await click(button('Cerrar ventana', pdf));
    assert.equal(resolveObjectURL(url), undefined);
    assert.equal(list.open, true);
    await click(button('Ver dos.pdf', list));
    const denied = dialog('Vista previa de factura');
    assert.match(denied.querySelector('[role="alert"]')?.textContent || '', /no tiene acceso/);
    assert.equal(denied.querySelector('a[download]'), null);
    await click(button('Cerrar ventana', denied));
    await click(button('Cerrar ventana', list));

    await act(async () => root.render(createElement(ExpenseDocumentsPanel, { ...props,
      item: { invoices: [{ portalUploadId: 'portal-id', path: 'providerPortalUploads/provider/hash/invoice', fileName: 'imagen.png' }] } })));
    await click(button('Ver imagen.png'));
    const preview = dialog('Vista previa de factura');
    assert.equal(calls.at(-1)?.input.action, 'internalInvoice');
    assert.ok(preview.querySelector('img[alt="imagen.png"]'));
    assert.ok(preview.querySelector('a[download="imagen.png"]'));
    assert.equal(downloads, 1);
    await click(button('Cerrar ventana', preview));

    const fetchFile = mock.method(globalThis, 'fetch', async (_input: RequestInfo | URL) => new Response(new Blob([image], { type: 'application/octet-stream' })));
    await act(async () => root.render(createElement(ExpenseDocumentsPanel, { ...props,
      item: { invoices: [{ url: '/factura.png', fileName: 'factura.png' }] } })));
    await click(button('Ver factura.png'));
    const legacyPreview = dialog('Vista previa de factura');
    for (let i = 0; i < 25 && legacyPreview.querySelector('[role="status"]'); i++) await act(() => new Promise(resolve => setTimeout(resolve, 10)));
    assert.ok(legacyPreview.querySelector('img[alt="factura.png"]'), legacyPreview.textContent || '');
    assert.equal(fetchFile.mock.calls[0].arguments[0], 'https://goat.example.test/factura.png');
    assert.equal(downloads, 1);
    await click(button('Cerrar ventana', legacyPreview));

    const shared = { id: 'shared', kind: 'invoice', status: 'active', file: { fileName: 'original.pdf' }, distinctExpenseCount: 2, allocations: [scope] };
    await act(async () => root.render(createElement(InvoiceContext.Provider, { value: { records: new Map([[shared.id, shared]]),
      providers: new Map(), loading: false, reload() {} } }, createElement(ExpenseInvoiceCell, { ...props, item: { sharedInvoices: [shared] } }))));
    await click(button('Factura'));
    const sharedPreview = dialog('Vista previa de factura');
    assert.deepEqual(calls.at(-1)?.input, { action: 'download', id: 'shared', ...scope });
    assert.ok(button('Ver aplicaciones', sharedPreview));
    assert.equal(downloads, 1);
  } finally {
    await act(async () => root.unmount());
    mock.restoreAll();
    hook.deregister();
    for (const [key, value] of previous) {
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
    }
    dom.window.close();
  }
});
