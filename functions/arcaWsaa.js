const { randomInt } = require('node:crypto');
const { XMLParser, XMLValidator } = require('fast-xml-parser');
const { GRAN_BERTA_CUIT } = require('./expenseInvoicePdf');
const { post } = require('./arcaSoap');

const endpoint = { url: 'https://wsaa.afip.gov.ar/ws/services/LoginCms', action: '' };
const parser = new XMLParser({ removeNSPrefix: true, parseTagValue: false });
const minute = 60000;
function parse(xml) {
  if (typeof xml !== 'string' || xml.length > 524288 || /<!DOCTYPE|<!ENTITY/i.test(xml)
      || XMLValidator.validate(xml) !== true) throw Error('WSAA_XML');
  return parser.parse(xml);
}

function signedRequest({ certificatePem, keyPem }, service, now, id) {
  const forge = require('node-forge');
  const cert = forge.pki.certificateFromPem(certificatePem);
  const key = forge.pki.privateKeyFromPem(keyPem);
  if (cert.validity.notBefore.getTime() > now || cert.validity.notAfter.getTime() <= now
      || key.n.bitLength() < 2048 || !cert.publicKey.n.equals(key.n) || !cert.publicKey.e.equals(key.e))
    throw Error('WSAA_CERT');
  const tra = '<loginTicketRequest version="1.0"><header><uniqueId>' + id +
    '</uniqueId><generationTime>' + new Date(now - 5 * minute).toISOString() +
    '</generationTime><expirationTime>' + new Date(now + 10 * minute).toISOString() +
    '</expirationTime></header><service>' + service + '</service></loginTicketRequest>';
  const message = forge.pkcs7.createSignedData();
  message.content = forge.util.createBuffer(tra, 'utf8');
  message.addCertificate(cert);
  message.addSigner({ key, certificate: cert, digestAlgorithm: forge.pki.oids.sha256 });
  message.sign();
  const cms = forge.util.encode64(forge.asn1.toDer(message.toAsn1()).getBytes());
  return '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>' +
    '<loginCms xmlns="http://wsaa.view.sua.dvadac.desein.afip.gov"><in0>' + cms +
    '</in0></loginCms></soap:Body></soap:Envelope>';
}

// Single process, memory only. On restart an already issued ticket may still
// be valid at WSAA. Do not bypass that refusal or persist a bearer credential.
function createWsaa({ material, transport = post, clock = Date.now }) {
  const cache = new Map();
  return async (service, represented) => {
    if (represented !== GRAN_BERTA_CUIT || !['wscdc', 'ws_sr_constancia_inscripcion'].includes(service))
      throw Error('WSAA_SCOPE');
    const now = clock(), last = cache.get(service);
    if (last?.until > now) return last.promise;
    const slot = { until: now + minute };
    cache.set(service, slot);
    slot.promise = (async () => {
      try {
        const id = randomInt(1, 0x100000000);
        const body = signedRequest(await material(), service, now, id);
        const soap = parse(await transport(endpoint, body)).Envelope?.Body;
        if (!soap || soap.Fault) throw Error();
        const ticket = parse(soap.loginCmsResponse?.loginCmsReturn).loginTicketResponse;
        const expiry = Date.parse(ticket?.header?.expirationTime);
        const { token, sign } = ticket?.credentials || {};
        if (ticket?.header?.uniqueId !== String(id) || !Number.isFinite(expiry) || expiry < clock() + minute
          || typeof token !== 'string' || !token.trim() || typeof sign !== 'string' || !sign.trim()) throw Error();
        slot.until = expiry - minute;
        return { token, sign };
      } catch {
        slot.until = clock() + minute;
        throw Error('WSAA_UNAVAILABLE');
      }
    })();
    return slot.promise;
  };
}
module.exports = { createWsaa };
