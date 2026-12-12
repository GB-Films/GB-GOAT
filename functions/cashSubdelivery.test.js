const { test } = require('node:test');
const assert = require('node:assert/strict');
const { availablePersonalCents, createCashSubdeliveryHandler } = require('./cashSubdelivery');
const auth = uid => ({ uid, token: { email: `${uid}@example.test`, email_verified: true } });
const request = (data = {}, uid = 'admin') => ({ auth: auth(uid), data: { projectId: 'p', requestId: '12345678-1234-1234-1234-123456789012', toUserEmail: 'recipient@example.test', amount: 50, notes: '', receiptVersion: 1, ...data } });
const confirmation = (movementId, uid = 'recipient', data = {}) => ({ auth: auth(uid), data: { action: 'confirm', projectId: 'p', movementId, ...data } });

test('personal balance excludes General payments/pending deliveries, reserves returns and handles transfers once', () => {
  const rows = [
    { type: 'entrega', status: 'confirmed', amount: 300, toUserEmail: 'admin@example.test' },
    { type: 'entrega', status: 'pending', amount: 100, toUserEmail: 'admin@example.test' },
    { type: 'transferencia', amount: 20, fromUserEmail: 'admin@example.test', toUserEmail: 'recipient@example.test' },
    { type: 'pago', cashAccount: 'general', amount: 900, fromUserEmail: 'admin@example.test' },
    { type: 'pago', cashAccount: 'personal', amount: 30, fromUserEmail: 'admin@example.test' },
    { type: 'devolucion', status: 'pending', amount: 40, fromUserEmail: 'admin@example.test' },
    { type: 'devolucion', status: 'cancelled', amount: 50, fromUserEmail: 'admin@example.test' },
  ];
  assert.equal(availablePersonalCents(rows, 'admin@example.test'), 21000);
  assert.equal(availablePersonalCents(rows, 'recipient@example.test'), 2000);
  assert.throws(() => availablePersonalCents([{ type: 'entrega', amount: Infinity, toUserEmail: 'admin@example.test' }], 'admin@example.test'), { code: 'failed-precondition' });
  const delivery = { type: 'transferencia', status: 'pending', amount: 50, fromUserEmail: 'admin@example.test', toUserEmail: 'recipient@example.test' };
  assert.equal(availablePersonalCents([delivery], 'admin@example.test'), -5000);
  assert.equal(availablePersonalCents([delivery], 'recipient@example.test'), 0);
  assert.equal(availablePersonalCents([{ ...delivery, status: 'confirmed' }], 'recipient@example.test'), 5000);
  assert.equal(availablePersonalCents([{ ...delivery, status: 'cancelled' }], 'admin@example.test'), 0);
});

test('subdelivery input rejects forged source/role, missing auth and malformed values before reading data', async () => {
  const handler = createCashSubdeliveryHandler({ db: null });
  await assert.rejects(handler({ data: {} }), { code: 'unauthenticated' });
  await assert.rejects(handler(request({ receiptVersion: undefined })), { code: 'failed-precondition' });
  await assert.rejects(handler(request({ receiptVersion: 2 })), { code: 'failed-precondition' });
  for (const data of [{ amount: 1 }, { confirmedBy: 'admin' }, { projectId: '../p' }, { movementId: 'bad' }]) await assert.rejects(handler(confirmation('subdelivery-12345678-1234-1234-1234-123456789012', 'recipient', data)), { code: 'invalid-argument' });
  for (const input of [{ fromUserEmail: 'other@example.test' }, { cashAccount: 'general' }, { role: 'admin' }, { projectId: '../p' }, { amount: -1 }, { amount: 0 }, { amount: 0.00000001 }, { amount: Infinity }, { amount: 1e14 }, { amount: 1.001 }, { amount: '50' }, { notes: 'x'.repeat(1001) }, { toUserEmail: 'bad/path@example.test' }, { requestId: 'bad' }, { toUserEmail: 'admin@example.test' }]) await assert.rejects(handler(request(input)), { code: 'invalid-argument' });
});

