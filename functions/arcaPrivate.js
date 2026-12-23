const { validCuit, GRAN_BERTA_CUIT } = require('./expenseInvoicePdf');

const caller = '305015252000-compute@developer.gserviceaccount.com';
const identity = 'goat-arca-worker@gb-goat.iam.gserviceaccount.com';
const target = 'https://us-central1-gb-goat.cloudfunctions.net/verifyArcaFiscal';
const metadata = 'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=' + encodeURIComponent(target);
const cuit = v => typeof v === 'string' && /^\d{11}$/.test(v) && validCuit(v);

function accepts(kind, input) {
  if (kind === 'issuer') return cuit(input);
  if (kind !== 'invoice' || !input || Object.keys(input).length !== 10 ||
      !Object.values(input).every(v => typeof v === 'string')) return false;
  return ['CAE', 'CAEA'].includes(input.CbteModo) && cuit(input.CuitEmisor) &&
    /^[1-9]\d{0,4}$/.test(input.PtoVta) && /^[1-9]\d{0,7}$/.test(input.CbteNro) &&
    ['1','6','11','51','201','206','211'].includes(input.CbteTipo) &&
    /^\d{8}$/.test(input.CbteFch) && /^\d{1,13}\.\d{2}$/.test(input.ImpTotal) && Number(input.ImpTotal) > 0 &&
    /^\d{14}$/.test(input.CodAutorizacion) && input.DocTipoReceptor === '80' && input.DocNroReceptor === GRAN_BERTA_CUIT;
}

// Cloud Run IAM checks the Google identity token before the handler runs.
function handler(client) {
  return async (req, res) => {
    const { kind, input } = req.body || {};
    res.set('Cache-Control', 'no-store');
    if (req.method !== 'POST' || !req.is('application/json') || Object.keys(req.body || {}).length !== 2 ||
        !accepts(kind, input)) return res.status(400).end();
    try { return res.json({ result: await client(kind, input) }); }
    catch { return res.status(503).end(); }
  };
}

async function remote(kind, input, request = fetch) {
  if (!accepts(kind, input)) return 'retry';
  try {
    const token = await request(metadata, { redirect: 'error', signal: AbortSignal.timeout(3000), headers: { 'Metadata-Flavor': 'Google' } });
    if (!token.ok || token.headers.get('metadata-flavor') !== 'Google') return 'retry';
    const response = await request(target, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(24000),
      headers: { Authorization: 'Bearer ' + await token.text(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, input }) });
    return response.ok ? (await response.json()).result : 'retry';
  } catch { return 'retry'; }
}
module.exports = { caller, identity, handler, remote };
