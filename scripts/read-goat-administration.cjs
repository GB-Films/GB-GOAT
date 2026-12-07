const fs = require('node:fs');
const { createRequire } = require('node:module');
const { GoogleAuth, Compute } = createRequire(require.resolve('../functions/package.json'))('google-auth-library');

async function identityToken(audience) {
  const configPath = process.env.GOAT_ADMIN_READ_FEDERATION_CONFIG;
  if (!configPath) {
    // The managed path never falls back to a desktop OAuth profile or a key.
    return new Compute().fetchIdToken(audience);
  }
  const credentials = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  if (credentials.type !== 'external_account' || credentials.service_account_impersonation_url)
    throw new Error('La configuración debe ser federada y usar intercambio directo de identidad.');
  const account = process.env.GOAT_ADMIN_READ_CALLER;
  if (!/^[a-z0-9._-]+@[a-z0-9.-]+\.iam\.gserviceaccount\.com$/.test(account || ''))
    throw new Error('Falta la identidad de servicio del llamante federado.');
  const auth = new GoogleAuth({ credentials, scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
  const result = await auth.request({
    url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(account)}:generateIdToken`,
    method: 'POST',
    data: { audience, includeEmail: true },
    timeout: 15000,
  });
  return result.data.token;
}

async function main() {
  const [kind, projectId, collection, itemId, ...extra] = process.argv.slice(2);
  const needsRow = kind === 'provider' || kind === 'authorizations';
  const id = value => typeof value === 'string' && /^[\w-]{1,160}$/.test(value);
  if (!['project', 'provider', 'authorizations', 'contracts'].includes(kind) || !id(projectId) || extra.length
    || (needsRow ? !['budgetItems', 'areaExpenses'].includes(collection) || !id(itemId) : collection !== undefined))
    throw new Error('Uso: node scripts/read-goat-administration.cjs <project|provider|authorizations|contracts> <proyecto> [colección fila]');
  const audience = process.env.GOAT_ADMIN_READ_URL;
  if (!/^https:\/\/[a-z0-9.-]+\.run\.app$/.test(audience || '')) throw new Error('Falta la URL privada de Cloud Run.');
  const url = new URL(audience);
  url.searchParams.set('kind', kind);
  url.searchParams.set('projectId', projectId);
  if (needsRow) { url.searchParams.set('collection', collection); url.searchParams.set('itemId', itemId); }
  let token;
  try { token = await identityToken(audience); } catch {
    throw new Error('No se pudo obtener una identidad administrada o federada. Revisá el aprovisionamiento del llamante.');
  }
  if (typeof token !== 'string' || !token) throw new Error('La identidad no devolvió un token válido.');
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}`, 'X-Serverless-Authorization': `Bearer ${token}` },
    redirect: 'error', signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`GOAT rechazó la consulta (HTTP ${response.status}).`);
  const data = await response.json();
  if (data.schemaVersion !== 1 || !Object.hasOwn(data, 'result')) throw new Error('Respuesta GOAT inesperada.');
  console.log(JSON.stringify(data));
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
