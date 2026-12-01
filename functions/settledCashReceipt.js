
const { HttpsError } = require('firebase-functions/v2/https');
const { email, hash, id, list, text } = require('./providerPortalModel');
const { projectFinanceAccess } = require('./projectFinanceAccess');
const { canAccessGeneralCash } = require('./generalCashAccess');

const mode = 'settled_reimbursements';
const fail = message => { throw new HttpsError('failed-precondition', message); };
const deny = () => { throw new HttpsError('permission-denied', 'No podés consultar este reintegro de caja.'); };
const rowPath = app => `projects/${app.projectId}/${app.collectionName}/${app.itemId}`;
const claimPath = app => `providerCashReceiptReimbursementKeys/${hash([app.projectId, app.reimbursementId])}`;
const toCents = value => typeof value === 'number' && value > 0 && value <= 1e10
  && Math.abs(Math.round(value * 100) - value * 100) < .0001 ? Math.round(value * 100) : 0;

function references(input) {
  if (!Array.isArray(input.applications) || !input.applications.length || input.applications.length > 30) {
    fail('Seleccioná entre 1 y 30 reintegros.');
  }
  const refs = input.applications.map(app => {
    if (!['budgetItems', 'areaExpenses'].includes(app?.collectionName)) fail('El gasto no es válido.');
    return { projectId: id(app.projectId), collectionName: app.collectionName, itemId: id(app.itemId),
      paymentId: id(app.paymentId), reimbursementId: id(app.reimbursementId) };
  });
  if (new Set(refs.map(claimPath)).size !== refs.length) fail('Hay un reintegro repetido.');
  return refs.sort((a, b) => claimPath(a).localeCompare(claimPath(b)));
}

async function liveReimbursement({ read, app, providerId }) {
  const row = await read(rowPath(app));
  const advances = list(row?.paymentHistory).filter(payment => payment?.id === app.paymentId);
  const advance = advances[0];
  if (advances.length !== 1 || advance.method !== 'tercero' || advance.thirdPartyPayerId !== providerId) return null;
  const refunds = list(advance.reimbursements).filter(entry => entry?.id === app.reimbursementId);
  const refund = refunds[0], amountCents = toCents(refund?.amount);
  if (refunds.length !== 1 || !amountCents || refund.cashDeliveryId || !refund.cashMovementId
    || !['general', 'personal'].includes(refund.cashAccount)) return null;
  const movementId = id(refund.cashMovementId);
  const movement = await read(`projects/${app.projectId}/cashMovements/${movementId}`);
  if (!movement || movement.type !== 'reintegro' || movement.status === 'cancelled' || movement.sharedRecordId || movement.cashDeliveryId
    || movement.collectionName !== app.collectionName || movement.itemId !== app.itemId || movement.paymentId !== app.paymentId
    || movement.reimbursementId !== app.reimbursementId || movement.thirdPartyPayerId !== providerId
    || movement.cashAccount !== refund.cashAccount || toCents(movement.amount) !== amountCents
    || email(movement.createdByEmail) !== email(refund.createdByEmail) || movement.createdBy !== refund.createdBy
    || !refund.createdBy || !email(refund.createdByEmail)
    || [refund.currency, movement.currency].some(currency => currency && currency !== 'ARS')) return null;
  const { cashDate } = require('./providerCashReceipts');
  let date;
  try {
    date = cashDate(refund.date);
    if (cashDate(movement.date) !== date) return null;
  } catch (error) {
    if (error instanceof HttpsError) return null;
    throw error;
  }
  const sender = email(movement.fromUserEmail) || email(movement.createdByEmail);
  const fact = { ...app, movementId, amountCents, date, cashAccount: refund.cashAccount, sender,
    deliveredBy: text(movement.fromUserName || movement.createdByEmail), concept: text(row.description || 'Reintegro de gasto', 500) };
  return { ...fact, snapshot: hash(fact) };
}

