import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function testAiInvoiceIntake({ db, call, adminRequest }) {
  const projectId = 'ai-invoice-review', hiddenProjectId = 'ai-invoice-existing', queue = 'Facturas IA por revisar';
  const root = db.doc(`projects/${projectId}`), hidden = db.doc(`projects/${hiddenProjectId}`);
  const email = uid => `${uid}@example.test`;
  const request = (uid, data, verified = true) => ({ auth: { uid, token: { email: email(uid), email_verified: verified } }, data });
  const admin = data => call(adminRequest(data));
  const as = (uid, data) => call(request(uid, data));
  const ids = ['ai-lead', 'ai-area', 'ai-read-only', 'ai-outsider', 'ai-future-lead'];
  const grant = (role, allowedCategories, canEditBudgetAreas = true) => ({
    role, allowedCategories, allowedTabs: ['areas'], canEditBudgetAreas,
  });
  const areas = ['Arte', 'Campo', 'Oculta'];
  const seed = db.batch();
  seed.set(root, { name: 'IA Prueba', categories: areas, activeAreas: areas, budgetRevision: 3 });
  seed.set(hidden, { name: 'Proyecto de otro ámbito', categories: ['Oculta'], activeAreas: ['Oculta'], budgetRevision: 5 });
  for (const uid of ids) seed.set(db.doc(`users/${uid}`), { email: email(uid), role: 'colaborador' });
  for (const [uid, permissions] of [
    ['ai-lead', grant('jefe_produccion', ['Arte'])], ['ai-area', grant('jefe_area', ['Arte'])],
    ['ai-read-only', grant('jefe_produccion', ['Arte'], false)],
  ]) seed.set(root.collection('collaborators').doc(email(uid)), permissions);
  seed.set(hidden.collection('collaborators').doc(email('ai-outsider')), grant('jefe_produccion', ['Oculta']));
  seed.set(db.doc('providers/ai-supplier'), { name: 'Proveedor ficticio', cuit: '20-00000000-1' });
  const previousPayment = { id: 'paid', amount: 120, createdBy: 'admin', createdByEmail: 'admin@example.test' };
  const existing = { area: 'Oculta', subcategory: '', description: 'Sonido de sala', quantity: 1, unitPrice: 120, total: 120,
    providerId: 'ai-supplier', providerName: 'Proveedor ficticio', paymentHistory: [previousPayment], paid: true, createdBy: 'existing-author' };
  seed.set(hidden.collection('areaExpenses').doc('existing'), existing);
  await seed.commit();
  const invoice = (id, number, net, aiIntake, allocations) => ({ action: 'create', kind: 'invoice', id, providerId: 'ai-supplier',
    date: '2026-11-30', issuerName: 'Proveedor ficticio', issuerCuit: '20000000001', recipientCuit: '30000000002',
    number: `C 00001-${String(number).padStart(8, '0')}`, net, total: net,
    file: { path: `providerFinance/ai-supplier/${id}/factura.pdf`, fileName: 'factura.pdf' }, aiIntake, allocations });
  const input = invoice('ai-created', 9001, 150, { mode: 'new', projectId, description: 'Material de arte' });
  const unauthorized = adminRequest(input);
  unauthorized.auth.token.email_verified = false;
  await assert.rejects(call(unauthorized), { code: 'permission-denied' });
  await assert.rejects(as('ai-lead', input), { code: 'permission-denied' });
  await assert.rejects(admin({ ...input, issuerCuit: '20000000002' }), /CUIT emisor/);
  const result = await admin(input);
  assert.equal(result.createdExpense, true);
  assert.equal(result.targets.length, 1);
  assert.deepEqual(await admin(input), result, 'retry returns the original target');
  await assert.rejects(admin({ ...input, id: 'ai-duplicate' }), /ya está registrada/);
  const { itemId } = result.targets[0];
  const row = root.collection('areaExpenses').doc(itemId);
  const original = (await row.get()).data();
  assert.equal(original.area, queue);
  assert.equal(original.total, 150);
  assert.equal(original.sharedInvoices[0].id, 'ai-created');
  assert.equal(original.invoiceIntakeRecordId, 'ai-created');
  assert.equal(original.createdBy, 'admin');
  assert.equal((await root.collection('areaExpenses').get()).size, 1);
  assert.deepEqual((await root.get()).data().activeAreas, [...areas, queue]);
  assert.equal((await db.doc('providerFinancialRecords/ai-created').get()).data().intakeSource, 'ai');
  assert.equal((await hidden.get()).data().aiInvoiceReviewEnabled, undefined);

  const snapshot = { action: 'projectScopedSnapshot', projectId, tab: 'areas' };
  const lead = await as('ai-lead', snapshot), chief = await as('ai-area', snapshot);
  assert.equal(lead.areaExpenses[0].invoiceIntakeSource, 'ai');
  assert.ok(lead.project.activeAreas.includes(queue));
  assert.ok(chief.areaExpenses.every(expense => expense.id !== itemId));
  assert.ok(!chief.project.activeAreas.includes(queue));
  await assert.rejects(as('ai-outsider', snapshot), { code: 'permission-denied' });
  const download = { action: 'download', id: 'ai-created', projectId, collectionName: 'areaExpenses', itemId };
  assert.equal((await as('ai-lead', download)).base64, 'JVBERg==');
  await assert.rejects(as('ai-area', download), { code: 'permission-denied' });

  await admin({ action: 'projectAssignCollaborator', projectId, uid: 'ai-future-lead', email: email('ai-future-lead'),
    role: 'jefe_produccion', categories: ['Arte'] });
  assert.ok((await as('ai-future-lead', snapshot)).project.activeAreas.includes(queue));

  const payment = { id: 'paid-ai', amount: 20, method: 'caja_efectivo', cashAccount: 'personal', cashMovementId: 'ai-cash', createdBy: 'ai-lead' };
  await row.update({ paymentHistory: [payment], paymentLocked: true, paymentAuthorIds: ['ai-lead'] });
  const cash = root.collection('cashMovements').doc('ai-cash');
  await cash.set({ type: 'pago', area: queue, collectionName: 'areaExpenses', itemId, paymentId: payment.id, amount: 20 });
  const move = { action: 'reclassifyAreaExpenses', projectId, kind: 'expense', operationId: randomUUID(), itemId,
    fromArea: queue, fromSubcategory: '', targetArea: 'Arte', targetSubcategory: '', expectedRevision: 4 };
  await assert.rejects(as('ai-area', move), { code: 'permission-denied' });
  await assert.rejects(as('ai-read-only', move), { code: 'permission-denied' });
  await assert.rejects(as('ai-lead', { ...move, targetArea: 'Oculta' }), { code: 'permission-denied' });
  await as('ai-lead', move);
  const moved = (await row.get()).data();
  assert.equal(moved.area, 'Arte');
  for (const field of ['total', 'sharedInvoices', 'providerId', 'createdBy', 'invoiceIntakeRecordId']) assert.deepEqual(moved[field], original[field]);
  assert.deepEqual(moved.paymentHistory, [payment]);
  assert.equal((await cash.get()).data().area, 'Arte');
  assert.equal((await db.doc('providerFinancialRecords/ai-created').get()).data().allocations[0].area, 'Arte');
  assert.equal((await root.collection('areaExpenses').get()).size, 1, 'moving keeps one expense');
  assert.equal((await as('ai-area', download)).base64, 'JVBERg==', 'the document follows the valid destination scope');
  const retryAfterMove = await admin(input);
  assert.deepEqual(retryAfterMove.targets, result.targets);

  const exact = invoice('ai-existing', 9002, 120,
    { mode: 'new', projectId: hiddenProjectId, description: ' Sónido  de sala ' });
  await assert.rejects(admin({ ...exact, aiIntake: { ...exact.aiIntake, description: 'Otro servicio' } }), /mismo concepto o importe/);
  await assert.rejects(admin(exact), error => error.details?.reason === 'AI_INVOICE_REVIEW_CANDIDATES'
    && error.details.candidates[0].itemId === 'existing');
  assert.deepEqual((await hidden.collection('areaExpenses').doc('existing').get()).data(), existing);
  const linked = await admin({ ...exact, aiIntake: { mode: 'existing' }, allocations: [
    { projectId: hiddenProjectId, collectionName: 'areaExpenses', itemId: 'existing', amount: 120 },
  ] });
  assert.equal(linked.createdExpense, false);
  assert.equal(linked.targets[0].itemId, 'existing');
  const saved = (await hidden.collection('areaExpenses').doc('existing').get()).data();
  for (const field of Object.keys(existing)) assert.deepEqual(saved[field], existing[field]);
  assert.equal(saved.sharedInvoices[0].id, 'ai-existing');
  assert.equal((await hidden.get()).data().aiInvoiceReviewEnabled, undefined);
  assert.equal((await hidden.collection('areaExpenses').get()).size, 1);
  await assert.rejects(as('ai-lead', { ...snapshot, projectId: hiddenProjectId }), { code: 'permission-denied' });

  const explicitRow = hidden.collection('budgetItems').doc('existing-budget');
  await explicitRow.set({ ...existing, area: 'Presupuesto', description: 'Sonido varias jornadas', total: 165, unitPrice: 165, paid: false });
  const explicit = await admin(invoice('ai-explicit', 9003, 120, { mode: 'existing' }, [
    { projectId: hiddenProjectId, collectionName: 'budgetItems', itemId: 'existing-budget', amount: 120 },
  ]));
  assert.equal(explicit.createdExpense, false);
  assert.equal((await explicitRow.get()).data().total, 165);
  assert.deepEqual((await explicitRow.get()).data().paymentHistory, [previousPayment]);
  assert.equal((await hidden.get()).data().aiInvoiceReviewEnabled, undefined);
  const nextPeriod = invoice('ai-next-period', 9004, 120,
    { mode: 'new', projectId: hiddenProjectId, description: 'Sonido de sala' });
  let reviewed;
  await assert.rejects(admin(nextPeriod), error => {
    reviewed = error.details?.candidateReview;
    return typeof reviewed === 'string' && error.details.candidates.some(row => row.itemId === 'existing' && row.invoiceCount === 1);
  });
  assert.deepEqual((await hidden.collection('areaExpenses').doc('existing').get()).data(), saved);
  await hidden.collection('areaExpenses').doc('existing').update({ observation: 'Revisado' });
  await assert.rejects(admin({ ...nextPeriod, aiIntake: { ...nextPeriod.aiIntake, reviewedCandidates: reviewed } }), error => {
    assert.notEqual(error.details?.candidateReview, reviewed);
    reviewed = error.details?.candidateReview;
    return typeof reviewed === 'string';
  });
  const distinct = await admin({ ...nextPeriod, aiIntake: { ...nextPeriod.aiIntake, reviewedCandidates: reviewed } });
  assert.equal(distinct.createdExpense, true);
  assert.equal((await hidden.collection('areaExpenses').doc(distinct.targets[0].itemId).get()).data().area, queue);
  assert.equal((await hidden.collection('areaExpenses').doc('existing').get()).data().sharedInvoices.length, 1);
  const dollarInput = { ...invoice('ai-usd', 9005, 2, { mode: 'new', projectId, description: 'Asistencia' }), currency: 'USD' };
  await assert.rejects(admin(dollarInput), /cotización/);
  const usd = await admin({ ...dollarInput, exchangeRate: 1000 });
  assert.equal((await root.collection('areaExpenses').doc(usd.targets[0].itemId).get()).data().total, 2000);
  await assert.rejects(admin({ ...invoice('ai-third-party', 9006, 1, { mode: 'new', projectId, description: 'Otro' }),
    thirdPartyAuthorizationId: 'third-party' }), /gastos existentes/);
  console.log('PASS assisted invoices: atomic intake, fiscal duplicate protection, existing work, scoped roles and same-row reclassification.');
}