test('real transactions enforce roles, live balance, immutable identity, retry and concurrent spend', { skip: !process.env.FIRESTORE_EMULATOR_HOST }, async () => {
  assert.ok(process.env.GCLOUD_PROJECT?.startsWith('demo-'));
  const { initializeApp, deleteApp } = require('firebase-admin/app');
  const { getFirestore, FieldValue } = require('firebase-admin/firestore');
  const app = initializeApp({ projectId: process.env.GCLOUD_PROJECT }, 'cash-subdelivery-tests');
  const db = getFirestore(app);
  try {
    const root = db.collection('projects').doc('p');
    await root.set({ createdBy: 'owner', generalCashDeliveryBlockedEmails: ['admin@example.test'] });
    for (const uid of ['admin', 'manager', 'lead', 'recipient', 'owner']) await db.collection('users').doc(uid).set({ email: `${uid}@example.test`, role: uid === 'admin' ? 'admin' : 'colaborador' });
    for (const [uid, role] of [['manager', 'admin'], ['lead', 'jefe_produccion'], ['recipient', 'jefe_area']]) await root.collection('collaborators').doc(`${uid}@example.test`).set({ email: `${uid}@example.test`, role });
    const handler = createCashSubdeliveryHandler({ db, timestamp: () => FieldValue.serverTimestamp() });
    await assert.rejects(handler(request({ toUserEmail: 'admin@example.test' }, 'outsider')), { code: 'permission-denied' });
    await assert.rejects(handler(request({ toUserEmail: 'recipient@example.test' }, 'lead')), { code: 'failed-precondition' });
    await assert.rejects(handler(request()), { code: 'failed-precondition' });
    await root.collection('cashMovements').doc('funds').set({ type: 'entrega', status: 'confirmed', amount: 100, toUserEmail: 'admin@example.test' });
    const first = await handler(request());
    assert.equal((await handler(request())).repeated, true);
    assert.equal((await root.collection('cashMovements').get()).size, 2);
    await assert.rejects(handler(request({ amount: 49 })), { code: 'already-exists' });
    const saved = (await root.collection('cashMovements').doc(first.id).get()).data();
    assert.equal(saved.fromUserEmail, 'admin@example.test'); assert.equal(saved.cashAccount, 'personal'); assert.equal(saved.subdelivery, true);
    assert.equal(saved.status, 'pending'); assert.equal(saved.receiptVersion, 1);
    assert.equal(availablePersonalCents([saved], 'recipient@example.test'), 0);
    await db.collection('users').doc('recipient').update({ role: 'admin' });
    await assert.rejects(handler(request({ requestId: '92345678-1234-1234-1234-123456789012', toUserEmail: 'admin@example.test', amount: 1 }, 'recipient')), { code: 'failed-precondition' });
    await db.collection('users').doc('recipient').update({ role: 'colaborador' });
    await assert.rejects(handler({ ...confirmation(first.id), auth: { uid: 'manager', token: { email: 'recipient@example.test' } } }), { code: 'permission-denied' });
    for (const uid of ['admin', 'manager', 'outsider']) await assert.rejects(handler(confirmation(first.id, uid)), { code: 'permission-denied' });
    const originalRevision = (await root.get()).data().cashSubdeliveryRevision;
    const confirmed = await Promise.all([handler(confirmation(first.id)), handler(confirmation(first.id))]);
    assert.equal(confirmed.filter(result => result.repeated).length, 1);
    const received = (await root.collection('cashMovements').doc(first.id).get()).data();
    assert.equal(received.status, 'confirmed'); assert.equal(received.confirmedBy, 'recipient'); assert.equal(received.confirmedByEmail, 'recipient@example.test');
    assert(received.confirmedAt.toMillis() >= received.createdAt.toMillis());
    assert.equal((await root.get()).data().cashSubdeliveryRevision, originalRevision + 1);
    const preserved = value => Object.fromEntries(Object.entries(value).filter(([key]) => !['status', 'confirmedBy', 'confirmedByEmail', 'confirmedByName', 'confirmedAt', 'updatedAt'].includes(key)));
    assert.deepEqual(preserved(received), preserved(saved), 'confirmation preserves the original delivery identity and money');
    assert.equal(availablePersonalCents([received], 'recipient@example.test'), 5000);
    await root.collection('collaborators').doc('recipient@example.test').delete();
    await assert.rejects(handler(confirmation(first.id)), { code: 'permission-denied' });
    await root.collection('collaborators').doc('recipient@example.test').set({ email: 'recipient@example.test', role: 'jefe_area' });
    const results = await Promise.allSettled(['22345678-1234-1234-1234-123456789012', '32345678-1234-1234-1234-123456789012'].map(requestId => handler(request({ requestId, amount: 40 }))));
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(results.filter(r => r.status === 'rejected' && r.reason.code === 'failed-precondition').length, 1);
    for (const uid of ['manager', 'owner']) {
      await root.collection('cashMovements').doc(`fund-${uid}`).set({ type: 'entrega', status: 'confirmed', amount: 30, toUserEmail: `${uid}@example.test` });
      assert.equal((await handler(request({ requestId: uid === 'owner' ? '42345678-1234-1234-1234-123456789012' : '52345678-1234-1234-1234-123456789012', amount: 20, toUserEmail: uid === 'manager' ? 'owner@example.test' : 'recipient@example.test' }, uid))).repeated, false);
    }
    await assert.rejects(handler(request({ projectId: 'another-project', requestId: '62345678-1234-1234-1234-123456789012' })), { code: 'permission-denied' });
    await assert.rejects(handler(request({ toUserEmail: 'outsider@example.test', requestId: '72345678-1234-1234-1234-123456789012' })), { code: 'permission-denied' });
    const ledger = (await root.collection('cashMovements').get()).docs.map(doc => doc.data());
    assert.equal(ledger.filter(row => row.type === 'entrega').length, 3);
    assert.equal(availablePersonalCents(ledger, 'admin@example.test'), 1000);
    const legacyId = 'subdelivery-a2345678-1234-1234-1234-123456789012';
    await root.collection('cashMovements').doc(legacyId).set({ type: 'transferencia', subdelivery: true, cashAccount: 'personal', amount: 1, fromUserEmail: 'admin@example.test', toUserEmail: 'recipient@example.test' });
    await assert.rejects(handler(confirmation(legacyId)), { code: 'permission-denied' });
  } finally { await deleteApp(app); }
});

