const { test } = require('node:test');
const assert = require('node:assert/strict');
const { XMLParser } = require('fast-xml-parser');
const forge = require('node-forge');
const { readInvoicePages, GRAN_BERTA_CUIT } = require('./expenseInvoicePdf');
const { createArcaClient, classify, voucher } = require('./arcaSoap');
const { createWsaa } = require('./arcaWsaa');
const { createArcaReview } = require('./arcaReview');

const issuer = '20123456786';
const pdf = [
  'A COD. 001 FACTURA', 'Punto de Venta: 00001 Comp. Nro: 00000008', 'CUIT EMISOR: ' + issuer,
  'CUIT RECEPTOR: ' + GRAN_BERTA_CUIT, 'Importe Neto Gravado: $ 200000,00',
  'IVA 21%: $ 42000,00', 'Importe Total: $ 242000,00', 'CAE N°: 98765432101234',
  'Fecha de Emisión: 16/12/2026', 'Fecha de Vto. de CAE: 26/12/2026',
].join('\n');
const read = (...pages) => readInvoicePages(pages, { forArca: true });
const req = voucher(read(pdf));
const wrap = body => '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>' + body + '</s:Body></s:Envelope>';
const tax = (id, status = 'AC') => '<impuesto><idImpuesto>' + id + '</idImpuesto><estadoImpuesto>' + status + '</estadoImpuesto></impuesto>';
const issuerXml = (taxes, status = 'ACTIVO', id = issuer, error = '', group = 'datosRegimenGeneral') =>
  wrap('<getPersona_v2Response><personaReturn><datosGenerales><tipoClave>CUIT</tipoClave><idPersona>' + id +
    '</idPersona><estadoClave>' + status + '</estadoClave></datosGenerales><' + group + '>' + taxes +
    '</' + group + '>' + error + '</personaReturn></getPersona_v2Response>');
const response = (code, extra = '', echo = req) => wrap('<ComprobanteConstatarResponse><ComprobanteConstatarResult><CmpResp>' +
  Object.entries(echo).map(([k, v]) => '<' + k + '>' + v + '</' + k + '>').join('') +
  '</CmpResp><Resultado>' + code + '</Resultado>' + extra + '</ComprobanteConstatarResult></ComprobanteConstatarResponse>');

test('only the opted-in parser extracts the CAE and issue date. Gross, not the expense price, goes to WSCDC', () => {
  assert(!JSON.stringify(readInvoicePages([pdf])).includes('98765432101234'));
  assert.equal(req.CodAutorizacion, '98765432101234');
  assert.equal(req.CbteFch, '20261216');
  assert.equal(req.ImpTotal, '242000.00');
  assert.equal(req.DocTipoReceptor, '80');
  assert.equal(req.DocNroReceptor, GRAN_BERTA_CUIT);
  assert.equal(voucher(read(pdf.replace('CAE N°', 'CAEA N°'))).CbteModo, 'CAEA');
  for (const bad of [pdf.replace('16/12', '31/02'), pdf.replace('Emisión', 'Vencimiento'),
    pdf + '\nCAE: 12345678901234', pdf + '\nMoneda: USD', pdf.replace(GRAN_BERTA_CUIT, issuer)]) {
    assert.equal(voucher(read(bad)), null);
  }
  assert.equal(voucher(read(pdf, pdf.replace('98765432101234', '12345678901234'))), null);
});

test('an active identity without taxes, employer alone, inactive, ambiguous or inconsistent CUIT never passes', () => {
  const consult = (...args) => classify('issuer', issuer, issuerXml(...args));
  for (const taxes of ['', tax(301), tax(30, 'BA'), tax(30) + tax(20), tax(20) + tax(20, 'BA'), tax(30) + '<impuesto/>'])
    assert.equal(consult(taxes), 'review');
  assert.equal(consult(tax(30), 'INACTIVO'), 'review');
  assert.equal(consult(tax(20), 'ACTIVO', GRAN_BERTA_CUIT), 'retry');
  assert.equal(consult(tax(30), 'ACTIVO', issuer, '<errorConstancia>error</errorConstancia>'), 'review');
  assert.equal(consult(tax(30) + tax(301)), 'active');
  assert.equal(consult(tax(20), 'ACTIVO', issuer, '', 'datosMonotributo'), 'active');
});

