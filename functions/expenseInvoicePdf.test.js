const assert = require('node:assert/strict');
const test = require('node:test');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const { GRAN_BERTA_CUIT, validCuit, readExpenseInvoicePdf, readInvoicePages } = require('./expenseInvoicePdf');

const invoiceA = [
  'ORIGINAL',
  'A COD. 01 FACTURA',
  'Punto de Venta: 00003 Comp. Nro: 00000192',
  'CUIT: 20-12345678-6',
  'Periodo Facturado Desde: 01/12/2026',
  'CUIT: ' + GRAN_BERTA_CUIT + ' Apellido y Nombre / Razon Social: GRAN BERTA SRL',
  'Importe Neto Gravado: $ 200.000,00',
  'IVA 21%: $ 42.000,00',
  'Importe Otros Tributos: $ 0,00',
  'Importe Total: $ 242.000,00',
  'CAE N°: 12345678901234',
];

const expected = { issuerCuit: '20123456786', recipientCuit: GRAN_BERTA_CUIT, number: 'A 00003-00000192',
  netCents: 20000000, vatCents: 4200000, totalCents: 24200000 };

test('lee facturas A, con copias del mismo folio, y C sin IVA', () => {
  assert(validCuit(GRAN_BERTA_CUIT));
  assert.deepEqual(readInvoicePages([invoiceA.join('\n'), invoiceA.join('\n').replace('ORIGINAL', 'DUPLICADO')]), expected);
  const invoiceC = invoiceA.filter(row => !/Neto Gravado|IVA 21/.test(row))
    .map(row => row.replace('A COD. 01', 'C COD. 011'));
  assert.deepEqual(readInvoicePages([invoiceC.join('\n')]), { ...expected, number: 'C 00003-00000192', vatCents: 0, netCents: 24200000 });
});

test('sólo resta IVA y conserva otros tributos expresados en el PDF', () => {
  const text = invoiceA.join('\n').replace('Tributos: $ 0,00', 'Tributos: $ 10.000,00').replace('242.000,00', '252.000,00');
  assert.deepEqual(readInvoicePages([text]), { ...expected, netCents: 21000000, totalCents: 25200000 });
});

test('identifica escaneos, importes ambiguos, moneda extranjera y documentos mezclados', () => {
  assert.deepEqual(readInvoicePages(['']), { issue: 'no_text' });
  const text = invoiceA.join('\n');
  assert.equal(readInvoicePages([text.replace('42.000,00', '41.500,00')]).issue, 'ambiguous_amount');
  assert.equal(readInvoicePages([text.replace('IVA 21%: $ 42.000,00\n', '')]).issue, 'ambiguous_amount');
  assert.equal(readInvoicePages([text + '\nMoneda: USD']).issue, 'foreign_currency');
  assert.equal(readInvoicePages([text, text.replace('00000192', '00000193')]).issue, 'unrecognized');
  assert.equal(readInvoicePages([text.replace('20123456786', '20123456787').replace('20-12345678-6', '20-12345678-7')]).issue, 'issuer_unreadable');
  assert.equal(readInvoicePages([text.replace(GRAN_BERTA_CUIT, '33715736540')]).issue, 'recipient_unreadable');
  assert.equal(readInvoicePages([text.replace('FACTURA', 'PRESUPUESTO')]).issue, 'unrecognized');
});

test('extrae el texto de un PDF real con coordenadas, aunque su orden interno sea distinto', async () => {
  const document = await PDFDocument.create();
  const page = document.addPage([600, 800]);
  const font = await document.embedFont(StandardFonts.Helvetica);
  // The drawing order intentionally differs from the visual order of the rows.
  invoiceA.map((line, index) => ({ line, index })).reverse().forEach(({ line, index }) => {
    const y = 760 - 22 * index;
    if (index === 2) {
      page.drawText('Comp. Nro: 00000192', { x: 260, y, font, size: 11 });
      page.drawText('Punto de Venta: 00003', { x: 35, y, font, size: 11 });
    } else page.drawText(line, { x: 35, y, font, size: 11 });
  });
  assert.deepEqual(await readExpenseInvoicePdf(Buffer.from(await document.save())), expected);
  const empty = await PDFDocument.create();
  empty.addPage();
  assert.equal((await readExpenseInvoicePdf(Buffer.from(await empty.save()))).issue, 'no_text');
});

test('lee una factura con referencia a presupuesto, importes en ARS y neto con descuento', () => {
  const text = invoiceA.map(line => line.replace('Importe Neto Gravado: $', 'Importe Neto Gravado c/ Dto: ARS')
    .replace('IVA 21%: $', 'IVA 21%: ARS').replace('Importe Total: $', 'Importe Total: ARS')).join('\n')
    + '\nServicio conforme a presupuesto aprobado';
  assert.deepEqual(readInvoicePages([text]), expected);
  for (const heading of ['PRESUPUESTO', 'FACTURA PROFORMA', 'NOTA DE CREDITO A',
    'PRESUPUESTO 1234', 'NOTA DE CRÉDITO A 00001-00000001', 'PRESUPUESTO N° 123', 'PRESUPUESTO Nº 123']) {
    assert.equal(readInvoicePages([heading + '\n' + text]).issue, 'unrecognized');
  }
  assert.equal(readInvoicePages([text.replace('42.000,00', '41.500,00')]).issue, 'ambiguous_amount');
  assert.equal(readInvoicePages([text.replace('242.000,00', '242.000,02')]).issue, 'ambiguous_amount');
});
