import assert from 'node:assert/strict';
import test from 'node:test';
import { arcaStatus } from './arcaReview';
import { invoicePdfStatus } from '../pages/project-detail/InvoicePdfStatus';
import { invoiceWarning } from '../pages/project-detail/ExpenseView';

test('local controls, third-party matching and official outcomes remain independent', () => {
  const invoice = { id: 'pdf', path: 'original.pdf' };
  const check = { id: 'pdf', providerId: 'a', issues: [] as string[], issuer: 'third_party' as const, applied: false };
  const row = { invoice, providerId: 'a', invoicePdfChecks: [check] };
  assert.equal(invoicePdfStatus(row, invoice)?.title, 'Controles internos correctos');
  const pending = { ...row, invoicePdfChecks: [{ ...check, arca: { issuer: 'active', invoice: 'pending' } }] };
  assert.equal(invoiceWarning(pending), 'Consulta ARCA pendiente');
  assert.match(invoicePdfStatus(pending, invoice)!.tooltip, /Emisor CUIT con inscripción activa · Comprobante pendiente/);
  const reviewed = { ...check, arca: { issuer: 'active', invoice: 'confirmed' } };
  assert.equal(invoicePdfStatus({ ...row, invoicePdfChecks: [reviewed] }, invoice)?.tone, 'ok');
  assert.equal(invoicePdfStatus({ ...row, invoicePdfChecks: [{ ...reviewed, issues: ['issuer_mismatch'] }] }, invoice)?.tone, 'error');
  assert.equal(arcaStatus({ issuer: 'review', invoice: 'confirmed' })?.ok, false);
  assert.equal(arcaStatus({ issuer: 'active', invoice: 'rejected' })?.rejected, true);
  assert.equal(arcaStatus({ issuer: 'unknown', invoice: 'unknown' })?.ok, false);
  assert.match(arcaStatus({ issuer: 'active', invoice: 'retry' })!.detail, /se reintentará/);
  assert.equal(invoiceWarning({ providerId: 'a', sharedInvoices: [{ id: 'pdf' }], invoicePdfChecks: [
    { ...check, shared: true, arca: { issuer: 'review', invoice: 'confirmed' } },
  ] }), 'Revisar en ARCA');
});