import assert from 'node:assert/strict';
import test from 'node:test';
import { arcaStatus } from './arcaReview';
import { invoicePdfStatus } from '../pages/project-detail/InvoicePdfStatus';
import { invoiceWarning } from '../pages/project-detail/ExpenseView';

test('local controls, third-party matching and official outcomes remain independent', () => {
  const invoice = { id: 'pdf', path: 'original.pdf' };
  const check = { id: 'pdf', providerId: 'a', issues: [] as string[], issuer: 'provider' as const, applied: false };
  const row = { invoice, providerId: 'a', invoicePdfChecks: [check] };
  assert.equal(invoicePdfStatus(row, invoice)?.title, 'Controles internos correctos');
  const pending = { ...row, invoicePdfChecks: [{ ...check, arca: { issuer: 'active', invoice: 'pending' } }] };
  assert.equal(invoiceWarning(pending), 'Consulta ARCA pendiente');
  assert.match(invoicePdfStatus(pending, invoice)!.tooltip, /Padrón del emisor al consultar · CUIT con inscripción activa · Comprobante pendiente/);
  const reviewed = { ...check, arca: { issuer: 'active', invoice: 'confirmed', relationship: 'provider' as const, classification: 'checked' as const } };
  assert.equal(invoicePdfStatus({ ...row, invoicePdfChecks: [reviewed] }, invoice)?.tone, 'ok');
  assert.equal(invoicePdfStatus({ ...row, invoicePdfChecks: [{ ...reviewed, issues: ['issuer_mismatch'] }] }, invoice)?.tone, 'error');
  assert.equal(arcaStatus({ issuer: 'review', invoice: 'confirmed' })?.ok, false);
  assert.equal(arcaStatus({ issuer: 'active', invoice: 'rejected' })?.rejected, true);
  assert.equal(arcaStatus({ issuer: 'active', invoice: 'confirmed' })?.ok, false);
  assert.equal(arcaStatus({ issuer: 'active', invoice: 'confirmed', relationship: 'unknown' })?.ok, false);
  const third = { ...reviewed, issuer: 'third_party' as const };
  assert.equal(invoiceWarning({ ...row, invoicePdfChecks: [third] }), 'Revisión especial de tercero');
  assert.match(invoicePdfStatus({ ...row, invoicePdfChecks: [third] }, invoice)!.tooltip, /aunque esté autorizado a cobrar/);
  const mixed = { ...row, sharedInvoices: [{ id: 'other' }], invoicePdfChecks: [third,
    { ...check, shared: true, id: 'other', arca: { issuer: 'review', invoice: 'rejected' } }] };
  assert.equal(invoiceWarning(mixed), 'ARCA rechazó el comprobante');
  assert.equal(arcaStatus({ issuer: 'review', invoice: 'retry', exhausted: true })?.pending, false);
  assert.match(arcaStatus({ issuer: 'review', issuerReason: 'no_active_tax', invoice: 'confirmed' })!.detail,
    /sin impuestos activos informados.*no acredita la situación al emitir/);
  assert.equal(arcaStatus({ issuer: 'unknown', invoice: 'unknown' })?.ok, false);
  assert.match(arcaStatus({ issuer: 'active', invoice: 'retry' })!.detail, /se reintentará/);
  assert.equal(invoiceWarning({ providerId: 'a', sharedInvoices: [{ id: 'pdf' }], invoicePdfChecks: [
    { ...check, shared: true, arca: { issuer: 'review', invoice: 'confirmed' } },
  ] }), 'Control fiscal observado');
});