function createSettledCashReceipt({ db, timestamp }) {
  async function examine(actor, providerId, refs, tx) {
    const read = async path => (await (tx ? tx.get(db.doc(path)) : db.doc(path).get())).data();
    const projects = [...new Set(refs.map(ref => ref.projectId))];
    const access = new Map(await Promise.all(projects.map(async projectId =>
      [projectId, await projectFinanceAccess({ db, transaction: tx, actor, projectId })])));
    if ([...access.values()].some(project => !project.globalAdmin)) deny();
    return Promise.all(refs.map(async app => {
      const [fact, claim] = await Promise.all([liveReimbursement({ read, app, providerId }), read(claimPath(app))]);
      if (!fact || claim || (fact.cashAccount === 'general' ? !canAccessGeneralCash(actor.email) : fact.sender !== actor.email)) return null;
      const { name } = access.get(fact.projectId).project;
      return { ...fact, projectName: text(name) || fact.projectId };
    }));
  }
  return {
    async candidates(actor, input) {
      const candidates = await examine(actor, id(input.providerId), references(input));
      return { candidates: candidates.filter(Boolean).map(({ sender, movementId, deliveredBy, ...visible }) => visible) };
    },
    async reserve(actor, input) {
      const providerId = id(input.providerId), refList = references(input);
      if (input.confirmed !== true || input.currency !== 'ARS') fail('Confirmá que los reintegros seleccionados corresponden a la misma entrega en pesos.');
      const expected = new Map(input.applications.map(app => [claimPath({ projectId: id(app.projectId), reimbursementId: id(app.reimbursementId) }), text(app.snapshot)]));
      // The same set always recovers its existing receipt, including after a lost response.
      const deliveryId = `historical_${hash({ providerId, refList })}`;
      const ref = db.doc(`providerCashDeliveries/${deliveryId}`);
      return db.runTransaction(async tx => {
        const prior = (await tx.get(ref)).data();
        if (prior) return prior;
        const [facts, profile] = await Promise.all([
          examine(actor, providerId, refList, tx), tx.get(db.doc(`providers/${providerId}`)),
        ]);
        if (facts.some(fact => !fact || fact.snapshot !== expected.get(claimPath(fact)))) {
          fail('Algún reintegro cambió o ya está cubierto. Volvé a cargar la selección.');
        }
        const first = facts[0];
        if (facts.some(fact => fact.date !== first.date || fact.cashAccount !== first.cashAccount || fact.sender !== first.sender
          || fact.cashAccount === 'personal' && fact.projectId !== first.projectId)) {
          fail('Elegí reintegros de la misma fecha y caja que correspondan a una sola entrega.');
        }
        const provider = profile.data();
        const providerName = text(provider?.businessName || [provider?.name, provider?.lastName].filter(Boolean).join(' ') || provider?.fullName);
        if (!providerName) fail('El destinatario ya no está disponible.');
        const amountCents = facts.reduce((sum, fact) => sum + fact.amountCents, 0);
        const applications = facts.map(fact => ({ ...fact, applicationId: fact.reimbursementId, kind: 'reimbursement', remainingCents: 0 }));
        const delivery = { id: deliveryId, mode, providerId, providerName, sourceProjectId: first.projectId, sourceProjectName: first.projectName,
          kind: 'reimbursement', status: 'recorded', cashAccount: first.cashAccount, date: first.date, amountCents,
          parts: { arsCents: amountCents, usdCents: 0, rate: 0 }, applications, fingerprint: hash(facts), requestedBy: actor,
          detail: 'Constancia por reintegros de efectivo ya registrados.',
          deliveredBy: first.deliveredBy, boxLabel: first.cashAccount === 'general' ? 'Caja General' : `Caja del proyecto · ${first.deliveredBy}`,
          createdAt: timestamp() };
        tx.create(ref, delivery);
        for (const fact of facts) tx.create(db.doc(claimPath(fact)), { deliveryId, providerId, createdAt: timestamp() });
        return delivery;
      });
    },
  };
}

async function settledReceiptCurrent(db, delivery, tx) {
  const read = async path => (await (tx ? tx.get(db.doc(path)) : db.doc(path).get())).data();
  const facts = await Promise.all(delivery.applications.map(async app => {
    const ref = { projectId: app.projectId, collectionName: app.collectionName, itemId: app.itemId, paymentId: app.paymentId,
      reimbursementId: app.reimbursementId };
    const [fact, claim] = await Promise.all([liveReimbursement({ read, app: ref, providerId: delivery.providerId }), read(claimPath(app))]);
    return fact?.snapshot === app.snapshot && claim?.deliveryId === delivery.id && claim.providerId === delivery.providerId;
  }));
  return facts.length > 0 && facts.every(Boolean);
}

module.exports = { createSettledCashReceipt, settledReceiptCurrent, settledCashMode: mode };
