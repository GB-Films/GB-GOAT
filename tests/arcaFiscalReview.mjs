import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../functions/package.json', import.meta.url));
const { PDFDocument, StandardFonts } = require('pdf-lib');
const { GRAN_BERTA_CUIT } = require('../functions/expenseInvoicePdf');
const { createArcaClient } = require('../functions/arcaSoap');
const { createArcaReview } = require('../functions/arcaReview');

const outside = '20333333334';
const services = [
  { issuer: '20222222223', billed: 500000, cost: 500000, applied: 0, collectionName: 'budgetItems' },
  { issuer: outside, billed: 525000, cost: 525000, applied: 525000, collectionName: 'areaExpenses' },
  { issuer: outside, billed: 90000, cost: 450000, applied: 90000, collectionName: 'budgetItems' },
  { issuer: '20444444445', billed: 800000, cost: 800000, applied: 800000, collectionName: 'areaExpenses' },
];

async function samplePdf(issuer, seq, billed) {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([600, 800]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  ['C COD. 011 FACTURA', 'Punto de Venta: 00099 Comp. Nro: ' + seq,
    'CUIT EMISOR: ' + issuer, 'CUIT RECEPTOR: ' + GRAN_BERTA_CUIT,
    'Fecha de Emision: 01/01/2025', 'Importe Total: $ ' + billed + ',00', 'CAE: 0000000000000' + seq,
  ].forEach((text, i) => page.drawText(text, { x: 32, y: 740 - i * 24, font, size: 12 }));
  return Buffer.from(await pdf.save());
}

export async function exerciseFiscalReview(db) {
  assert(process.env.FIRESTORE_EMULATOR_HOST && db.projectId.startsWith('demo-'));
  const files = new Map(), rows = [], ledger = [], calls = [], projects = ['sample-a', 'sample-b', 'sample-a', 'sample-c'];
  let now = Date.now(), unavailable = true;
  const soap = payload => '<Envelope><Body>' + payload + '</Body></Envelope>';
  const client = createArcaClient({ getTicket: async () => ({ token: 'fixture', sign: 'simulation' }),
    transport: async ({ service }, xml) => {
      if (service === 'wscdc') {
        const echoed = xml.split('<CmpReq>')[1].split('</CmpReq>')[0];
        calls.push('invoice-' + echoed.match(/<CbteNro>(\d+)/)[1]);
        return soap('<ComprobanteConstatarResponse><ComprobanteConstatarResult><CmpResp>' + echoed +
          '</CmpResp><Resultado>A</Resultado></ComprobanteConstatarResult></ComprobanteConstatarResponse>');
      }
      const id = xml.match(/<idPersona>(\d+)/)[1];
      calls.push('issuer-' + id);
      if (unavailable && id === outside) throw Error('test outage');
      const taxes = id === outside ? '<datosMonotributo><impuesto><idImpuesto>20</idImpuesto>' +
        '<estadoImpuesto>AC</estadoImpuesto></impuesto></datosMonotributo>' : '';
      return soap('<getPersona_v2Response><personaReturn><datosGenerales><tipoClave>CUIT</tipoClave><idPersona>' +
        id + '</idPersona><estadoClave>ACTIVO</estadoClave></datosGenerales>' + taxes + '</personaReturn></getPersona_v2Response>');
    },
  });
  const worker = createArcaReview({ db, client, clock: () => now,
    storage: { inspectFile: async path => files.get(path).info, downloadFile: async path => files.get(path).bytes } });
  const initialJobs = (await db.collection('arcaReviewJobs').get()).size;
  for (const [i, sample] of services.entries()) {
    const { issuer, billed, cost, applied, collectionName } = sample;
    const projectId = projects[i], itemId = 'expense-' + i, id = 'file-' + i;
    const scope = { projectId, collectionName, itemId };
    const shared = issuer === outside;
    const providerId = shared ? 'performer' : 'vendor-' + i;
    await db.doc('providers/' + providerId).set({ cuit: shared ? '20123456786' : issuer, type: 'persona' });
    const path = shared ? 'providerFinance/' + providerId + '/' + id + '/sample.pdf' :
      'projects/' + projectId + '/areas/sample/facturas/' + id + '.pdf';
    const bytes = await samplePdf(issuer, i + 1, billed);
    files.set(path, { bytes, info: { size: bytes.length, contentType: 'application/pdf', generation: '1',
      metadata: { ...scope, areaFolder: 'sample' } } });
    const ref = db.doc('projects/' + projectId + '/' + collectionName + '/' + itemId);
    const file = { id, path, contentType: 'application/pdf' };
    const row = { providerId, area: 'sample', total: cost, quantity: 1, unitPrice: cost, paid: cost === applied,
      paymentHistory: applied ? [{ id: 'existing-' + i, amount: applied }] : [],
      ...(shared ? { sharedInvoices: [{ id, thirdPartyAuthorizationId: 'signed', amountCents: billed * 100 }] } :
        { invoice: file, invoices: [file] }) };
    if (shared) {
      const record = { kind: 'invoice', status: 'active', providerId, issuerCuit: issuer, recipientCuit: GRAN_BERTA_CUIT,
        number: 'C 00099-0000000' + (i + 1), thirdPartyAuthorizationId: 'signed', file,
        allocations: [{ ...scope, amountCents: billed * 100 }], settlements: { original: [scope] } };
      const financialRef = db.doc('providerFinancialRecords/' + id);
      await financialRef.set(record);
      ledger.push({ financialRef, record });
    }
    await ref.set(row);
    const event = { params: scope, data: { before: { data: () => undefined }, after: await ref.get() } };
    await worker.changed(event);
    await worker.changed(event);
    rows.push({ ref, event, row });
  }
  const read = async () => Promise.all(rows.map(async ({ ref }) => (await ref.get()).data().invoicePdfChecks[0].arca));
  assert.equal((await db.collection('arcaReviewJobs').get()).size - initialJobs, 4);
  assert.equal(calls.length, 0);
  assert.deepEqual((await read()).map(r => r.invoice), Array(4).fill('pending'));
  assert.equal(await worker.batch(), 4);
  const initial = await read();
  assert.deepEqual(initial.map(r => r.classification), ['observed', 'third_party_review', 'third_party_review', 'observed']);
  assert.deepEqual(initial.map(r => r.issuer), ['review', 'retry', 'retry', 'review']);
  assert.equal(initial[0].issuerReason, 'no_active_tax');
  assert.equal(initial[3].issuerReason, 'no_active_tax');
  assert.equal(await worker.batch(), 0);
  unavailable = false;
  now += 3 * 60000;
  assert.equal(await worker.batch(), 2);
  const final = await read();
  assert.deepEqual(final.map(r => r.invoice), Array(4).fill('confirmed'));
  assert.deepEqual(final.map(r => r.issuer), ['review', 'active', 'active', 'review']);
  assert.deepEqual(final.map(r => r.classification), initial.map(r => r.classification));
  assert.equal(calls.filter(c => c === 'issuer-' + outside).length, 2);
  assert.equal(calls.length, 8);
  assert.equal(new Set(calls.filter(c => c.startsWith('invoice-'))).size, 4);
  for (const { ref, row, event } of rows) {
    await worker.changed(event);
    const { invoicePdfChecks, ...financial } = (await ref.get()).data();
    assert.deepEqual(financial, row);
    assert.equal(invoicePdfChecks.length, 1);
    assert.doesNotMatch(JSON.stringify(invoicePdfChecks), /0000000000000|issuerCuit|recipientCuit|deductible|creditVat/);
  }
  for (const { financialRef, record } of ledger) assert.deepEqual((await financialRef.get()).data(), record);
  assert.equal(await worker.batch(), 0);
  console.log('PASS four synthetic C invoices, two shared third-party folios, one outage, four WSCDC calls, unchanged balances and payments.');
}
