// Server-only SOAP 1.1 adapter. Only the worker can supply a WSAA ticket.
// Neither the SOAP response, the XML request nor transport errors are evidence.
const https = require('node:https');
const { XMLParser, XMLValidator } = require('fast-xml-parser');
const { GRAN_BERTA_CUIT, validCuit } = require('./expenseInvoicePdf');

const ns = 'http://servicios1.afip.gob.ar/wscdc/';
const services = {
  issuer: { url: 'https://aws.arca.gob.ar/sr-padron/webservices/personaServiceA5',
    service: 'ws_sr_constancia_inscripcion', action: '' },
  invoice: { url: 'https://servicios1.afip.gov.ar/WSCDC/service.asmx',
    service: 'wscdc', action: ns + 'ComprobanteConstatar' },
};
const typeCodes = { A: 1, B: 6, C: 11, M: 51, 'FCE-A': 201, 'FCE-B': 206, 'FCE-C': 211 };
function voucher(parsed) {
  const m = /^(A|B|C|M|FCE-[ABC]) (\d{5})-(\d{8})$/.exec(parsed.number);
  const a = parsed.arca;
  if (parsed.issue || !validCuit(parsed.issuerCuit) || parsed.recipientCuit !== GRAN_BERTA_CUIT
    || !m || !Number(m[2]) || !Number(m[3]) || !a || !['CAE', 'CAEA'].includes(a.mode)
    || !/^\d{14}$/.test(a.authorization) || !/^\d{8}$/.test(a.date)
    || !Number.isSafeInteger(parsed.totalCents) || parsed.totalCents <= 0 || parsed.totalCents >= 1e15) return null;
  return { CbteModo: a.mode, CuitEmisor: parsed.issuerCuit, PtoVta: String(Number(m[2])),
    CbteTipo: String(typeCodes[m[1]]), CbteNro: String(Number(m[3])), CbteFch: a.date,
    ImpTotal: Math.floor(parsed.totalCents / 100) + '.' + String(parsed.totalCents % 100).padStart(2, '0'),
    CodAutorizacion: a.authorization, DocTipoReceptor: '80', DocNroReceptor: parsed.recipientCuit };
}

const escape = v => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const tags = fields => Object.entries(fields).map(([k, v]) => '<' + k + '>' + escape(v) + '</' + k + '>').join('');
function envelope(kind, input, ticket) {
  const { token, sign } = ticket;
  if (!token || !sign) throw Error('ARCA_AUTH');
  const payload = kind === 'issuer'
    ? '<a5:getPersona_v2 xmlns:a5="http://a5.soap.ws.server.puc.sr/">' +
      tags({ token, sign, cuitRepresentada: GRAN_BERTA_CUIT, idPersona: input }) + '</a5:getPersona_v2>'
    : '<ComprobanteConstatar xmlns="' + ns + '"><Auth>' +
      tags({ Token: token, Sign: sign, Cuit: GRAN_BERTA_CUIT }) +
      '</Auth><CmpReq>' + tags(input) + '</CmpReq></ComprobanteConstatar>';
  return '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>' +
    payload + '</soap:Body></soap:Envelope>';
}

const parser = new XMLParser({ removeNSPrefix: true, parseTagValue: false, processEntities: false });
function classify(kind, input, xml, detailed = false) {
  if (typeof xml !== 'string' || xml.length > 524288 || /<!DOCTYPE|<!ENTITY/i.test(xml)
      || XMLValidator.validate(xml) !== true) return 'retry';
  const body = parser.parse(xml)?.Envelope?.Body;
  if (!body || typeof body !== 'object' || 'Fault' in body) return 'retry';
  if (kind === 'issuer') {
    const person = body.getPersona_v2Response?.personaReturn;
    const p = person?.datosGenerales;
    const observed = reason => detailed ? { status: 'review', reason } : 'review';
    if (p?.idPersona && p.idPersona !== input) return 'retry';
    if (!p || p.idPersona !== input || p.tipoClave !== 'CUIT') return person?.errorConstancia ? observed('unconfirmed') : 'retry';
    if (person.errorConstancia || person.errorRegimenGeneral || person.errorMonotributo) return observed('unconfirmed');
    if (p.estadoClave !== 'ACTIVO') return observed('key_not_confirmed');
    // An active identity alone (or employer-only registration) does not suffice.
    const taxes = [person.datosRegimenGeneral, person.datosMonotributo]
      .flatMap(group => group?.impuesto ?? []);
    const relevant = taxes.filter(tax => ['30', '32', '20'].includes(tax?.idImpuesto));
    if (taxes.some(tax => !tax?.idImpuesto || !tax?.estadoImpuesto)) return observed('unconfirmed');
    if (!taxes.some(tax => tax.estadoImpuesto === 'AC')) return observed('no_active_tax');
    if (!relevant.length) return observed('no_relevant_tax');
    if (relevant.some(tax => tax.estadoImpuesto !== 'AC')
      || new Set(relevant.map(tax => tax.idImpuesto)).size !== 1) return observed('unconfirmed');
    return 'active';
  }
  const result = body.ComprobanteConstatarResponse?.ComprobanteConstatarResult;
  if (!result || result.Errors) return 'retry';
  // WSCDC also sends this exact placeholder when there is no event message.
  if (result.Events !== undefined && JSON.stringify(result.Events) !== '{"Evt":{"Code":"0"}}') return 'retry';
  const echo = result.CmpResp;
  if (!echo || !Object.entries(input).every(([key, value]) => key === 'ImpTotal'
    ? typeof echo[key] === 'string' && /^\d+(\.\d{1,2})?$/.test(echo[key]) && Number(echo[key]).toFixed(2) === value
    : value === echo[key])) return 'retry';
  if (result.Resultado === 'R') return 'rejected';
  if (result.Resultado !== 'A') return 'retry';
  return result.Observaciones ? 'review' : 'confirmed';
}

function post({ url, action }, xml) {
  return new Promise((resolve, reject) => {
    const fail = () => reject(Error('ARCA_UNAVAILABLE'));
    const req = https.request(url, { method: 'POST', minVersion: 'TLSv1.2', rejectUnauthorized: true,
      ciphers: 'ECDHE+AESGCM:ECDHE+CHACHA20', signal: AbortSignal.timeout(6000),
      headers: { SOAPAction: '"' + action + '"', 'Content-Type': 'text/xml; charset=utf-8' } }, res => {
      if (res.statusCode !== 200) { res.destroy(); fail(); return; }
      const chunks = [];
      let size = 0;
      res.on('data', chunk => {
        size += chunk.length;
        if (size > 524288) { res.destroy(); fail(); return; }
        chunks.push(chunk);
      });
      res.on('error', fail);
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    req.on('error', fail);
    req.end(xml);
  });
}

function createArcaClient({ getTicket, transport = post }) {
  if (typeof getTicket !== 'function') return null;
  return async (kind, input) => {
    try {
      const service = services[kind];
      const ticket = await getTicket(service.service, GRAN_BERTA_CUIT);
      return classify(kind, input, await transport(service, envelope(kind, input, ticket)), true);
    } catch { return 'retry'; }
  };
}
module.exports = { voucher, createArcaClient, classify, post };