test('project cash recipients and collaborator handovers respect current access and reserve one balance', { skip: !process.env.FIRESTORE_EMULATOR_HOST }, async () => {
  assert.ok(process.env.GCLOUD_PROJECT?.startsWith('demo-'));
  const { initializeApp, deleteApp } = require('firebase-admin/app');
  const { getFirestore, FieldValue } = require('firebase-admin/firestore');
  const { createProviderFinanceHandler } = require('./providerFinance');
  // Other emulator suites create a second general cash administrator with the
  // same address. Keep this identity directory isolated so ambiguity checks stay real.
  const app = initializeApp({ projectId: 'demo-goat-cash-participants' }, 'cash-participants-tests');
  const db = getFirestore(app);
  const timestamp = FieldValue.serverTimestamp;
  const handler = createCashSubdeliveryHandler({ db, timestamp });
  const finance = createProviderFinanceHandler({ db, timestamp });
  const projectId = 'bancor-demo';
  const project = db.doc(`projects/${projectId}`);
  const people = {
    producer: 'producer@example.test', area: 'area@example.test', summary: 'summary@example.test',
    blocked: 'blocked@example.test', outsider: 'outsider@example.test', extraAdmin: 'extra-admin@example.test',
    tomas: 'tomas@granberta.com', agustin: 'agustin@granberta.com', guido: 'guido@bani-vfx.com',
  };
  const call = (uid, data, verified = true) => handler({ auth: { uid, token: { email: people[uid], email_verified: verified } }, data: { projectId, ...data } });
  const intent = (number, to, amount, extra) => ({
    requestId: `${number}2345678-1234-1234-1234-123456789012`, toUserEmail: people[to], amount, receiptVersion: 1, ...extra,
  });
  const returnData = { action: 'createReturn', date: '2026-11-25T15:00:00.000Z' };
  const movement = id => project.collection('cashMovements').doc(id);
  try {
    const seed = db.batch();
    seed.set(project, { createdBy: 'tomas', collaboratorEmails: [people.producer, people.area, people.summary, people.blocked] });
    for (const [uid, email] of Object.entries(people)) {
      seed.set(db.doc(`users/${uid}`), { email, role: ['extraAdmin', 'tomas', 'agustin', 'guido'].includes(uid) ? 'admin' : 'colaborador',
        displayName: uid, bankAccount_cbu: 'dato que no debe aparecer' });
    }
    for (const [uid, role, areas, tabs] of [
      ['producer', 'jefe_produccion', ['Campo'], ['cajas']], ['area', 'jefe_area', ['Arte'], ['cajas']],
      ['summary', 'jefe_area', [], ['resumen']], ['blocked', 'jefe_area', [], ['cajas']],
    ]) seed.set(project.collection('collaborators').doc(people[uid]), { uid, email: people[uid], role, allowedCategories: areas, allowedTabs: tabs });
    seed.set(db.doc(`teamAccessEmails/${people.blocked}`), { status: 'pending' });
    seed.set(movement('funds'), { type: 'entrega', cashAccount: 'general', status: 'confirmed', amount: 100, toUserEmail: people.producer });
    await seed.commit();

    const options = await call('producer', { action: 'recipients' });
    assert.deepEqual(options.returns.map(row => row.email).sort(), [people.tomas, people.agustin, people.guido].sort());
    assert.ok(options.transfers.some(row => row.email === people.area), 'people in a different area remain eligible');
    assert.ok(options.transfers.some(row => row.email === people.summary), 'a person can acknowledge a handover without a financial tab');
    assert.ok(!options.transfers.some(row => [people.producer, people.blocked, people.outsider, people.extraAdmin].includes(row.email)));
    assert.ok([...options.returns, ...options.transfers].every(row => Object.keys(row).sort().join(',') === 'displayName,email'));
    await assert.rejects(call('outsider', { action: 'recipients' }), { code: 'permission-denied' });
    await assert.rejects(call('producer', { action: 'recipients' }, false), { code: 'permission-denied' });
    await assert.rejects(call('summary', intent(2, 'area', 1)), { code: 'permission-denied' });
    await assert.rejects(call('producer', intent(2, 'blocked', 1)), { code: 'permission-denied' });
    await assert.rejects(call('producer', intent(2, 'outsider', 1)), { code: 'permission-denied' });
    await assert.rejects(call('producer', intent(2, 'extraAdmin', 1, returnData)), { code: 'permission-denied' });
    await assert.rejects(call('producer', intent(2, 'producer', 1)), { code: 'invalid-argument' });

    const saved = await call('producer', intent(3, 'guido', 15, returnData));
    const returned = (await movement(saved.id).get()).data();
    assert.equal(returned.status, 'pending');
    assert.equal(returned.type, 'devolucion');
    assert.equal(returned.cashAccount, 'general');
    assert.equal(returned.toUserId, 'guido');
    assert.equal((await call('producer', intent(3, 'guido', 15, returnData))).repeated, true);
    const transfer = await call('producer', intent(4, 'summary', 25));
    const rows = () => project.collection('cashMovements').get().then(result => result.docs.map(doc => doc.data()));
    assert.equal(availablePersonalCents(await rows(), people.producer), 6000);
    assert.equal(availablePersonalCents(await rows(), people.summary), 0);
    const ownNotice = () => finance({ auth: { uid: 'summary', token: { email: people.summary, email_verified: true } },
      data: { action: 'personalCashMovements', projectId } });
    assert.deepEqual((await ownNotice()).movements.map(row => row.id), [transfer.id]);
    await assert.rejects(call('producer', { action: 'confirm', movementId: transfer.id }), { code: 'permission-denied' });
    await assert.rejects(call('area', { action: 'confirm', movementId: transfer.id }), { code: 'permission-denied' });
    await call('summary', { action: 'confirm', movementId: transfer.id });
    assert.equal(availablePersonalCents(await rows(), people.summary), 2500);
    assert.equal(availablePersonalCents(await rows(), people.producer), 6000);
    assert.deepEqual((await ownNotice()).movements, []);
    const contested = await Promise.allSettled([call('producer', intent(5, 'area', 40)), call('producer', intent(6, 'agustin', 40, returnData))]);
    assert.equal(contested.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(contested.find(result => result.status === 'rejected').reason.code, 'failed-precondition');
    assert.equal(availablePersonalCents(await rows(), people.producer), 2000);

    const generalReturn = intent(7, undefined, 10, returnData);
    delete generalReturn.toUserEmail;
    const pooled = await call('producer', generalReturn);
    const unassigned = (await movement(pooled.id).get()).data();
    assert.equal(unassigned.status, 'pending');
    assert.equal(unassigned.toUserEmail, undefined);
    assert.equal(availablePersonalCents(await rows(), people.producer), 1000);
    assert.equal((await call('producer', generalReturn)).repeated, true);
    await assert.rejects(call('producer', { action: 'confirmReturn', movementId: pooled.id }), { code: 'permission-denied' });
    await assert.rejects(call('extraAdmin', { action: 'confirmReturn', movementId: pooled.id }), { code: 'permission-denied' });
    await assert.rejects(call('tomas', { action: 'confirmReturn', movementId: pooled.id }, false), { code: 'permission-denied' });
    await assert.rejects(call('tomas', { action: 'confirmReturn', movementId: transfer.id }), { code: 'permission-denied' });
    const confirmation = { action: 'confirmReturn', movementId: pooled.id };
    const raced = await Promise.allSettled([call('tomas', confirmation), call('agustin', confirmation)]);
    assert.equal(raced.filter(result => result.status === 'fulfilled').length, 1);
    assert.match(raced.find(result => result.status === 'rejected').reason.message, /ya fue confirmada/);
    const confirmedReturn = (await movement(pooled.id).get()).data();
    assert.equal(confirmedReturn.status, 'confirmed');
    assert.equal((await call(confirmedReturn.confirmedBy, confirmation)).repeated, true);
    assert.equal(availablePersonalCents(await rows(), people.producer), 1000, 'confirmation settles a prior reservation, not a second debit');
    await call('agustin', { action: 'confirmReturn', movementId: saved.id });
    assert.equal((await movement(saved.id).get()).data().confirmedBy, 'agustin', 'legacy pending returns can also be received by another custodian');
    const ownReturn = intent(8, undefined, 1, returnData);
    delete ownReturn.toUserEmail;
    await movement('guido-funds').set({ type: 'entrega', status: 'confirmed', cashAccount: 'general', amount: 5, toUserEmail: people.guido });
    const fromGuido = await call('guido', ownReturn);
    await assert.rejects(call('guido', { action: 'confirmReturn', movementId: fromGuido.id }), { code: 'permission-denied' });
    await call('tomas', { action: 'confirmReturn', movementId: fromGuido.id });
  } finally { await deleteApp(app); }
});
