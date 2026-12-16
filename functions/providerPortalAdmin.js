const { HttpsError } = require("firebase-functions/v2/https");
const { createTeamProviderAssignment } = require('./teamProviderAssignment');
const { createTeamOnboarding } = require('./teamOnboarding');
const { hasTeamWorkAccess } = require('./teamWorkAccess');
const { checkCompanyReview } = require('./providerRepresentation');
const { createProviderWorkAuthorizations } = require('./providerWorkAuthorizations');
const { createCashReceiptService } = require('./providerCashReceipts');
const { projectFinanceAccess } = require('./projectFinanceAccess');
const { canReadExpenseArea, canReadTab, canReadDocument, deny } = require('./projectReadScope');
const { portalPersonalClassification } = require('./providerPersonalClassificationPortal');

const { COMPANY_EVIDENCE, LEGACY_COMPANY_EVIDENCE } = require('./providerEvidence');
const { thirdPartyIsCurrent } = require('./providerThirdPartyDeclaration');
const { createSignedThirdPartyService } = require('./signedThirdPartyDeclaration');
const { createProviderAdministrativeRecords, assertProviderPortalAllowed, isAdministrativeRecord } = require('./providerAdministrativeRecords');
const {
  expenseInvoices,
  dateKey,
  fail,
  id,
  email,
  text,
  hash,
  list,
  accessCandidates,
} = require("./providerPortalModel");
function createProviderPortalAdminHandler({
  db,
  timestamp,
  sign,
  clock = () => new Date(),
  findAccount,
  findAccountByUid,
  generalCashRoster,
}) {
  const thirdParties = createSignedThirdPartyService({ db, timestamp, clock, sign });
  const administrative = createProviderAdministrativeRecords({ db, timestamp });
  const cashReceipts = createCashReceiptService({ db, timestamp, sign, clock });
  const groupedCashReceipts = require('./groupedCashReceipt').createGroupedCashReceiptService({ db, timestamp, sign, clock, findAccount });
  return async (request) => {
    if (!request.auth?.uid || request.auth.token?.email_verified !== true)
      throw new HttpsError("unauthenticated", "Iniciá sesión.");
    const actor = {
      uid: request.auth.uid,
      email: email(request.auth.token.email),
    };
    const user = (await db.doc(`users/${actor.uid}`).get()).data();
    const input = request.data || {};
    const teamAccess = (await db.doc(`teamAccessEmails/${actor.email}`).get()).data();
    if (actor.email !== 'info@granbertafilms.com'
      && ((user?.teamOnboarding && !hasTeamWorkAccess(user)) || teamAccess?.status === 'pending'))
      throw new HttpsError('permission-denied', 'Completá el alta de equipo antes de acceder al trabajo.');
    if (['teamCreateInvite','teamReviews','resolveTeamProvider','reviewTeamAccess','reviewTeamProfile'].includes(input.action))
      return createTeamOnboarding({ db, timestamp, clock, findAccount }).admin(actor, input);
    if (['teamProviderCandidates', 'teamProviderPreview', 'teamAssignProvider'].includes(input.action)) {
      const teamProviderAction = { teamProviderCandidates: 'search', teamProviderPreview: 'preview', teamAssignProvider: 'assign' }[input.action];
      if (request.auth.token?.firebase?.sign_in_provider !== 'google.com') throw new HttpsError('permission-denied', 'Ingresá con tu cuenta Google de administración.');
      return createTeamProviderAssignment({ db, timestamp, findAccount })[teamProviderAction](actor, input);
    }
    const global =
      ["admin", "ayudante_admin"].includes(user?.role) ||
      actor.email === "info@granbertafilms.com";
    if (['generalCashBook', 'registerGeneralCash', 'retryGeneralCashReceipt', 'generalCashFile'].includes(input.action)) {
      if (request.auth.token.firebase?.sign_in_provider !== 'google.com') deny();
      return require('./generalCashReceipts').createGeneralCashReceipts({
        db, timestamp, clock, sign, findAccount, roster: generalCashRoster,
      })(actor, input);
    }
    if (['groupedCashDeliveries', 'groupedCashBalance', 'registerGroupedCashDelivery', 'settledCashReceiptCandidates', 'requestSettledCashReceipt'].includes(input.action)) {
      if (actor.email !== 'info@granbertafilms.com' && (user?.role !== 'admin' || !hasTeamWorkAccess(user))) deny();
      return groupedCashReceipts.handle(actor, input);
    }
    if (['registerCashReimbursement', 'groupedCashDelivery', 'requestGroupedCashReceipt', 'cancelGroupedCashDelivery'].includes(input.action)) {
      return groupedCashReceipts.handle(actor, input);
    }
    if (['cashReceiptSource', 'requestCashReceipt', 'cashReceiptFile', 'cancelCashReceipt'].includes(input.action)) return cashReceipts.admin(actor, input);
    if (['workAuthorizations', 'workAuthorizationFile'].includes(input.action))
      return createProviderWorkAuthorizations({ db, sign, clock })(actor, input);
    const projectAction = [
      "projectDocuments",
      "projectFile",
      "connectProject",
      "projectContractSource",
      "prepareProjectContract",
    ].includes(input.action);
    if (!global && !projectAction) throw new HttpsError('permission-denied', 'Sólo administración.');
    const signProjectId = projectAction ? id(input.projectId) : '';
    const signAccess = projectAction ? await projectFinanceAccess({ db, actor, projectId: signProjectId }) : null;
    if (signAccess && (!canReadTab(signAccess, 'documentos')
      || !signAccess.admin && !['projectDocuments', 'projectFile'].includes(input.action))) deny();
    async function canReadGroupedReceipt(receiptId) {
      if (!signAccess.globalAdmin) return false;
      const receipt = (await db.doc(`providerCashReceipts/${receiptId}`).get()).data();
      if (!receipt?.deliveryId) return false;
      const delivery = (await db.doc(`providerCashDeliveries/${id(receipt.deliveryId)}`).get()).data();
      if (delivery?.mode === require('./settledCashReceipt').settledCashMode) {
        try { await require('./groupedCashDelivery').createGroupedCashDelivery({ db, timestamp }).load(actor, delivery.id); return true; }
        catch (error) { if (error.code === 'permission-denied') return false; throw error; }
      }
      return delivery?.cashAccount === 'general'
        ? require('./generalCashAccess').canAccessGeneralCash(actor.email)
        : delivery?.requestedBy.email === actor.email;
    }
    async function readableSignDocument(document) {
      if (document.source === 'cash_receipt' && document.grouped) return canReadGroupedReceipt(id(document.id));
      if (signAccess.admin) return true;
      const documentId = id(document.id);
      if (document.source === 'cash_receipt') {
        const receipt = (await db.doc(`providerCashReceipts/${documentId}`).get()).data();
        const scope = receipt?.scope;
        if (scope?.projectId !== signProjectId || !['areaExpenses', 'budgetItems'].includes(scope.collectionName)) return false;
        const row = (await db.doc(`projects/${signProjectId}/${scope.collectionName}/${id(scope.itemId)}`).get()).data();
        return row?.providerId === receipt.providerId && canReadExpenseArea(signAccess, scope.collectionName, row);
      }
      if (document.source === 'portal_declaration') {
        const statement = (await db.doc(`providerPortalDeclarations/${documentId}`).get()).data();
        const work = list(statement?.content?.workKeys);
        return work.length > 0 && (await Promise.all(work.map(async key => {
          const [p, name, itemId, extra] = String(key).split('/');
          if (p !== signProjectId || !['areaExpenses', 'budgetItems'].includes(name) || extra !== undefined) return false;
          const item = (await db.doc(`projects/${signProjectId}/${name}/${id(itemId)}`).get()).data();
          return item?.providerId === statement.providerId && canReadExpenseArea(signAccess, name, item);
        }))).every(Boolean);
      }
      if (document.source === 'sign_project' && document.sourceDocumentId) {
        const manual = (await db.doc(`projects/${signProjectId}/projectDocuments/${id(document.sourceDocumentId)}`).get()).data();
        return canReadDocument(signAccess, manual);
      }
      return false;
    }
    if (input.action === 'administrativeProviderState') return administrative.state(input.providerId);
    if (input.action === 'setAdministrativeProvider') return administrative.set(actor, input);
    if (['personalClassificationPreview', 'classifyPersonalProvider'].includes(input.action)) {
      if (request.auth.token?.firebase?.sign_in_provider !== 'google.com') throw new HttpsError('permission-denied', 'Ingresá con tu cuenta Google de administración.');
      return portalPersonalClassification({ db, timestamp, actor, input, findAccount, findAccountByUid });
    }
    if (['projectContractSource', 'prepareProjectContract'].includes(input.action)) {
      const projectId = id(input.projectId);
      if (input.action === 'projectContractSource') return sign.projectContractSource(projectId, id(input.documentId));
      return sign.prepareProjectContract({ ...input, projectId, documentId: id(input.documentId) }, actor);
    }
    if (input.action === "projectFile") {
      if (!signAccess.admin) {
        const { documents } = await sign.projectDocuments(signProjectId);
        const source = input.source || 'sign_project';
        const approved = documents.find(document => document.id === input.documentId && document.source === source);
        if (!approved || !await readableSignDocument(approved)) deny();
      }
      if (input.source === 'cash_receipt') {
        const receipt = (await db.doc(`providerCashReceipts/${id(input.documentId)}`).get()).data();
        if (!receipt || receipt.scope.projectId !== signProjectId && !list(receipt.content?.projectIds).includes(signProjectId)) fail('Recibo fuera del alcance de este proyecto.');
        if (receipt.deliveryId && !await canReadGroupedReceipt(id(input.documentId))) deny();
        return sign.declarationFile(receipt.signing, input.artifact);
      }
      if (input.source === "portal_declaration") {
        const d = (
          await db
            .doc(`providerPortalDeclarations/${id(input.documentId)}`)
            .get()
        ).data();
        if (
          !d ||
          !list(d.content.projectIds).includes(input.projectId) ||
          (!global && d.content.projectIds.length > 1)
        )
          fail("Declaración fuera del alcance de este proyecto.");
        return sign.declarationFile(d.signing, input.artifact);
      }
      return sign.projectFile(
        id(input.projectId),
        id(input.documentId),
        input.artifact,
      );
    }
    if (input.action === "authorizations") {
      const providerId = id(input.providerId);
      const provider = (await db.doc(`providers/${providerId}`).get()).data();
      const rows = await db
        .collection("providerPortalDeclarations")
        .where("providerId", "==", providerId)
        .limit(501)
        .get();
      if (rows.size > 500) fail("Paginar declaraciones.");
      const declarations = await thirdParties.recover(rows.docs);
      return {
        authorizations: declarations
          .filter((d) => d.kind === "third_party" && d.proof?.complete)
          .map((d) => ({
            ...d,
            valid:
              provider?.type === "persona" && d.status === "active" && thirdPartyIsCurrent(d.content, clock()),
          })),
      };
    }
    if (input.action === 'evidenceFile') return sign.evidence.read(id(input.providerId), id(input.evidenceId), actor, true);
    if (input.action === 'companyHistory') {
      const providerId = id(input.providerId);
      const provider = (await db.doc(`providers/${providerId}`).get()).data();
      if (provider?.type !== 'empresa') fail('Esta ficha no es una empresa.');
      const rows = await db.collection('providerPortalDeclarations').where('providerId', '==', providerId).limit(201).get();
      if (rows.size > 200) fail('Administración debe paginar el historial.');
      return { declarations: rows.docs.map(row => ({ id: row.id, ...row.data() })).filter(d => d.kind === 'representation'), approval: (await db.doc(`providerPortalCompanyApprovals/${providerId}`).get()).data() || null };
    }
    if (input.action === "declarationFile") {
      const providerId = id(input.providerId),
        d = (
          await db
            .doc(`providerPortalDeclarations/${id(input.declarationId)}`)
            .get()
        ).data();
      if (!d || d.providerId !== providerId || !d.proof?.complete)
        fail("Declaración inexistente o ajena.");
      return sign.declarationFile(d.signing, input.artifact);
    }
    if (input.action === "prepareAccess") {
      const providers = await db.collection("providers").limit(10001).get();
      if (providers.size > 10000) fail("Prepará la migración por lotes.");
      const records = await db.collection('providerAdministrativeRecords').limit(10001).get();
      if (records.size > 10000) fail('La clasificación de proveedores requiere paginación.');
      const administrativeIds = new Set(records.docs.filter(row => isAdministrativeRecord(row.data(), row.id)).map(row => row.id));
      const plan = accessCandidates(
        providers.docs.filter(row => !administrativeIds.has(row.id)).map((s) => ({ id: s.id, ...s.data() })),
      );
      if (input.apply === true) {
        if (user?.role !== "admin" && actor.email !== "info@granbertafilms.com")
          throw new HttpsError(
            "permission-denied",
            "Sólo administrador global.",
          );
        // Freeze the access email separately; later contact edits must never grant representation.
        for (const candidate of plan.candidates.filter(
          (c) => c.status === "ready",
        )) {
          const providerRef = db.doc(`providers/${candidate.providerIds[0]}`);
          await db.runTransaction(async (tx) => {
            const p = (await tx.get(providerRef)).data();
            await assertProviderPortalAllowed(db, providerRef.id, tx);
            if (!p || email(p.portalAccessEmail || p.email) !== candidate.email)
              fail(
                "Cambió un correo mientras preparabas los accesos. Volvé a revisar.",
              );
            if (!p.portalAccessEmail)
              tx.update(providerRef, { portalAccessEmail: candidate.email });
          });
        }
        const generation = hash(plan);
        const writer = db.bulkWriter();
        const writes = [];
        for (const row of plan.candidates)
          writes.push(
            writer.set(db.doc(`providerPortalCandidates/${row.id}`), {
              ...row,
              generation,
              preparedAt: timestamp(),
              preparedBy: actor,
            }),
          );
        await Promise.all([Promise.all(writes), writer.close()]);
        await db.doc("providerPortalConfig/accessPreparation").set({
          generation,
          counts: {
            unique: plan.candidates.filter((c) => c.status === "ready").length,
            ambiguous: plan.candidates.filter((c) => c.status === "ambiguous")
              .length,
            missing: plan.missing.length,
          },
          at: timestamp(),
          actor,
        });
      }
      return {
        applied: input.apply === true,
        unique: plan.candidates.filter((c) => c.status === "ready").length,
        ambiguous: plan.candidates.filter((c) => c.status === "ambiguous"),
        missing: plan.missing,
      };
    }
    if (input.action === "reviews") {
      const records = await db
        .collection("providerPortalDeclarations")
        .where("status", "==", "pending_review")
        .limit(201)
        .get();
      if (records.size > 200) fail("Paginar revisiones antes de continuar.");
      const declarations = await thirdParties.recover(records.docs);
      return {
        reviews: declarations.filter(r => r.kind === 'representation' && r.status === 'pending_review'
          && r.content.version !== 'company-representation-v4'),
        applicationIssues: declarations.filter(r => r.kind === 'third_party' && r.applicationIssue)
          .map(r => ({ id: r.id, providerId: r.providerId, email: r.actor?.email || '', message: r.applicationIssue })),
      };
    }
    if (input.action === "setMembership") {
      let uid = input.uid ? id(input.uid) : null;
      const providerId = id(input.providerId);
      const provider = await db.doc(`providers/${providerId}`).get();
      if (!provider.exists) fail("Proveedor inexistente.");
      const accountEmail = email(input.email);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(accountEmail))
        fail("Email inválido.");
      if (!["needs_confirmation", "revoked"].includes(input.status))
        fail("Estado inválido.");
      if (input.status !== "revoked" || !uid) {
        if (!findAccount) fail("Falta la consulta segura de cuentas.");
        let account;
        try {
          account = await findAccount(accountEmail);
        } catch {
          fail(
            "La persona debe haber ingresado con ese correo. Asociá una cuenta verificada.",
          );
        }
        if (
          !account ||
          (input.status !== "revoked" &&
            (account.disabled || !account.emailVerified)) ||
          email(account.email) !== accountEmail ||
          (uid && uid !== account.uid)
        )
          fail("La cuenta debe haber ingresado y verificado su correo.");
        uid = id(account.uid);
      }
      const membershipRef = db.doc(
        `providerPortalUsers/${uid}/memberships/${providerId}`,
      );
      await db.runTransaction(async (tx) => {
        const prior = (await tx.get(membershipRef)).data();
        if (input.status !== 'revoked') await assertProviderPortalAllowed(db, providerId, tx);
        const audit = db.collection("providerPortalAudit").doc();
        tx.set(membershipRef, {
          providerId,
          email: accountEmail,
          status: input.status,
          assignedAt: timestamp(),
          assignedBy: actor,
        });
        tx.create(audit, {
          action: "membership_changed",
          uid,
          providerId,
          previous: prior || null,
          status: input.status,
          actor,
          at: timestamp(),
        });
      });
      return { updated: true };
    }
    if (input.action === "review") {
      const ref = db.doc(
        `providerPortalDeclarations/${id(input.declarationId)}`,
      );
      const reason = text(input.reason, 1000);
      if (!reason) fail("Dejá el motivo de revisión.");
      if (!["approved", "rejected"].includes(input.decision))
        fail("Decisión inválida.");
      const preview = (await ref.get()).data();
      if (preview?.kind === 'third_party') fail('La declaración de quién factura y cobra se aplica con la firma del proveedor, sin revisión administrativa.');
      if (preview?.kind === "profile") fail("Los datos firmados se aplican desde la cuenta del proveedor, sin revisión administrativa.");
      if (preview?.kind === 'representation' && preview.content.version === 'company-representation-v4') fail('La representación declarada se habilita al completar la firma desde la cuenta registrada, sin revisión administrativa.');
      let verifiedManifest = null;
      if (input.decision === 'approved' && preview?.kind === 'representation' && preview.content.evidence?.length) {
        verifiedManifest = await sign.evidence.manifest(preview.providerId, preview.actor, preview.content.evidence.map(e => e.id), preview.content.version === 'company-representation-v2' ? LEGACY_COMPANY_EVIDENCE : COMPANY_EVIDENCE);
      }
      return db.runTransaction(async (tx) => {
        const d = (await tx.get(ref)).data();
        if (
          !d ||
          !["pending_review", "active"].includes(d.status) ||
          !d.proof?.complete
        )
          fail("Declaración no revisable.");
        const providerRef = db.doc(`providers/${d.providerId}`);
        const p = (await tx.get(providerRef)).data();
        const audit = db.collection("providerPortalAudit").doc();
        if (d.kind === 'representation') {
          if (d.status !== 'pending_review') fail('La representación ya fue revisada.');
          const membershipRef = db.doc(`providerPortalUsers/${d.actor.uid}/memberships/${d.providerId}`);
          const membership = (await tx.get(membershipRef)).data();
          checkCompanyReview(d, p, membership, input);
          if (input.decision === 'approved') {
            if (!verifiedManifest || hash(verifiedManifest) !== hash(d.content.evidence)) fail('Los respaldos no coinciden con la declaración firmada.');
            tx.update(membershipRef, { status: 'active', representation: 'authorized_representative', declarationId: ref.id, companyReviewVersion: d.content.version, confirmedAt: timestamp() });
            tx.set(db.doc(`providerPortalCompanyApprovals/${d.providerId}`), { providerId: d.providerId, uid: d.actor.uid, email: d.actor.email, declarationId: ref.id, company: d.content.provider,
              scope: text(input.approvedScope, 500), version: d.content.version, contentHash: d.contentHash, reviewedBy: actor, reviewedAt: timestamp() });
            tx.update(providerRef, { portalAccessEmail: d.actor.email, updatedAt: timestamp() });
          }
          tx.update(ref, { status: input.decision === 'approved' ? 'applied' : 'rejected', review: { actor, decision: input.decision, reason,
            checks: Object.fromEntries(['companyVerified','identityVerified','authorityVerified','scopeVerified'].map(key => [key, input.checks?.[key] === true])), approvedScope: text(input.approvedScope, 500), previousAccessEmail: p.portalAccessEmail || p.email || '', at: timestamp() } });
        } else fail("Tipo no revisable.");
        tx.create(audit, {
          declarationId: ref.id,
          providerId: d.providerId,
          actor,
          reason,
          decision: input.decision,
          roles: list(input.roles),
          at: timestamp(),
        });
        return { reviewed: true };
      });
    }
    if (input.action === "projectDocuments") {
      const projectId = id(input.projectId);
      const result = await sign.projectDocuments(projectId);
      if (signAccess.admin && result.documents.some(document => document.grouped)) {
        const visible = await Promise.all(result.documents.map(async document => !document.grouped || await readableSignDocument(document)));
        result.documents = result.documents.filter((_, index) => visible[index]);
      }
      if (!signAccess.admin) {
        const visible = await Promise.all(result.documents.map(async document => await readableSignDocument(document) ? {
          id: document.id, source: document.source, sourceDocumentId: document.sourceDocumentId || null,
          title: document.title, status: document.status, declarationStatus: document.declarationStatus || null,
          artifactsReady: document.artifactsReady === true, fileAvailable: document.fileAvailable !== false,
        } : null));
        return { connected: false, documents: visible.filter(Boolean) };
      }
      return {
        ...result,
        documents: result.documents.map((d) => ({
          ...d,
          fileAvailable: d.fileAvailable !== false && (global || !d.multiProject),
        })),
      };
    }
    if (input.action === "connectProject") {
      const projectId = id(input.projectId);
      const p = (await db.doc(`projects/${projectId}`).get()).data();
      if (!p) fail("Proyecto inexistente.");
      return sign.connectProject(projectId, p, actor);
    }
    if (input.action === "providerFiles") {
      const providerId = id(input.providerId),
        files = [];
      for (const c of ["budgetItems", "areaExpenses"]) {
        const rows = await db
          .collectionGroup(c)
          .where("providerId", "==", providerId)
          .limit(501)
          .get();
        if (rows.size > 500) fail("Paginar archivos.");
        for (const s of rows.docs) {
          if (
            !/^projects\/[^/]+\/(budgetItems|areaExpenses)\/[^/]+$/.test(
              s.ref.path,
            )
          )
            continue;
          const e = s.data(),
            workKey = s.ref.path.split("/").slice(1).join("/");
          for (const [kind, values] of Object.entries({
            invoice: expenseInvoices(e),
            other: list(e.otherReceipts),
            payment: list(e.paymentHistory).map((p) => p.receipt),
          }))
            values.forEach((f, index) => {
              if (f)
                files.push({
                  fileName: f.fileName || "Comprobante",
                  kind,
                  source: { workKey, kind, index },
                });
            });
        }
      }
      const records = await db
        .collection("providerFinancialRecords")
        .where("providerId", "==", providerId)
        .limit(501)
        .get();
      if (records.size > 500) fail("Paginar archivos.");
      for (const s of records.docs) {
        const r = s.data();
        if (r.file)
          files.push({
            fileName: r.file.fileName || r.number || "Comprobante",
            kind: r.kind,
            source: { recordId: s.id },
          });
      }
      return { files };
    }
    if (input.action === "approveFile" || input.action === "reviewFile") {
      // A human confirms this original contains only information publishable to this provider.
      const providerId = id(input.providerId);
      let file;
      if (input.recordId) {
        const r = (
          await db.doc(`providerFinancialRecords/${id(input.recordId)}`).get()
        ).data();
        if (r?.providerId !== providerId) fail("Comprobante ajeno.");
        file = r.file;
      } else {
        const [projectId, c, itemId] = text(input.workKey, 500).split("/");
        if (!["areaExpenses", "budgetItems"].includes(c))
          fail("Trabajo inválido.");
        const e = (
          await db.doc(`projects/${id(projectId)}/${c}/${id(itemId)}`).get()
        ).data();
        if (e?.providerId !== providerId) fail("Trabajo ajeno.");
        const index = Number(input.index);
        if (!Number.isInteger(index) || index < 0) fail("Documento inválido.");
        file =
          input.kind === "payment"
            ? list(e.paymentHistory)[index]?.receipt
            : input.kind === "other"
              ? list(e.otherReceipts)[index]
              : expenseInvoices(e)[index];
      }
      if (!file) fail("Sin original.");
      const original = await sign.readLocalFile(file);
      if (input.action === "reviewFile") {
        const { metadata: _metadata, path: _path, ...safe } = original;
        return safe;
      }
      if (input.sha256 !== original.sha256)
        fail("Primero descargá y revisá esta versión del original.");
      const fingerprint = hash(file);
      await db
        .doc(`providerPortalFileGrants/${hash({ providerId, fingerprint })}`)
        .set({
          providerId,
          fingerprint,
          sha256: original.sha256,
          actor,
          approvedAt: timestamp(),
          safeForProvider: true,
        });
      return { approved: true };
    }
    fail("Acción administrativa desconocida.");
  };
}
module.exports = { createProviderPortalAdminHandler };
