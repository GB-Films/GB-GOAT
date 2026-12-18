import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { hash } = require('../functions/providerPortalModel');
const { createSignedThirdPartyService } = require('../functions/signedThirdPartyDeclaration');

export async function testSignedThirdParty({ db, deps, own, adminCall, signActual, third, admin }) {
  const original = (await db.doc(`providerPortalDeclarations/${third.id}`).get()).data();
  const aliasOnly = { ...original.content, party: { ...original.content.party, cbu: '', alias: 'cuenta.historica' },
    terms: original.content.terms.replace(original.content.party.cbu, 'cuenta.historica') };
  const content = { ...aliasOnly, termsVersion: 'third-party-v4' };
  const legacy = { ...original, content, status: 'pending_signature', id: 'legacy-third-party-test' };
  delete legacy.activation; delete legacy.effectiveRoles; delete legacy.proof; delete legacy.signedAt;
  legacy.contentHash = hash({ kind: legacy.kind, providerId: legacy.providerId, actor: legacy.actor, content });
  legacy.signing = await deps.sign.prepare(legacy);
  const ref = db.doc(`providerPortalDeclarations/${legacy.id}`);
  await ref.set(legacy);
  await signActual(legacy);
  const proof = await deps.sign.verify(legacy.signing, legacy.actor, legacy.contentHash);
  assert.equal(proof.complete, true);
  await ref.update({ status: 'pending_review', proof });
  const financialBefore = (await db.collection('providerFinancialRecords').get()).docs.map(row => ({ id: row.id, ...row.data() }));
  const workRef = db.doc('projects/project/areaExpenses/third-party-work');
  const workBefore = (await workRef.get()).data();
  const service = createSignedThirdPartyService(deps);
  const auditCount = async () => (await db.collection('providerPortalAudit').where('declarationId', '==', legacy.id).get()).size;

  const overview = await own({ action: 'overview', providerId: legacy.providerId });
  assert.equal(overview.declarations.find(d => d.id === legacy.id).status, 'active', 'a historical signed declaration applies on return without admin approval');
  assert.equal(overview.declarations.find(d => d.id === legacy.id).thirdPartyCurrent, true);
  assert.equal(overview.thirdPartyLastSigned.party.alias, legacy.content.party.alias);
  assert.deepEqual((await ref.get()).data().effectiveRoles, ['invoice', 'payment']);
  assert.equal((await ref.get()).data().decisions, undefined);
  assert.equal(await auditCount(), 1);
  await Promise.all([service.apply(ref), service.apply(ref), service.apply(ref)]);
  assert.equal(await auditCount(), 1, 'retries do not duplicate application');

  await ref.update({ status: 'pending_review', effectiveRoles: [], activation: admin.firestore.FieldValue.delete() });
  await Promise.all([service.apply(ref), service.apply(ref)]);
  assert.equal(await auditCount(), 2, 'simultaneous completions have a single winner');
  await ref.update({ status: 'pending_review', effectiveRoles: [] });
  const authorizations = (await adminCall({ action: 'authorizations', providerId: legacy.providerId })).authorizations;
  assert.equal(authorizations.find(d => d.id === legacy.id).valid, true, 'administrative reads also recover old signed declarations');
  await ref.update({ status: 'active', effectiveRoles: ['payment'], decisions: { payment: { decision: 'approved', reason: 'antecedente' } } });
  await adminCall({ action: 'authorizations', providerId: legacy.providerId });
  const reviews = await adminCall({ action: 'reviews' });
  assert.equal(reviews.reviews.some(d => d.kind === 'third_party'), false);
  assert.deepEqual((await ref.get()).data().effectiveRoles, ['invoice', 'payment']);
  assert.equal((await ref.get()).data().decisions.invoice, undefined, 'automatic activation does not invent fiscal approval');

  for (const status of ['revoked', 'rejected']) {
    await ref.update({ status, effectiveRoles: [] });
    await service.apply(ref);
    assert.equal((await ref.get()).data().status, status);
  }
  await ref.update({ status: 'pending_review', decisions: { invoice: { decision: 'rejected' } }, effectiveRoles: [] });
  await service.apply(ref);
  assert.deepEqual((await ref.get()).data().effectiveRoles, []);
  await ref.update({ decisions: {}, status: 'pending_review' });
  const membershipRef = db.doc(`providerPortalUsers/${legacy.actor.uid}/memberships/${legacy.providerId}`);
  const membership = (await membershipRef.get()).data();
  const racing = createSignedThirdPartyService({ ...deps, sign: { verify: async (...args) => {
    const verified = await deps.sign.verify(...args);
    await membershipRef.update({ status: 'revoked' });
    return verified;
  } } });
  await assert.rejects(racing.apply(ref), /cuenta registrada/);
  assert.equal((await ref.get()).data().status, 'pending_review');
  await membershipRef.set(membership);

  await workRef.update({ providerId: 'foreign' });
  await assert.rejects(service.apply(ref), /trabajo cambió/);
  assert.equal((await ref.get()).data().status, 'pending_review');
  const broken = await own({ action: 'overview', providerId: legacy.providerId });
  assert.match(broken.declarations.find(d => d.id === legacy.id).applicationIssue, /nueva declaración/);
  await workRef.set(workBefore);
  const projectRef = db.doc('projects/project');
  const projectBefore = (await projectRef.get()).data();
  await projectRef.update({ activeAreas: [] });
  await assert.rejects(service.apply(ref), /trabajo cambió/);
  assert.equal((await ref.get()).data().status, 'pending_review');
  await projectRef.set(projectBefore);
  await ref.update({ content: { ...content, party: { ...content.party, alias: 'tampered.alias' } } });
  await assert.rejects(service.apply(ref), /comprobar/);
  assert.equal((await ref.get()).data().status, 'pending_review');
  await ref.update({ content });
  await service.apply(ref);
  assert.deepEqual((await workRef.get()).data(), workBefore, 'only the third-party flag is written; money and history stay intact');
  assert.deepEqual((await db.collection('providerFinancialRecords').get()).docs.map(row => ({ id: row.id, ...row.data() })), financialBefore, 'signatures never create or modify financial records');
  const preferencesRef = db.doc(`providerPortalPreferences/${hash({ providerId: original.providerId, uid: original.actor.uid })}`);
  const beforePreferences = await preferencesRef.get(), beforeRevocation = (await ref.get()).data();
  const newWorks = ['reuse-signed-third-party', 'reuse-saved-third-party', 'reuse-unselected-work'].map(key => db.doc(`projects/project/areaExpenses/${key}`));
  const work = { providerId: original.providerId, description: 'Próximo trabajo de prueba', area: 'Campo', total: 100, paymentHistory: [] };
  const temporaryDeclarations = [];
  try {
    await Promise.all(newWorks.map(ref => ref.create(work)));
    await own({ action: 'saveThirdPartyDetails', providerId: original.providerId, ...original.content.party, name: 'Tercero guardado anterior', cuit: '20123456786', holderCuit: '', cbu: '0000003101234567891235', alias: 'cuenta.previa' });
    await own({ action: 'saveThirdPartyDetails', providerId: original.providerId, ...original.content.party, alias: 'cuenta.guardada' });
    const pendingAttempt = 'legacy-unfinished-third-party-draft';
    const pendingId = hash({ uid: original.actor.uid, attempt: pendingAttempt });
    const pendingContent = { ...aliasOnly, party: { ...aliasOnly.party, alias: 'cuenta.sin.firma' },
      terms: aliasOnly.terms.replace(aliasOnly.party.alias, 'cuenta.sin.firma') };
    const pendingDocument = { kind: original.kind, providerId: original.providerId, actor: original.actor, content: pendingContent,
      contentHash: hash({ kind: original.kind, providerId: original.providerId, actor: original.actor, content: pendingContent }),
      status: 'preparing', createdAt: admin.firestore.FieldValue.serverTimestamp() };
    await db.doc(`providerPortalDeclarations/${pendingId}`).create(pendingDocument);
    temporaryDeclarations.push(pendingId);
    const pending = await own({ action: 'prepareThirdParty', providerId: original.providerId, attemptId: pendingAttempt,
      ...original.content.party, cbu: '', alias: 'cuenta.sin.firma', roles: ['invoice', 'payment'], workKeys: original.content.workKeys, responsibilityConfirmed: true });
    assert.equal(pending.id, pendingId);
    assert.equal(pending.contentHash, pendingDocument.contentHash, 'reintenta el original anterior sin reescribir su contenido');
    assert.equal(pending.status, 'pending_signature');
    const withDraft = await own({ action: 'overview', providerId: original.providerId });
    assert.equal(withDraft.thirdPartyDefaults.alias, 'cuenta.guardada');
    assert.equal(withDraft.thirdPartyLastSigned.party.alias, content.party.alias);
    const choices = withDraft.thirdPartyChoices;
    assert.deepEqual(choices.find(choice => choice.party.alias === 'cuenta.sin.firma')?.source, 'saved');
    assert.deepEqual(choices.find(choice => choice.party.alias === 'cuenta.guardada')?.source, 'saved');
    for (const [index, source, alias] of [[0, 'signed', content.party.alias], [1, 'saved', 'cuenta.previa']]) {
      const chosen = choices.find(choice => choice.source === source && choice.party.alias === alias);
      assert(chosen, `el tercero ${source} aparece entre los datos reutilizables`);
      assert.deepEqual(Object.keys(chosen).sort(), ['party', 'source']);
      const workKey = newWorks[index].path.replace(/^projects\//, '');
      const file = { base64: Buffer.from(`%PDF-third-party-${source}`).toString('base64'), contentType: 'application/pdf', fileName: 'factura.pdf' };
      const upload = () => own({ action: 'uploadInvoice', providerId: original.providerId, workKey, attemptId: `invoice-third-party-${source}`, file });
      if (index === 0) assert.equal((await upload()).uploaded, true, 'el proveedor puede adjuntar antes de firmar');
      const beforeSigning = (await newWorks[index].get()).data();
      assert.equal(beforeSigning.thirdPartyPayoutRequired, undefined);
      const input = { action: 'prepareThirdParty', providerId: original.providerId, attemptId: `reuse-details-${source}`,
        ...chosen.party, roles: ['invoice', 'payment'], workKeys: [workKey], responsibilityConfirmed: true };
      if (source === 'signed') await assert.rejects(own(input), /Ingresá el CBU o CVU/);
      const request = { ...input, cbu: chosen.party.cbu || original.content.party.cbu };
      let next = await own(request);
      if (next.replacement) {
        assert.equal(next.replacement.workCount, 1);
        next = await own({ ...request, replacementConfirmation: next.replacement.confirmation });
      }
      temporaryDeclarations.push(next.id);
      assert.equal(next.content.party.alias, alias);
      assert.deepEqual(next.content.workKeys, [workKey]);
      assert.deepEqual((await newWorks[index].get()).data(), beforeSigning, 'preparar no autoriza todavía');
      await signActual(next);
      const signed = await own({ action: 'completeDeclaration', providerId: original.providerId, declarationId: next.id });
      assert.equal(signed.status, 'active');
      assert.deepEqual((await newWorks[index].get()).data(), { ...beforeSigning, thirdPartyPayoutRequired: true });
      if (index === 1) assert.equal((await upload()).uploaded, true, 'el proveedor también puede adjuntar después de firmar');
      const downloaded = await own({ action: 'download', providerId: original.providerId, workKey, kind: 'invoice', index: 0 });
      assert.equal(downloaded.base64, file.base64);
      assert.deepEqual((await newWorks[2].get()).data(), work, 'la firma no alcanza a otro trabajo del mismo proyecto');
    }
    const revoke = { action: 'revokeThirdParty', providerId: original.providerId, declarationId: legacy.id };
    assert.deepEqual(await own(revoke), { status: 'revoked' });
    const revoked = (await ref.get()).data();
    assert.deepEqual(await own(revoke), { status: 'revoked' });
    assert.deepEqual((await ref.get()).data(), revoked, 'retries preserve the same revocation');
    const afterRevoke = await own({ action: 'overview', providerId: original.providerId });
    assert(afterRevoke.thirdPartyChoices.some(({ source, party }) => source === 'signed' && party.alias === content.party.alias));
    assert.deepEqual((await workRef.get()).data(), workBefore, 'revocation and reuse preserve existing project records');
  } finally {
    await ref.set(beforeRevocation);
    for (const id of temporaryDeclarations) await db.doc(`providerPortalDeclarations/${id}`).delete();
    await Promise.all(newWorks.map(ref => ref.delete()));
    if (beforePreferences.exists) await preferencesRef.set(beforePreferences.data()); else await preferencesRef.delete();
  }
  console.log('PASS third-party signed activation, legacy recovery, reuse of signed and saved payees, scoped signing, concurrency and revocation');
}