test('current registry reasons and explicit rejection stay independent from review of a third party', () => {
  const { classifyReview } = require('./arcaReview');
  const info = taxes => classify('issuer', issuer, issuerXml(taxes), true);
  assert.deepEqual(info(''), { status: 'review', reason: 'no_active_tax' });
  assert.equal(info(tax(301)).reason, 'no_relevant_tax');
  const verified = { issuer: 'active', invoice: 'confirmed', relationship: 'provider' };
  assert.equal(classifyReview(verified), 'checked');
  assert.equal(classifyReview({ ...verified, relationship: 'unknown' }), 'observed');
  assert.equal(classifyReview({ ...verified, recordMismatch: true }), 'observed');
  assert.equal(classifyReview({ ...verified, issuer: 'review' }), 'observed');
  assert.equal(classifyReview({ ...verified, invoice: 'review' }), 'observed');
  assert.equal(classifyReview({ ...verified, invoice: 'retry' }), 'pending');
  assert.equal(classifyReview({ ...verified, invoice: 'retry', exhausted: true }), 'observed');
  assert.equal(classifyReview({ ...verified, relationship: 'third_party' }), 'third_party_review');
  assert.equal(classifyReview({ ...verified, relationship: 'third_party', invoice: 'rejected' }), 'rejected');
  assert.equal(classifyReview({ ...verified, issuer: 'rejected' }), 'observed');
});

test('WSCDC correlates every echoed field, distinguishes rejection, observations and service errors', () => {
  const result = xml => classify('invoice', req, xml);
  assert.equal(result(response('A')), 'confirmed');
  const empty = '<Events><Evt><Code>0</Code></Evt></Events>';
  assert.equal(result(response('A', empty)), 'confirmed');
  assert.equal(result(response('A', empty + '<Observaciones><Obs>1</Obs></Observaciones>')), 'review');
  assert.equal(result(response('A', empty, { ...req, ImpTotal: '0' })), 'retry');
  assert.equal(result(response('A', empty + '<Errors><Err>1</Err></Errors>')), 'retry');
  for (const event of [empty.replace('0', '1'), empty.replace('0', '00'), empty + empty,
    empty.replace('</Evt>', '<Msg>warning</Msg></Evt>'), empty.replace('</Evt>', '<Msg/></Evt>'),
    empty.replace('</Events>', '<Evt><Code>0</Code></Evt></Events>'), '<Events/>']) {
    assert.equal(result(response('A', event)), 'retry');
  }
  assert.equal(result(response('R', '<Observaciones><Obs>1</Obs></Observaciones>')), 'rejected');
  assert.equal(result(response('A', '<Observaciones><Obs>1</Obs></Observaciones>')), 'review');
  for (const k of Object.keys(req)) assert.equal(result(response('A', '', { ...req, [k]: '0' })), 'retry');
  for (const xml of [response('R', '<Errors><Err>1</Err></Errors>'), response('X'), '<invalid',
    wrap('<s:Fault>error</s:Fault>'), '<!DOCTYPE foo>' + response('A')]) assert.equal(result(xml), 'retry');
});

test('no configuration means no worker, no database, no outgoing calls', async () => {
  const inactive = createArcaReview({});
  assert.equal(await inactive.batch(), 0);
  assert.deepEqual(await inactive.beforePayment({}, {}), { enabled: false });
  await inactive.changed({});
  assert.equal(createArcaClient({}), null);
});

