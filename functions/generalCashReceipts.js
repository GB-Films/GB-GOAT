const { HttpsError } = require('firebase-functions/v2/https');
const { canAccessGeneralCash } = require('./generalCashAccess');
const { hasTeamWorkAccess } = require('./teamWorkAccess');
const { administrativeRecordRef, isAdministrativeRecord } = require('./providerAdministrativeRecords');
const { personalIdentityMatches } = require('./providerPortalAccess');
const { CASH_RECEIPT_PDF_LAYOUT } = require('./providerCashReceiptPdf');
const { hash, email, text, id, dateKey, fail } = require('./providerPortalModel');

// Server only. Pin both the provider and the verified personal account (SHA-256 of JSON UID).
// A directory edit, name match or membership by itself cannot redirect a receipt.
const recipients = new Map([
  ['LT9t7fbQPj4DzDqseuq0', { fixed: true, uidHash: 'bb0eec52c6856985919687e6b402bf7f4a3ccb7d52a70cf36d3b78a9a96c0d27' }],
  ['WcXcC7dPrHHaAOcsRsiK', { uidHash: 'fd0a204468740cbc386469f4a3c3834264c451ec2615ba9d3b81801583e48abd' }],
  ['ct-PROV040', { uidHash: '5d8d05dab9cd8a67439354ed746534d5a86d2db099c700761481eeb49679ccc9' }],
  ['hi7fbH2QzlhHMbA8LVus', { uidHash: '35c634138aeed63eb7c4c4f4d72d7e6c18d45fbf83dd9114a55e3315c7f65aa9' }],
]);
const deny = () => { throw new HttpsError('permission-denied', 'Esta operación requiere administración de Caja General.'); };
const labels = { fixed: 'Fijo mensual', partner: 'Pago de deuda a socio', other: 'Otro concepto general' };
const month = value => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
const addressOf = provider => email(provider?.portalAccessEmail || provider?.personalGoogleAccount?.email);
const memberPath = (actor, providerId) => 'providerPortalUsers/' + id(actor.uid) + '/memberships/' + providerId;
const active = (membership, actor) => membership?.status === 'active' && membership.email === actor.email
  && (!membership.representation || membership.representation === 'own');
function paymentInput(input, recipient, today) {
  const { cashDate, cashParts } = require('./providerCashReceipts');
  if (input.confirmed !== true || input.projectId || input.cashAccount || input.paymentId || input.method !== 'caja_efectivo')
    fail('Confirmá la entrega real de efectivo sin proyecto.');
  const { kind, date, currency, amount, rate = 0, period = '' } = input;
  if (!['other', recipient.fixed ? 'fixed' : 'partner'].includes(kind)) fail('Revisá el tipo de entrega.');
  if (typeof date !== 'string' || date.length !== 10 || cashDate(date) > today) fail('La fecha de entrega no puede ser futura.');
  if ((period !== '' || kind === 'fixed') && !month(period)) fail('Indicá el mes correspondiente.');
  if (typeof input.concept !== 'string' || !input.concept.trim() || input.concept.length > 160 || /[\u0000-\u001f]/.test(input.concept)) fail('Detallá el concepto en hasta 160 caracteres.');
  const reference = typeof input.reference === 'string' ? input.reference.trim().toUpperCase() : '';
  if (!/^[A-Z0-9][A-Z0-9._/-]{2,79}$/.test(reference)) fail('Ingresá la referencia única de la salida de caja o CT (3 a 80 caracteres).');
  if (!['ARS','USD'].includes(currency) || typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || typeof rate !== 'number') fail('Revisá la moneda y el importe.');
  const amountCents = Math.round(Math.round(amount * 100) * (currency === 'USD' ? rate : 1));
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > 1e12) fail('Revisá el importe equivalente en pesos.');
  const parts = cashParts({ ars: currency === 'ARS' ? amount : 0, usd: currency === 'USD' ? amount : 0, rate }, amountCents);
  return { providerId: id(input.providerId), kind, date, concept: input.concept.trim(), currency, amountCents, parts, period, reference };
}
async function generalCurrent(db, receipt, tx) {
  const read = async path => (await (tx ? tx.get(db.doc(path)) : db.doc(path).get())).data();
  const { actor, providerId, generalCashId } = receipt;
  const [movement, provider, membership, exclusion] = await Promise.all([
    read('generalCashMovements/' + generalCashId), read('providers/' + providerId),
    read(memberPath(actor, providerId)), read(administrativeRecordRef(db, providerId).path),
  ]);
  return movement?.receiptId === receipt.id && movement.recipientUid === actor.uid
    && movement.payment.providerId === providerId && hash(movement.payment) === receipt.paymentFingerprint
    && hash(receipt.content) === receipt.contentHash && provider?.type === 'persona'
    && (receipt.proof?.complete || text(provider.dni).replace(/\D/g, '') === receipt.content.signerDni)
    && addressOf(provider) === actor.email && personalIdentityMatches(provider, actor)
    && active(membership, actor) && !isAdministrativeRecord(exclusion, providerId);
}

