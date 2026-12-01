const { FieldPath } = require('firebase-admin/firestore');

const SPACE_ID = 'gb-films';
const PROJECT_FIELDS = ['name', 'projectCode', 'clientName', 'status', 'commercialDataVersion', 'controlTotalOwnerUnit', 'controlTotalProjectId'];
const COMMERCIAL_FIELDS = ['clientName', 'controlTotalOwnerUnit', 'controlTotalProjectId'];
const codePattern = /^G [A-Z0-9_-]{1,20} \d{4,8}$/;
const text = value => typeof value === 'string' ? value.trim() : '';
const version = snapshot => snapshot?.updateTime
  ? { seconds: snapshot.updateTime.seconds, nanoseconds: snapshot.updateTime.nanoseconds } : null;
const invalid = () => { throw Object.assign(Error('Invalid pagination parameters'), { status: 400 }); };
const unavailable = () => { throw Object.assign(Error('Source temporarily unavailable'), { status: 503 }); };

function pageOptions(query) {
  if (Object.keys(query).some(key => !['pageSize', 'pageToken'].includes(key))) invalid();
  const pageSize = query.pageSize === undefined ? 100 : Number(query.pageSize);
  if (query.pageSize !== undefined && (typeof query.pageSize !== 'string' || !/^[1-9]\d{0,2}$/.test(query.pageSize))) invalid();
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) invalid();
  let after = null;
  if (query.pageToken !== undefined) {
    const token = query.pageToken;
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{1,2000}$/.test(token)) invalid();
    try {
      const raw = Buffer.from(token, 'base64url');
      if (raw.toString('base64url') !== token) invalid();
      const data = JSON.parse(raw.toString('utf8'));
      if (!data || Object.keys(data).sort().join(',') !== 'after,v' || data.v !== 1
        || typeof data.after !== 'string' || !data.after || data.after.includes('/')
        || data.after === '.' || data.after === '..' || /[\u0000-\u001f\u007f]/.test(data.after)
        || Buffer.byteLength(data.after) > 1000) invalid();
      after = data.after;
    } catch { invalid(); }
  }
  return { pageSize, after };
}

function projectCode(snapshot) {
  const value = text(snapshot.data()?.projectCode).replace(/\s+/g, ' ');
  return codePattern.test(value) && Number(value.split(' ')[2]) > 0 ? value : null;
}

function projectItem(project, commercial) {
  const source = project.data() || {}, metadata = commercial?.exists ? commercial.data() || {} : {};
  const code = projectCode(project);
  if (!code) return null;
  if (source.commercialDataVersion === 1 && !commercial?.exists) unavailable();
  const supplied = value => value !== undefined && value !== null && value !== '';
  for (const data of [source, metadata]) {
    if (supplied(data.controlTotalOwnerUnit) && (typeof data.controlTotalOwnerUnit !== 'string' || text(data.controlTotalOwnerUnit) !== 'GB')) return null;
    if (supplied(data.controlTotalProjectId)) {
      if (typeof data.controlTotalProjectId !== 'string') return null;
      const originalId = text(data.controlTotalProjectId);
      if (!(originalId === code || originalId.startsWith(code + ' '))) return null;
    }
  }
  const unit = text(metadata.controlTotalOwnerUnit) || text(source.controlTotalOwnerUnit);
  const name = text(source.name);
  if (!name || name.length > 500) return null;
  if (!version(project) || (commercial?.exists && !version(commercial))) unavailable();
  return {
    sourceProjectId: project.id,
    sourceCode: code,
    sourceOwnerUnit: unit || null,
    name,
    clientName: text(commercial?.exists ? metadata.clientName : source.clientName).slice(0, 500),
    sourceStatus: text(source.status).slice(0, 100),
    sourceVersion: { project: version(project), commercial: commercial?.exists ? version(commercial) : null }
  };
}

async function readProductionPage(db, options) {
  const { pageSize, after } = pageOptions(options);
  let query = db.collection('projects').orderBy(FieldPath.documentId()).select(...PROJECT_FIELDS).limit(pageSize + 1);
  if (after) query = query.startAfter(after);
  const result = await query.get();
  const scanned = result.docs.slice(0, pageSize);
  const eligible = scanned.filter(projectCode);
  const metadata = eligible.length
    ? await db.getAll(...eligible.map(project => db.collection('projectCommercial').doc(project.id)), { fieldMask: COMMERCIAL_FIELDS })
    : [];
  const byId = new Map(metadata.map(snapshot => [snapshot.id, snapshot]));
  const items = eligible.map(project => projectItem(project, byId.get(project.id))).filter(Boolean);
  const nextPageToken = result.docs.length > pageSize
    ? Buffer.from(JSON.stringify({ v: 1, after: scanned.at(-1).id })).toString('base64url') : null;
  return { schemaVersion: 1, spaceId: SPACE_ID, items, nextPageToken };
}

function createProductionFeedHandler({ db, logError = () => {} }) {
  return async (request, response) => {
    response.set('Cache-Control', 'no-store');
    response.set('X-Content-Type-Options', 'nosniff');
    if (request.method !== 'GET') {
      response.set('Allow', 'GET');
      return response.status(405).json({ error: 'method_not_allowed' });
    }
    if (request.get('Origin')) return response.status(403).json({ error: 'service_only' });
    try {
      return response.status(200).json(await readProductionPage(db, request.query || {}));
    } catch (error) {
      if (error.status === 400) return response.status(400).json({ error: 'invalid_pagination' });
      logError('Studio production feed read failed');
      return response.status(503).json({ error: 'source_unavailable' });
    }
  };
}

module.exports = { PROJECT_FIELDS, COMMERCIAL_FIELDS, pageOptions, projectItem, readProductionPage, createProductionFeedHandler };
