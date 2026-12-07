const { onRequest } = require('firebase-functions/v2/https');
const { defineString } = require('firebase-functions/params');
const { initializeApp, getApps } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { OAuth2Client } = require('google-auth-library');
const { info } = require('firebase-functions/logger');
const { createSignBridge } = require('./providerPortalSign');
const { createAdministrationRead } = require('./administrationRead');

const audience = defineString('GOAT_ADMIN_READ_AUDIENCE', { default: 'disabled' });
const grants = defineString('GOAT_ADMIN_READ_GRANTS', { default: '{}' });
const identity = defineString('GOAT_ADMIN_READ_RUNTIME', { default: 'goat-administration-read@gb-goat.iam.gserviceaccount.com' });
const google = new OAuth2Client();
if (!getApps().length) initializeApp();
const db = getFirestore();

exports.administrationRead = onRequest({
  region: 'us-central1', invoker: 'private', serviceAccount: identity,
  minInstances: 0, maxInstances: 2, timeoutSeconds: 25,
}, createAdministrationRead({
  db, sign: createSignBridge(db), configuration: () => grants.value(),
  audit: record => info('goat_administration_read', record),
  async verifyToken(idToken) {
    const expected = audience.value();
    if (!/^https:\/\/[a-z0-9.-]+\.run\.app$/.test(expected)) return null;
    const ticket = await google.verifyIdToken({ idToken, audience: expected });
    const claims = ticket.getPayload();
    return claims?.email_verified === true && /^[a-z0-9._-]+@[a-z0-9.-]+\.gserviceaccount\.com$/.test(claims.email)
      ? claims.sub : null;
  },
}));