function createGeneralCashReceipts({ db, timestamp, sign, clock, findAccount, roster = recipients }) {
  const movements = db.collection('generalCashMovements');
  const receipts = db.collection('providerCashReceipts');
  async function authorize(actor, tx) {
    if (!canAccessGeneralCash(actor.email)) deny();
    const read = async path => (await (tx ? tx.get(db.doc(path)) : db.doc(path).get())).data();
    const [user, team] = await Promise.all([read('users/' + actor.uid), read('teamAccessEmails/' + actor.email)]);
    if (user?.role !== 'admin' || !hasTeamWorkAccess(user) || team?.status === 'pending' || email(user.email) !== actor.email) deny();
  }
  async function identify(providerId) {
    const allowed = roster.get(providerId);
    if (!allowed) deny();
    const provider = (await db.doc('providers/' + providerId).get()).data();
    const address = addressOf(provider);
    if (!address) fail('Falta el correo personal registrado.');
    const account = await findAccount(address).catch(error => {
      if (error.code === 'auth/user-not-found') fail('Falta la cuenta verificada en GOAT.');
      throw error;
    });
    if (!account?.uid || hash(account.uid) !== allowed.uidHash || email(account.email) !== address || account.disabled
      || account.emailVerified !== true || !account.providerData?.some(p => p.providerId === 'google.com'))
      fail('La cuenta personal no coincide o no está habilitada. Revisá la ficha.');
    return { uid: account.uid, email: address };
  }
  async function checkRecipient(tx, providerId, actor) {
    const read = async path => (await tx.get(db.doc(path))).data();
    const [provider, membership, exclusion, config] = await Promise.all([
      read('providers/' + providerId), read(memberPath(actor, providerId)),
      read(administrativeRecordRef(db, providerId).path), read('providerPortalConfig/current'),
    ]);
    const signerDni = text(provider?.dni).replace(/\D/g, '');
    const signerName = text([provider?.name, provider?.lastName].filter(Boolean).join(' ') || provider?.fullName);
    if (!config?.enabled || provider?.type !== 'persona' || addressOf(provider) !== actor.email
      || isAdministrativeRecord(exclusion, providerId) || !personalIdentityMatches(provider, actor)
      || !/^\d{7,8}$/.test(signerDni) || !signerName) fail('Revisá el acceso, nombre y DNI de la ficha personal.');
    if (!active(membership, actor)) {
      const candidate = await read('providerPortalCandidates/' + hash(actor.email));
      const prep = await read('providerPortalConfig/accessPreparation');
      if (membership && (membership.status !== 'needs_confirmation' || membership.email !== actor.email)
        || !prep?.generation || candidate?.generation !== prep.generation || candidate.status !== 'ready'
        || candidate.email !== actor.email || candidate.providerIds?.length !== 1 || candidate.providerIds[0] !== providerId)
        fail('La cuenta no tiene un vínculo personal vigente. Revisá el acceso en Mi proveedor.');
    }
    return { signerDni, signerName, cuit: text(provider.cuit), ready: active(membership, actor) };
  }
  function view(receipt) {
    const c = receipt.content;
    return { receiptId: receipt.id, name: c.signerName, status: receipt.status, date: c.payment.date,
      reference: c.reference, concept: c.payment.concept, kind: c.category, period: c.period, parts: c.parts,
      amountCents: c.payment.amountCents, difference: receipt.difference?.message || '', deliveredBy: c.payment.deliveredBy };
  }
  async function prepare(actor, record) {
    if (!['waiting_identity','preparing'].includes(record.status)) return view(record);
    const recipient = await identify(record.providerId);
    if (recipient.uid !== record.actor.uid || recipient.email !== record.actor.email) fail('Cambió el destinatario.');
    if (record.status === 'waiting_identity') {
      const profile = await db.runTransaction(tx => checkRecipient(tx, record.providerId, recipient));
      if (!profile.ready) return view(record);
    }
    if (!await generalCurrent(db, record)) {
      fail('El vínculo cambió. Revisá la identidad antes de reintentar.');
    }
    const ref = receipts.doc(record.id);
    const signing = await sign.prepare(record);
    return db.runTransaction(async tx => {
      await authorize(actor, tx);
      const saved = (await tx.get(ref)).data();
      if (!await generalCurrent(db, saved, tx) || saved.contentHash !== record.contentHash) fail('Cambió la entrega.');
      if (saved.signing) return view(saved);
      tx.update(ref, { signing, status: 'requested' });
      tx.create(db.doc('generalCashAudit/' + record.id + '_requested'), {
        action:'general_cash_signature_requested', actor, receiptId:record.id, createdAt:timestamp(),
      });
      return view({ ...saved, status: 'requested' });
    });
  }
  return async (actor, input) => {
    await authorize(actor);
    if (input.action === 'generalCashBook') {
      if (!month(input.month)) fail('Revisá el mes de caja.');
      const entries = await movements.where('month', '==', input.month).limit(501).get();
      if (entries.size > 500) fail('Hay más de 500 movimientos en este mes. Se requiere paginación.');
      const history = entries.empty ? [] : (await db.getAll(...entries.docs.map(doc => receipts.doc(doc.data().receiptId))))
        .map(doc => view(doc.data())).sort((a,b) => b.date.localeCompare(a.date));
      const totals = entries.docs.reduce((sums, doc) => {
        const { parts } = doc.data().payment;
        sums.arsCents += parts.arsCents;
        sums.usdCents += parts.usdCents;
        return sums;
      }, { arsCents: 0, usdCents: 0 });
      const people = await Promise.all([...roster].map(async ([providerId, entry]) => {
        const provider = (await db.doc('providers/' + providerId).get()).data();
        const name = text([provider?.name, provider?.lastName].filter(Boolean).join(' ') || provider?.fullName);
        try {
          const who = await identify(providerId);
          const info = await db.runTransaction(tx => checkRecipient(tx, providerId, who));
          return { providerId, name: info.signerName, fixed: !!entry.fixed, ready: info.ready };
        } catch (error) {
          return { providerId, name, blocked: error instanceof HttpsError ? error.message : 'No se pudo comprobar la identidad. Actualizá.' };
        }
      }));
      return { history, people, totals };
    }
    if (input.action === 'generalCashFile') {
      const record = (await receipts.doc(id(input.receiptId)).get()).data();
      if (!record?.generalCashId || !record.signing || !['original', 'signed', 'certificate'].includes(input.artifact)) deny();
      return sign.declarationFile(record.signing, input.artifact);
    }
    if (input.action === 'retryGeneralCashReceipt') {
      const receipt = (await receipts.doc(id(input.receiptId)).get()).data();
      if (!receipt?.generalCashId) deny();
      return prepare(actor, receipt);
    }
    if (input.action !== 'registerGeneralCash') deny();
    const providerId = id(input.providerId);
    if (!roster.has(providerId)) deny();
    const payment = paymentInput(input, roster.get(providerId), dateKey(clock()));
    const signer = await identify(providerId);
    const key = hash(payment.reference);
    const ref = movements.doc(key);
    const receiptId = 'general_' + key;
    const receiptRef = receipts.doc(receiptId);
    const preparedAt = clock().toISOString();
    const record = await db.runTransaction(async tx => {
      await authorize(actor, tx);
      const previous = (await tx.get(ref)).data();
      if (previous) {
        if (hash(previous.payment) !== hash(payment)) fail('Esta referencia ya identifica otra entrega. Revisá el libro antes de continuar.');
        return (await tx.get(receiptRef)).data();
      }
      const { signerDni, signerName, cuit, ready } = await checkRecipient(tx, providerId, signer);
      const content = {
        version: 'general-cash-v1', pdfLayoutVersion: CASH_RECEIPT_PDF_LAYOUT, preparedAt,
        projectName: 'Caja General · Sin proyecto', category: labels[payment.kind], period: payment.period, reference: payment.reference,
        provider: { name: signerName, cuit }, signerName, signerDni, parts: payment.parts,
        payment: { date: payment.date, amountCents: payment.amountCents, deliveredBy: actor.email,
          cashBoxLabel: 'Caja General', concept: payment.concept },
      };
      const receipt = { id: receiptId, generalCashId: key, kind: 'cash_receipt', providerId, actor: signer,
        scope: { paymentId: key }, requestedBy: actor, paymentFingerprint: hash(payment), content,
        contentHash: hash(content), preparedAt, createdAt: timestamp(), title: 'Recibo · ' + content.category + ' · ' + (payment.period || payment.date),
        status: ready ? 'preparing' : 'waiting_identity' };
      tx.create(ref, { receiptId, payment, recipientUid: signer.uid, month: payment.date.slice(0,7), type: 'egreso',
        cashAccount: 'general', recordedBy: actor, createdAt: timestamp() });
      tx.create(receiptRef, receipt);
      tx.create(db.doc('generalCashAudit/' + receiptId), { action: 'general_cash_recorded', actor, receiptId,
        reference: payment.reference, contentHash: receipt.contentHash, createdAt: timestamp() });
      return receipt;
    });
    try { return await prepare(actor, record); }
    catch { return { ...view(record), warning: 'Egreso registrado. Reintentá la firma desde el historial con la misma referencia.' }; }
  };
}
module.exports = { createGeneralCashReceipts, generalCurrent };
