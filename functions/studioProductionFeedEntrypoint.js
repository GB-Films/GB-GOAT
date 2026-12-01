const { onRequest } = require('firebase-functions/v2/https');
const { initializeApp, getApps } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { createProductionFeedHandler } = require('./studioProductionFeed');

const app = getApps().find(app => app.name === '[DEFAULT]') || initializeApp();
exports.studioProductionFeed = onRequest({
  region: 'us-central1',
  invoker: ['studio-project-sync@gb-studio-260bc.iam.gserviceaccount.com'],
  serviceAccount: 'studio-project-feed@gb-goat.iam.gserviceaccount.com',
  minInstances: 0,
  maxInstances: 2,
  concurrency: 8,
  timeoutSeconds: 30,
  memory: '256MiB',
  cpu: 1,
}, createProductionFeedHandler({ db: getFirestore(app), logError: message => console.error(message) }));