test('WSAA signs only the ephemeral login request, isolates services, caches in memory and fails closed on restart', async () => {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date(Date.now() - 60000);
  cert.validity.notAfter = new Date(Date.now() + 86400000);
  cert.setSubject([{ name: 'commonName', value: 'fixture.test' }]);
  cert.setIssuer(cert.subject.attributes);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const material = () => ({ certificatePem: forge.pki.certificateToPem(cert), keyPem: forge.pki.privateKeyToPem(keys.privateKey) });
  let now = Date.now();
  let alter = x => x;
  const services = [];
  const getTicket = createWsaa({ material, clock: () => now, transport: async (service, xml) => {
    assert.equal(service.url, 'https://wsaa.afip.gov.ar/ws/services/LoginCms');
    const cms = new XMLParser({ removeNSPrefix: true }).parse(xml).Envelope.Body.loginCms.in0;
    const msg = forge.pkcs7.messageFromAsn1(forge.asn1.fromDer(forge.util.decode64(cms)));
    const data = msg.rawCapture.content.value[0].value;
    const digest = forge.md.sha256.create().update(data).digest().bytes();
    assert(cert.publicKey.verify(digest, msg.rawCapture.signerInfos[0].value.at(-1).value));
    const request = new XMLParser().parse(data).loginTicketRequest;
    services.push(request.service);
    const result = '<loginTicketResponse><header><source>CN=wsaa, O=AFIP, C=AR, SERIALNUMBER=CUIT 33693450239</source>' +
      '<destination>SERIALNUMBER=CUIT ' + GRAN_BERTA_CUIT + ', CN=goat</destination>' +
      '<generationTime>' + new Date(now).toISOString() + '</generationTime><uniqueId>0' +
      '</uniqueId><expirationTime>' + new Date(now + 3600000).toISOString() +
      '</expirationTime></header><credentials><token>fixture</token><sign>dummy</sign></credentials></loginTicketResponse>';
    return wrap('<loginCmsResponse><loginCmsReturn>' + alter(result).replaceAll('<', '&lt;').replaceAll('>', '&gt;') + '</loginCmsReturn></loginCmsResponse>');
  } });
  const client = createArcaClient({ getTicket, transport: async (endpoint, xml) => {
    assert(!xml.includes('PRIVATE KEY'));
    if (endpoint.service === 'wscdc') {
      assert(xml.includes('<ImpTotal>242000.00</ImpTotal>'));
      return response('A');
    }
    assert(xml.includes('<idPersona>' + issuer + '</idPersona>'));
    return issuerXml(tax(30));
  } });
  assert.deepEqual(await Promise.all([client('invoice', req), client('invoice', req), client('issuer', issuer)]), ['confirmed', 'confirmed', 'active']);
  assert.deepEqual(services.sort(), ['ws_sr_constancia_inscripcion', 'wscdc']);
  now += 3600000;
  assert.equal(await client('invoice', req), 'confirmed');
  assert.equal(services.length, 3);
  await assert.rejects(getTicket('unauthorized', GRAN_BERTA_CUIT), /WSAA_SCOPE/);
  for (const [from, to] of [['CN=goat', 'CN=wrong'], ['CN=wsaa', 'CN=fake'], ['<uniqueId>0', '<uniqueId>4294967296'],
    ['<uniqueId>0', '<uniqueId>-1'], ['<generationTime>', '<generationTime>invalid'], ['<expirationTime>', '<expirationTime>invalid'],
    ['<generationTime>202', '<generationTime>209']]) {
    alter = x => x.replace(from, to);
    await assert.rejects(getTicket('ws_sr_constancia_inscripcion', GRAN_BERTA_CUIT), /WSAA_UNAVAILABLE/);
    now += 60001;
  }
  const restarted = createWsaa({ material, transport: async () => wrap('<s:Fault>alreadyAuthenticated</s:Fault>') });
  await assert.rejects(restarted('wscdc', GRAN_BERTA_CUIT), /^Error: WSAA_UNAVAILABLE$/);
});

test('private bridge accepts only fiscal inputs, uses authenticated fixed transport and fails closed', async () => {
  const { remote, handler } = require('./arcaPrivate');
  const calls = [];
  const invoke = handler(async (kind, input) => { calls.push([kind, input]); return 'confirmed'; });
  const res = { set() {}, status(n) { this.code = n; return this; }, end() {}, json(v) { this.value = v; } };
  const run = body => invoke({ method: 'POST', is: () => true, body }, res);
  for (const input of [{ ...req, DocNroReceptor: issuer }, { ...req, extra: 'x' }, { ...req, CbteTipo: '<x>' }, {}]) {
    await run({ kind: 'invoice', input });
    assert.equal(res.code, 400);
  }
  await run({ kind: 'issuer', input: issuer, path: 'unrelated' });
  assert.equal(calls.length, 0);
  const request = async (url, options) => {
    assert.equal(options.redirect, 'error');
    if (url.startsWith('http://metadata.google.internal/')) return new Response('example', { headers: { 'Metadata-Flavor': 'Google' } });
    assert.equal(url, 'https://us-central1-gb-goat.cloudfunctions.net/verifyArcaFiscal');
    assert.equal(options.headers.Authorization, 'Bearer example');
    await run(JSON.parse(options.body));
    return Response.json(res.value);
  };
  assert.equal(await remote('invoice', req, request), 'confirmed');
  assert.deepEqual(calls, [['invoice', req]]);
  assert.equal(await remote('issuer', issuer, async () => new Response('', { status: 403 })), 'retry');
  assert.equal(await remote('issuer', issuer, async () => { throw Error(); }), 'retry');
});
