import assert from "node:assert/strict";
import { testProviderEinException } from './providerEinException.emulator.mjs';
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from "@firebase/rules-unit-testing";
import {
  doc,
  getDoc,
  getDocs,
  collection,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { ref, getBytes } from "firebase/storage";
const require = createRequire(
  new URL("../functions/package.json", import.meta.url),
);
const admin = require("firebase-admin");
const { createProviderPortalHandler } = require("../functions/providerPortal");
const {
  createProviderPortalAdminHandler,
} = require("../functions/providerPortalAdmin");
const { createSignBridge } = require("../functions/providerPortalSign");
const { accessCandidates, hash } = require("../functions/providerPortalModel");
if (
  !process.env.FIRESTORE_EMULATOR_HOST ||
  !process.env.FIREBASE_STORAGE_EMULATOR_HOST
)
  throw Error(
    "Local emulators are required; never run this test against production.",
  );
const projectId = "demo-goat-provider-portal";
const signRoot = resolve(
  process.env.GB_SIGN_TEST_ROOT || "../GB-Sign-provider-portal",
);
const env = await initializeTestEnvironment({
  projectId,
  firestore: { rules: readFileSync("firestore.rules", "utf8") },
  storage: { rules: readFileSync("storage.rules", "utf8") },
});
const signEnv = await initializeTestEnvironment({
  projectId: "gb-sign-e1776",
  firestore: {
    rules: readFileSync(resolve(signRoot, "firestore.rules"), "utf8"),
  },
  storage: { rules: readFileSync(resolve(signRoot, "storage.rules"), "utf8") },
});
const app = admin.initializeApp({
  projectId,
  storageBucket: `${projectId}.appspot.com`,
});
const db = app.firestore();
const sign = createSignBridge(db);
const { createPortalFileReader } = require("../functions/providerPortalFiles");
const {
  createProviderFinanceHandler,
} = require("../functions/providerFinance");
const testAccountEmails = new Map();
const deps = {
  db,
  sign,
  timestamp: () => admin.firestore.FieldValue.serverTimestamp(),
  readFile: createPortalFileReader({ db, readLocalFile: sign.readLocalFile }),
  clock: () => new Date("2026-10-26T19:00:00Z"),
  findAccountByUid: async uid => ({ uid, email: testAccountEmails.get(uid) || `${uid}@example.test`, emailVerified: true, providerData: [{ providerId: 'google.com' }] }),
};
const portal = createProviderPortalHandler(deps),
  manage = createProviderPortalAdminHandler(deps);
const request = (uid, email, data) => { if (!testAccountEmails.has(uid)) testAccountEmails.set(uid, email); return ({
  auth: {
    uid,
    token: {
      email,
      email_verified: true,
      name: "Persona prueba",
      auth_time: Date.now() / 1000,
      firebase: { sign_in_provider: "google.com" },
    },
  },
  data,
}); };
const own = (data) => portal(request("own", "own@example.test", data));
const other = (data) => portal(request("other", "other@example.test", data));
const adminCall = (data) =>
  manage(request("admin", "admin@example.test", data));
const authContext = (uid) =>
  env.authenticatedContext(uid, {
    email_verified: true,
    email: `${uid}@example.test`,
    email_verified: true,
  });
async function signActual(declaration, signerEmail = "own@example.test", signerUid = "own") {
  const entry = (await sign.list({ email: signerEmail, uid: signerUid })).find(
    (d) => d.documentId === declaration.id,
  );
  assert(entry);
  // Catch expected denials so Node drains Firestore's asynchronous rollback.
  // An unhandled rejection exits the child before releasing its read locks.
  const script = `import {signDocument} from ${JSON.stringify(pathToFileURL(resolve(signRoot, "functions/index.js")).href)};try { const result=await signDocument.run(${JSON.stringify(
    {
      auth: {
        uid: `sign-${signerUid}`,
        token: {
          email: signerEmail,
          email_verified: true,
          name: "Persona prueba",
          firebase: { sign_in_provider: "custom" },
          goatPortal: true,
          goatUid: signerUid,
          identityProvider: "google.com",
        },
      },
      data: {
        projectId: entry.projectId,
        docId: entry.documentId,
        requestId: entry.id,
        fieldId: entry.signatureFields[0].id,
        documentSha256: entry.sha256,
        signatureType: "typed",
        acceptedText:
          "Declaro que revisé este documento y acepto firmarlo electrónicamente con mi cuenta verificada, dejando constancia de mi identidad declarada, fecha y evidencia asociada al documento.",
        typedName: "Persona prueba",
        dni: entry.requiredDni || "12345678",
      },
      rawRequest: { headers: {}, ip: "127.0.0.1" },
    },
  )});console.log(JSON.stringify(result)); } catch(error) { console.error(error.code, error.message); process.exitCode=1; }`;
  execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: signRoot,
    env: {
      ...process.env,
      GCLOUD_PROJECT: "gb-sign-e1776",
      GOOGLE_CLOUD_PROJECT: "gb-sign-e1776",
      FIREBASE_CONFIG: JSON.stringify({
        projectId: "gb-sign-e1776",
        storageBucket: "gb-sign-e1776.firebasestorage.app",
      }),
    },
    stdio: "pipe",
  });
}
try {
  const generalCash = async () => (await import('./generalCashReceipts.flow.mjs')).testGeneralCash({
    db, deps, portal, request, signActual, env, assertFails, getDoc, setDoc, doc, createProviderPortalAdminHandler,
  });
  if (process.env.GOAT_PORTAL_TEST_SUITE === 'general-cash') {
    await db.doc('providerPortalConfig/current').set({ enabled: true });
    await generalCash();
  } else if (process.env.GOAT_PORTAL_TEST_SUITE === 'cash-receipts') {
    await db.doc('providerPortalConfig/current').set({ enabled: true });
    await db.doc('users/admin').set({ role: 'admin', email: 'admin@example.test' });
    const { testProviderCashReceipts } = await import('./providerCashReceipts.flow.mjs');
    await testProviderCashReceipts({ db, admin, deps, manage, portal, request, sign, signActual, env, assertFails, getDoc, setDoc, doc, createProviderPortalAdminHandler, createProviderPortalHandler });
  } else {
  await db.doc("providerPortalConfig/current").set({ enabled: true });
  await db
    .doc("users/admin")
    .set({ uid: "admin", role: "admin", email: "admin@example.test" });
  await db.doc("users/producer").set({
    uid: "producer",
    role: "jefe_produccion",
    email: "producer@example.test",
  });
  for (const [id, email] of [
    ["supplier", "own@example.test"],
    ["foreign", "other@example.test"],
  ])
    await db.doc(`providers/${id}`).set({
      name: id,
      type: "persona",
      dni: "12345678",
      cuit: "20111111112",
      email,
      address: "old",
      bankAccount_alias: "original.alias",
      internalNote: "never export",
    });
  await db.doc("clients/client").set({ secret: "private" });
  await db.doc("projects/project").set({
    name: "Project test",
    activeAreas: ["Campo"],
    collaboratorEmails: ["producer@example.test"],
  });
  await db.doc("projects/project/collaborators/producer@example.test").set({
    role: "jefe_produccion",
    allowedCategories: ["Campo"],
    allowedTabs: ["areas"],
  });
  await db.doc("projects/project/areaExpenses/work").set({
    providerId: "supplier",
    description: "Servicio propio",
    area: "Campo",
    total: 100,
    paymentHistory: [
      {
        id: "p1",
        amount: 50,
        receipt: { path: "receipt.pdf", fileName: "receipt.pdf" },
      },
    ],
  });
  await db.doc("projects/project/areaExpenses/foreign").set({
    providerId: "foreign",
    description: "Servicio ajeno",
    area: "Campo",
    total: 9000,
    paymentHistory: [],
  });
  await db
    .doc("projects/project/budgetItems/mirror")
    .set({ providerId: "supplier", area: "Campo", total: 100 });
  const plan = await adminCall({ action: "prepareAccess" });
  assert.equal(plan.unique, 2);
  assert.equal((await db.collection("providerPortalCandidates").get()).size, 0);
  await adminCall({ action: "prepareAccess", apply: true });
  const boot = await own({ action: "bootstrap" });
  const listBeforeFastBoot = sign.list;
  sign.list = async () => { throw Error('Account bootstrap must not consult Sign documents'); };
  const fastBoot = await own({ action: 'bootstrap', includeDocuments: false });
  sign.list = listBeforeFastBoot;
  assert.equal(fastBoot.signing, undefined, 'consultar la cuenta no espera el inventario de documentos');
  assert.equal(boot.memberships.length, 1);
  assert.equal(boot.memberships[0].providerId, "supplier");
  assert.equal(boot.memberships[0].status, "active");
  assert.equal((await own({ action: 'overview', providerId: 'supplier' })).works.length, 1);
  assert.equal((await db.collection('providerPortalDeclarations').get()).size, 0);
  await assert.rejects(own({ action: 'prepareRepresentation', providerId: 'supplier', attemptId: 'personal-no-signature', capacity: 'own' }), /no requiere firma/);
  const legacyPersonal = { id: 'legacy-personal-confirmation', kind: 'representation', providerId: 'supplier', actor: { uid: 'own', email: 'own@example.test', name: 'Persona' },
    content: { provider: { name: 'Persona', cuit: '20111111112' }, profile: { name: 'Persona' }, capacity: 'own', terms: 'Declaración anterior de prueba' }, contentHash: hash({ legacy: true }) };
  await db.doc(`providerPortalDeclarations/${legacyPersonal.id}`).set({ ...legacyPersonal, status: 'pending_signature' });
  await sign.prepare(legacyPersonal);
  assert(!(await own({ action: 'myDocuments' })).documents.some(d => d.documentId === legacyPersonal.id), 'obsolete personal representation is not presented for signature');
  assert.equal((await db.doc(`providerPortalDeclarations/${legacyPersonal.id}`).get()).data().status, 'pending_signature', 'preserve the historical original instead of cancelling or deleting it');

  await db.doc('providers/company-representation').set({ type: 'empresa', businessName: 'Empresa de prueba', cuit: '30111111112', personalGoogleAccount: { uid: 'own', email: 'own@example.test' } });
  await db.doc('providerPortalUsers/own/memberships/company-representation').set({ providerId: 'company-representation', email: 'own@example.test', status: 'needs_confirmation' });
  assert.equal((await own({ action: 'bootstrap' })).memberships.find(m => m.providerId === 'company-representation').status, 'needs_confirmation');
  await assert.rejects(own({ action: 'overview', providerId: 'company-representation' }), /No representás/);
  const evidencePdf = await sign.file({ email: 'own@example.test' }, legacyPersonal.id, 'original');
  const largeDni = await PDFDocument.create();
  largeDni.addPage().drawText('DNI ficticio para validar la carga');
  await largeDni.attach(randomBytes(3 * 1024 * 1024), 'datos-ficticios.bin');
  const largeDniBytes = Buffer.from(await largeDni.save());
  assert(largeDniBytes.length > 2 * 1024 * 1024);
  const evidence = await Promise.all(['representation_support', 'identity_document'].map(kind => own({
    action: 'uploadEvidence', providerId: 'company-representation', kind, attemptId: `company-${kind}`,
    file: { base64: kind === 'identity_document' ? largeDniBytes.toString('base64') : evidencePdf.base64, contentType: 'application/pdf', fileName: `${kind}-test.pdf` },
  })));
  const savedDni = await own({ action: 'evidenceFile', providerId: 'company-representation', evidenceId: evidence[1].id });
  assert.deepEqual(Buffer.from(savedDni.base64, 'base64'), largeDniBytes);
  const companyInput = { representative: { name: 'Persona prueba', dni: '12345678', role: 'Representante con poder' },
    accountConfirmed: true, identityConfirmed: true, authorityConfirmed: true, responsibilityConfirmed: true, evidenceIds: evidence.filter(file => file.kind === 'identity_document').map(file => file.id) };
  assert.equal((await own({ action: 'companyState', providerId: 'company-representation' })).evidence.length, 2);
  for (const uid of ['own', 'admin']) {
    await assertFails(getDoc(doc(authContext(uid).firestore(), `providerPortalEvidence/${evidence[0].id}`)));
    await assertFails(getBytes(ref(authContext(uid).storage(), `providerPortalUploads/privateEvidence/company-representation/own/${evidence[0].id}/original`)));
  }
  await db.doc('providerPortalUsers/other/memberships/company-representation').set({ email: 'other@example.test', status: 'needs_confirmation' });
  await assert.rejects(other({ action: 'evidenceFile', providerId: 'company-representation', evidenceId: evidence[0].id }), /acceso/);
  await assert.rejects(own({ action: 'uploadEvidence', providerId: 'supplier', kind: 'dni_front', attemptId: 'not-company', file: { base64: evidencePdf.base64, contentType: 'application/pdf', fileName: 'test.pdf' } }), /no permitido/);
  await assert.rejects(own({ action: 'prepareRepresentation', providerId: 'company-representation', attemptId: 'no-docs', capacity: 'authorized_representative', ...companyInput, evidenceIds: [] }), /DNI/);
  await assert.rejects(own({ action: 'prepareRepresentation', providerId: 'company-representation', attemptId: 'no-responsibility', capacity: 'authorized_representative', ...companyInput, responsibilityConfirmed: false }), /responsabilidad/);
  await assert.rejects(other({ action: 'prepareRepresentation', providerId: 'company-representation', attemptId: 'foreign-account', capacity: 'authorized_representative', ...companyInput }), /cuenta Google registrada/);
  const representation = await own({
    action: "prepareRepresentation",
    providerId: "company-representation",
    attemptId: "represent-1",
    capacity: "authorized_representative",
    ...companyInput,
  });
  await assert.rejects(
    own({
      action: "completeDeclaration",
      providerId: "company-representation",
      declarationId: representation.id,
    }),
    /Falta completar/,
  );
  // Recover a timeout after Sign saved the original but before GOAT saved its link.
  await db
    .doc(`providerPortalDeclarations/${representation.id}`)
    .update({
      status: "preparing",
      signing: admin.firestore.FieldValue.delete(),
    });
  const recovered = await own({
    action: "prepareRepresentation",
    providerId: "company-representation",
    attemptId: "represent-1",
    capacity: "authorized_representative",
    ...companyInput,
  });
  assert.equal(recovered.id, representation.id);
  assert.equal(recovered.status, "pending_signature");
  const requestDoc=(await sign.list({email:'own@example.test'})).find(d=>d.documentId===representation.id);
  assert.equal(requestDoc.declarationVersion, 'company-representation-v4'); assert.equal(requestDoc.declarationStatus, 'pending_signature');
  const assignedFile=await own({action:'signingFile',documentId:representation.id,projectId:requestDoc.projectId,requestId:requestDoc.id,artifact:'original'});assert(assignedFile.sha256);
  await assert.rejects(own({action:'signingFile',documentId:representation.id,projectId:'other_project',requestId:requestDoc.id,artifact:'original'}));
  await signActual(representation);
  await assert.rejects(other({ action: 'completeDeclaration', providerId: 'company-representation', declarationId: representation.id }), /otra cuenta/);
  await db.doc('providerPortalUsers/own/memberships/company-representation').update({ status: 'revoked' });
  await assert.rejects(own({ action: 'completeDeclaration', providerId: 'company-representation', declarationId: representation.id }), /No representás/);
  await db.doc('providerPortalUsers/own/memberships/company-representation').update({ status: 'needs_confirmation' });
  await db.doc('providers/company-representation').update({ cuit: '30999999999' });
  await assert.rejects(own({ action: 'completeDeclaration', providerId: 'company-representation', declarationId: representation.id }), /empresa cambiaron/);
  await db.doc('providers/company-representation').update({ cuit: '30111111112' });
  assert.equal(
    (
      await own({
        action: "completeDeclaration",
        providerId: "company-representation",
        declarationId: representation.id,
      })
    ).status,
    "applied",
  );
  assert.equal((await own({ action: 'overview', providerId: 'company-representation' })).provider.type, 'empresa');
  await assert.rejects(adminCall({ action: 'review', declarationId: representation.id, decision: 'approved', reason: 'No review needed' }), /sin revisión administrativa/);
  assert.equal((await adminCall({ action: 'evidenceFile', providerId: 'company-representation', evidenceId: evidence[0].id })).sha256, evidencePdf.sha256);
  assert.equal((await db.doc('providerPortalUsers/own/memberships/company-representation').get()).data().status, 'active');
  const authority = (await db.doc('providerPortalCompanyApprovals/company-representation').get()).data();
  assert.equal(authority.email, 'own@example.test'); assert.equal(authority.method, 'signed_declaration'); assert.equal(authority.reviewedBy, undefined);
  const auditCount = (await db.collection('providerPortalAudit').where('declarationId', '==', representation.id).get()).size;
  await own({ action: 'completeDeclaration', providerId: 'company-representation', declarationId: representation.id });
  assert.equal((await db.collection('providerPortalAudit').where('declarationId', '==', representation.id).get()).size, auditCount, 'retry does not duplicate activation/audit');
  assert.equal((await db.doc(`providerPortalDeclarations/${representation.id}`).get()).data().content.evidence.length, 1, 'no power was required or attached');
  assert.equal((await own({ action: 'myDocuments' })).documents.find(document => document.documentId === representation.id).declarationStatus, 'applied');
  await testProviderEinException({ db, own, other, signActual, evidencePdf, env, assertFails, doc, getDoc, setDoc });
  const view = await own({ action: "overview", providerId: "supplier" });
  assert.equal(view.works.length, 1);
  assert.equal(view.works[0].total, 100);
  assert(!JSON.stringify(view).includes("Servicio ajeno"));
  assert(!JSON.stringify(view).includes("internalNote"));
  assert(!JSON.stringify(view).includes("receipt.pdf"));
  await other({ action: "bootstrap" });
  await assert.rejects(other({ action: "overview", providerId: "supplier" }));
  await assert.rejects(
    own({
      action: "download",
      providerId: "foreign",
      workKey: "project/areaExpenses/foreign",
      kind: "invoice",
      index: 0,
    }),
  );
  // A signed upload is a document only. It neither creates a cost nor records another payment.
  const original = await sign.file(
    { email: "own@example.test" },
    representation.id,
    "original",
  );
  const upload = {
    action: "uploadInvoice",
    providerId: "supplier",
    workKey: "project/areaExpenses/work",
    attemptId: "upload1",
    file: {
      base64: original.base64,
      contentType: "application/pdf",
      fileName: "factura.pdf",
    },
  };
  await own(upload);
  await own({ ...upload, attemptId: "retry-different-id" });
  const invoiceExpense = (
    await db.doc("projects/project/areaExpenses/work").get()
  ).data();
  assert.equal(invoiceExpense.invoices.length, 1);
  assert.equal(invoiceExpense.total, 100);
  assert.equal(invoiceExpense.paymentHistory.length, 1);
  assert.equal(
    (
      await own({
        action: "download",
        providerId: "supplier",
        workKey: upload.workKey,
        kind: "invoice",
        index: 0,
      })
    ).sha256,
    original.sha256,
  );
  assert.equal(
    (
      await portal(
        request("producer", "producer@example.test", {
          action: "internalInvoice",
          uploadId: invoiceExpense.invoices[0].portalUploadId,
        }),
      )
    ).sha256,
    original.sha256,
  );
  await assert.rejects(
    other({
      action: "internalInvoice",
      uploadId: invoiceExpense.invoices[0].portalUploadId,
    }),
  );
  await assertFails(
    getBytes(
      ref(authContext("own").storage(), invoiceExpense.invoices[0].path),
    ),
  );
  const before = await db.doc("providers/supplier").get();
  const change = await own({
    action: "prepareProfile",
    ownAccountConfirmed: true,
    providerId: "supplier",
    attemptId: "profile-1",
    changes: {
      address: "new",
      cuit: "20222222223",
      bankAccount_alias: "new.alias",
    },
  });
  assert.equal(change.signingDocument.documentId, change.id);
  assert.equal(change.originalFile.sha256, change.signingDocument.sha256);
  assert.equal(change.content.accountOwnership.confirmed, true);
  assert.equal(change.content.changes.bankAccount_holder.after, 'supplier');
  assert.equal(Buffer.from(change.originalFile.base64, 'base64').subarray(0, 5).toString(), '%PDF-');
  assert.equal((await db.doc(`providerPortalDeclarations/${change.id}`).get()).data().signing.originalFile, undefined, 'la vista previa no se duplica en los registros');
  await signActual(change);
  assert.equal(
    (
      await own({
        action: "completeDeclaration",
        providerId: "supplier",
        declarationId: change.id,
      })
    ).status,
    "applied",
  );
  const intermediate = (await db.doc("providers/supplier").get()).data();
  assert.equal(intermediate.address, "new");
  assert.equal(intermediate.cuit, '20222222223');
  assert.equal(intermediate.bankAccount_alias, "new.alias");
  await assert.rejects(
    manage(
      request("own", "own@example.test", {
        action: "review",
        declarationId: change.id,
        decision: "approved",
        reason: "forged",
      }),
    ),
  );
  await assert.rejects(adminCall({
    action: "review",
    declarationId: change.id,
    decision: "approved",
    reason: "Identidad y cuenta cotejadas",
  }), /sin revisión administrativa/);
  const after = (await db.doc("providers/supplier").get()).data();
  assert.equal(after.cuit, "20222222223");
  assert.equal(after.bankAccount_alias, "new.alias");
  assert.equal(
    (await db.doc("providerIdentifiers/cuit_20222222223").get()).data()
      .providerId,
    "supplier",
  );
  // A previously signed profile whose common fields were already applied can
  // finish without an administrator and without requesting another signature.
  await db.doc('providers/supplier').update({ cuit: before.data().cuit, bankAccount_alias: 'original.alias', bankAccount_holder: '' });
  await db.doc(`providerPortalDeclarations/${change.id}`).update({ status: 'pending_review', commonApplied: ['address'] });
  assert.equal((await own({ action: 'completeDeclaration', providerId: 'supplier', declarationId: change.id })).status, 'applied');
  assert.equal((await db.doc('providers/supplier').get()).data().bankAccount_alias, 'new.alias');
  const duplicateProfile = await own({ action: 'prepareProfile', providerId: 'supplier', attemptId: 'duplicate-signed-profile', changes: { cuit: '20999999999' } });
  await signActual(duplicateProfile);
  await db.doc('providerIdentifiers/cuit_20999999999').set({ providerId: 'foreign', value: '20999999999' });
  const priorDuplicate = (await db.doc('providers/supplier').get()).data();
  await assert.rejects(own({ action: 'completeDeclaration', providerId: 'supplier', declarationId: duplicateProfile.id }), /otro proveedor/);
  assert.deepEqual((await db.doc('providers/supplier').get()).data(), priorDuplicate, 'duplicate identifiers never partially apply signed data');
  assert(!(await adminCall({ action: 'reviews' })).reviews.some(row => row.kind === 'profile'), 'profile changes do not enter administrative review');
  // The single personal email is not editable through ordinary profile changes.
  await assert.rejects(own({
    action: "prepareProfile",
    providerId: "supplier",
    attemptId: "contact-1",
    changes: { email: "different-contact@example.test" },
  }), /Dato no editable/);
  // A reviewed correction of a legacy record cannot transfer its frozen access.
  await db.doc("providers/supplier").update({ email: "different-contact@example.test" });
  await adminCall({ action: "prepareAccess", apply: true });
  const hijack = await portal(
    request("different-contact", "different-contact@example.test", {
      action: "bootstrap",
    }),
  );
  assert.equal(hijack.memberships.length, 0);
  assert.equal(
    (await own({ action: "bootstrap" })).memberships[0].status,
    "active",
  );

  assert.equal(
    (
      await own({
        action: "completeDeclaration",
        providerId: "supplier",
        declarationId: change.id,
      })
    ).status,
    "applied",
  );
  await assert.rejects(
    adminCall({
      action: "review",
      declarationId: change.id,
      decision: "approved",
      reason: "repeat",
    }),
  );
  await db.doc('projects/project/areaExpenses/third-party-work').set({ providerId: 'supplier', description: 'Trabajo cobrado por tercero', area: 'Campo', total: 100, paymentHistory: [] });
  await db.doc('projects/project/areaExpenses/third-party-other').set({ providerId: 'supplier', description: 'Otro trabajo del mismo permiso', area: 'Campo', total: 20, paymentHistory: [] });
  const declarationsBeforeSaving = (await db.collection('providerPortalDeclarations').get()).size;
  const savedParty = { name: 'Familiar', cuit: '20333333334', cbu: '1230001901234567891235', alias: 'family.alias' };
  await assert.rejects(own({ action: 'saveThirdPartyDetails', providerId: 'supplier', ...savedParty, cbu: '' }), /Ingresá el CBU o CVU/);
  await assert.rejects(own({ action: 'saveThirdPartyDetails', providerId: 'supplier', ...savedParty, cbu: '1230001901234567891236' }), /no es válido/);
  await own({ action: 'saveThirdPartyDetails', providerId: 'supplier', ...savedParty });
  assert.equal((await own({ action: 'overview', providerId: 'supplier' })).thirdPartyDefaults.alias, 'family.alias');
  assert.equal((await db.collection('providerPortalDeclarations').get()).size, declarationsBeforeSaving, 'guardar datos no crea una autorización');
  assert.equal((await db.doc('providers/supplier').get()).data().bankAccount_alias, 'new.alias', 'el banco propio se conserva');
  await assert.rejects(other({ action: 'saveThirdPartyDetails', providerId: 'supplier', ...savedParty }));
  const privatePreference = `providerPortalPreferences/${hash({ providerId: 'supplier', uid: 'own' })}`;
  for (const uid of ['own', 'admin']) await assertFails(getDoc(doc(authContext(uid).firestore(), privatePreference)));
  const thirdRequest = {
    action: "prepareThirdParty",
    providerId: "supplier",
    attemptId: "party-1",
    name: "Familiar",
    cuit: "20333333334",
    holder: "Familiar",
    cbu: savedParty.cbu,
    alias: "family.alias",
    roles: ["payment", "invoice"],
    workKeys: ["project/areaExpenses/third-party-work", "project/areaExpenses/third-party-other"],
    expiresOn: "2026-12-31",
    responsibilityConfirmed: true,
  };
  await assert.rejects(own({ ...thirdRequest, cbu: '' }), /Ingresá el CBU o CVU/);
  assert.equal((await db.collection('providerPortalDeclarations').get()).size, declarationsBeforeSaving);
  const third = await own(thirdRequest);
  // The browser opens this session before sending the signature to GB Sign.
  const previousKey = process.env.GB_SIGN_WEB_API_KEY;
  const fakeKey = 'emulator-only-signing-key';
  try {
    delete process.env.GB_SIGN_WEB_API_KEY;
    await assert.rejects(own({ action: 'signingSession' }), /Falta configurar la integración con GB Sign/);
    process.env.GB_SIGN_WEB_API_KEY = fakeKey;
    const session = await own({ action: 'signingSession' });
    assert.deepEqual(session.config, { projectId: 'gb-sign-e1776', authDomain: 'gb-sign-e1776.firebaseapp.com', apiKey: fakeKey });
  } finally {
    if (previousKey === undefined) delete process.env.GB_SIGN_WEB_API_KEY;
    else process.env.GB_SIGN_WEB_API_KEY = previousKey;
  }
  await signActual(third);
  assert.equal(third.content.expiresOn, undefined);
  assert.equal(third.content.validity, 'until_revoked');
  await own({
    action: "completeDeclaration",
    providerId: "supplier",
    declarationId: third.id,
  });
  const activeThird = (await db.doc(`providerPortalDeclarations/${third.id}`).get()).data();
  assert.equal(activeThird.status, 'active');
  assert.deepEqual(activeThird.effectiveRoles, ['invoice', 'payment']);
  assert.equal(activeThird.activation.method, 'signed_declaration');
  assert.equal(activeThird.decisions, undefined, 'no administrative approval is invented');
  assert.equal((await db.doc('projects/project/areaExpenses/third-party-work').get()).data().thirdPartyPayoutRequired, true);
  assert.equal((await db.doc('projects/project/areaExpenses/work').get()).data().paymentHistory.length, 1, 'a signature never creates a payment');
  await assert.rejects(adminCall({ action: 'review', declarationId: third.id, decision: 'approved', roles: ['invoice'], reason: 'obsolete approval' }), /sin revisión administrativa/);
  const { testSignedThirdParty } = await import('./signedThirdParty.flow.mjs');
  const finance = createProviderFinanceHandler({
    db,
    clock: () => new Date("2026-10-26T19:00Z"),
    timestamp: () => admin.firestore.FieldValue.serverTimestamp(),
    verifyFile: async (_provider, _id, file, options) => options.hash ? { ...file, sha256: "b".repeat(64) } : file,
    readFile: async () => "",
  });
  const actualPayment = {
    action: "create",
    id: "authorised-payment",
    providerId: "supplier",
    kind: "payment",
    date: "2026-10-26",
    net: 10,
    total: 10,
    currency: "ARS",
    method: "transfer",
    payeeName: "Familiar",
    account: savedParty.cbu,
    payeeCuit: "20333333334",
    reference: "test-authorized",
    file: { path: "test-transfer", fileName: "transfer.pdf" },
    thirdPartyAuthorizationId: third.id,
    allocations: [
      {
        projectId: "project",
        collectionName: "areaExpenses",
        itemId: "third-party-work",
        invoiceId: "authorised-invoice",
        amount: 10,
      },
    ],
  };
  assert.equal((await db.doc('projects/project/areaExpenses/third-party-work').get()).data().thirdPartyPayoutRequired, true);
  await finance(request('admin', 'admin@example.test', { action: 'create', id: 'authorised-invoice', providerId: 'supplier', kind: 'invoice',
    date: '2026-10-26', issuerName: 'Familiar', issuerCuit: '20333333334', recipientCuit: '30000000002', number: 'C 00001-00000001', net: 100, total: 100,
    thirdPartyAuthorizationId: third.id, file: { path: 'test-original', fileName: 'original.pdf' }, allocations: [{ projectId: 'project', collectionName: 'areaExpenses', itemId: 'third-party-work', amount: 100 }] }));
  await assert.rejects(own({ ...upload, workKey: 'project/areaExpenses/third-party-work', attemptId: 'existing-third-invoice' }), e => e.code === 'already-exists');
  await testSignedThirdParty({ db, deps, own, adminCall, signActual, third, admin });
  await db.doc('providerPortalDeclarations/legacy-third-party-test').delete();
  const replacementInput = { ...thirdRequest, attemptId: 'replace-one-work', workKeys: ['project/areaExpenses/third-party-work'] };
  const challenge = await own(replacementInput);
  assert.equal(challenge.replacement.workCount, 1);
  assert.equal((await adminCall({ action: 'authorizations', providerId: 'supplier' })).authorizations.find(d => d.id === third.id).effectiveWorkKeys.length, 2);
  const replacement = await own({ ...replacementInput, replacementConfirmation: challenge.replacement.confirmation });
  assert.equal((await adminCall({ action: 'authorizations', providerId: 'supplier' })).authorizations.find(d => d.id === third.id).effectiveWorkKeys.length, 2);
  await signActual(replacement);
  const latest = replacement.id;
  const appliedReplacement = await own({ action: 'completeDeclaration', providerId: 'supplier', declarationId: latest });
  assert.deepEqual(appliedReplacement.effectiveWorkKeys, ['project/areaExpenses/third-party-work']);
  await assert.rejects(finance(request('admin', 'admin@example.test', actualPayment)), /ya no está vigente para todos/);
  actualPayment.thirdPartyAuthorizationId = latest;
  for (const fields of [{ account: 'new.alias' }, { payeeCuit: '20111111112' }, { thirdPartyAuthorizationId: '' }]) {
    await assert.rejects(finance(request('admin', 'admin@example.test', { ...actualPayment, id: 'blocked-payment', ...fields })));
    assert.equal((await db.doc('providerFinancialRecords/blocked-payment').get()).exists, false);
  }
  await assert.rejects(finance(request("admin", "admin@example.test", { ...actualPayment, file: null })),
    /comprobante de la transferencia/);
  await finance(request("admin", "admin@example.test", actualPayment));
  assert.equal(
    (await db.doc("providerFinancialRecords/authorised-payment").get()).data()
      .thirdPartyAuthorization.declarationId,
    latest,
  );
  assert.equal((await db.doc('providerFinancialRecords/authorised-invoice').get()).data().thirdPartyAuthorizationId, third.id);
  await assert.rejects(own({ ...replacementInput, attemptId: 'after-partial-payment' }), /ya tiene un pago registrado/);
  const afterPayment = await own({ action: 'overview', providerId: 'supplier' });
  assert.equal(afterPayment.works.find(w => w.key === replacementInput.workKeys[0]).thirdPartyAuthorizationLocked, true);
  await own({
    action: "revokeThirdParty",
    providerId: "supplier",
    declarationId: latest,
  });
  assert.equal(
    (await db.doc(`providerPortalDeclarations/${latest}`).get()).data()
      .status,
    "revoked",
  );
  await assert.rejects(
    finance(
      request("admin", "admin@example.test", {
        ...actualPayment,
        id: "revoked-authority",
        reference: "test-revoked",
      }),
    ),
    /no está vigente/,
  );
  await assert.rejects(finance(request('admin', 'admin@example.test', {
    ...actualPayment, id: 'blocked-historical-authorization', reference: 'test-no-fallback', thirdPartyAuthorizationId: third.id,
  })), /ya no está vigente para todos/);
  assert.deepEqual((await adminCall({ action: 'authorizations', providerId: 'supplier' })).authorizations.find(d => d.id === third.id).effectiveWorkKeys,
    ['project/areaExpenses/third-party-other']);
  const tamper = await own({
    action: "prepareProfile",
    providerId: "supplier",
    attemptId: "tamper-1",
    changes: { address: "do not apply" },
  });
  const signApp = admin.app("provider-portal-sign");
  const signDb = signApp.firestore();
  // Names are already recorded on the assigned signature requests. Only that
  // display field may be exposed, after rechecking the document's signers.
  for (const [key, name, requestEmail, signerEmail] of [
    ['group-one', 'Proyecto de prueba Uno', 'own@example.test', 'own@example.test'],
    ['group-two', 'Proyecto de prueba Dos', 'own@example.test', 'own@example.test'],
    ['group-withdrawn', 'NO EXPONER PROYECTO RETIRADO', 'own@example.test', 'other@example.test'],
    ['group-other', 'NO EXPONER PROYECTO AJENO', 'other@example.test', 'other@example.test'],
  ]) {
    await signDb.doc(`projects/${key}/documents/contract`).set({ title: 'Contrato de prueba', signerEmails: [signerEmail], status: 'pending' });
    await signDb.doc(`signatureRequests/${key}`).set({ projectId: key, docId: 'contract', projectName: name, signerEmail: requestEmail, privateNote: 'PRIVATE REQUEST DATA' });
  }
  const groupedDocuments = (await own({ action: 'myDocuments' })).documents;
  assert.equal(groupedDocuments.find(d => d.id === 'group-one').projectName, 'Proyecto de prueba Uno');
  assert.equal(groupedDocuments.find(d => d.id === 'group-two').projectName, 'Proyecto de prueba Dos');
  assert(!groupedDocuments.some(d => ['group-withdrawn', 'group-other'].includes(d.id)));
  assert(!JSON.stringify(groupedDocuments).includes('PRIVATE REQUEST DATA'));
  assert(!JSON.stringify(groupedDocuments).includes('NO EXPONER PROYECTO'));
  const signDoc = (
    await signDb
      .doc(`projects/${tamper.signing.projectId}/documents/${tamper.id}`)
      .get()
  ).data();
  await signApp
    .storage()
    .bucket()
    .file(signDoc.storagePath)
    .save(Buffer.from("tampered"), {
      resumable: false,
      contentType: "application/pdf",
    });
  await assert.rejects(signActual(tamper), (e) =>
    String(e.stderr).includes("El original cambió"),
  );
  assert.equal(
    (
      await signDb
        .doc(`projects/${tamper.signing.projectId}/documents/${tamper.id}`)
        .collection("signatures")
        .get()
    ).size,
    0,
  );
  const unverified = env
    .authenticatedContext("fake-producer", {
      email: "producer@example.test",
      email_verified: false,
    })
    .firestore();
  await assertFails(
    getDoc(doc(unverified, "projects/project/areaExpenses/work")),
  );
  const external = authContext("own").firestore(),
    producer = authContext("producer").firestore();
  for (const path of [
    "providers/supplier",
    "providers/foreign",
    "clients/client",
    "projects/project",
    "projects/project/areaExpenses/work",
    "users/admin",
  ])
    await assertFails(getDoc(doc(external, path)));
  await assertSucceeds(getDoc(doc(external, "users/own")));
  await assertFails(getDocs(collection(external, "providers")));
  await assertFails(getDocs(collection(external, "users")));
  await assertFails(
    setDoc(doc(external, "users/own"), {
      role: "colaborador",
      uid: "own",
      email: "own@example.test",
    }),
  );
  await assertFails(
    setDoc(doc(external, "providerPortalUsers/own/memberships/foreign"), {
      status: "active",
    }),
  );
  await assertFails(
    updateDoc(doc(external, `providerPortalDeclarations/${third.id}`), {
      status: "active",
    }),
  );
  await assertFails(
    getDoc(doc(producer, "projects/project/areaExpenses/work")),
  );
  await assertFails(getDoc(doc(producer, "providers/supplier")));
  const signContext = signEnv.authenticatedContext("sign-own", {
    email_verified: true,
    email: "own@example.test",
    email_verified: true,
  });
  await assertFails(
    updateDoc(
      doc(
        signContext.firestore(),
        `projects/${representation.signing.projectId}/documents/${representation.id}`,
      ),
      { sha256: "forged" },
    ),
  );
  const [pdf] = await app
    .storage()
    .bucket("gb-sign-e1776.firebasestorage.app")
    .file(
      `projects/${representation.signing.projectId}/documents/${representation.id}/original.pdf`,
    )
    .download();
  assert(pdf.length > 100);
  // Compatibility intake: own bank account is mandatory; third-party data stay separate.
  const intakeParty = { name: "Familiar del nuevo prestador", relationship: "Hermana", activity: "Servicios de fotografía", cuit: "20333333334", holder: "Familiar", cbu: "0000003101234567891235", alias: "" };
  const intakeForm = { type: "persona", name: "Persona", lastName: "Nueva", dni: "23456789", cuit: "", phone: "1111111111", address: "Domicilio", category: "Otra", categoryOther: "Sonido", email: "own@example.test", bankAccount_cbu: "", bankAccount_alias: "own.new.alias" };
  const register = (changes = {}) => own({ action: "registerThirdPartyIntake", inviteToken: "new-person", attemptId: "new-person-1", form: intakeForm, party: intakeParty, personalAccountAccepted: true, ...changes });
  await db.doc("providerInvites/new-person").set({ status: "pending", used: false, projectId: "project", collectionName: "areaExpenses", expenseId: "new-person-work", expiresAt: admin.firestore.Timestamp.fromDate(new Date("2026-12-31")) });
  await db.doc("projects/project/areaExpenses/new-person-work").set({ providerId: "", providerName: "", description: "Sonido del prestador", area: "Campo", total: 200, paymentHistory: [], providerInviteLink: { status: "pending" } });
  const beforeIntake = (await db.collection("providers").get()).size;
  await assert.rejects(register({ form: { ...intakeForm, type: "empresa" } }), /sólo para personas/);
  await assert.rejects(register({ form: { ...intakeForm, bankAccount_alias: '' } }), /CBU o alias propio/);
  await assert.rejects(register({ party: { ...intakeParty, cbu: '', alias: 'alias.historico' } }), /Ingresá el CBU o CVU/);
  await assert.rejects(register({ party: { ...intakeParty, relationship: "" } }), /relación/);
  await assert.rejects(register({ party: { ...intakeParty, activity: "" } }), /actividad/);
  await assert.rejects(register({ personalAccountAccepted: false }), /cuenta Google/);
  await assert.rejects(register({ form: { ...intakeForm, email: "other@example.test" } }), /cuenta cambió/);
  await assert.rejects(portal({ ...request("own", "own@example.test", { action: "registerThirdPartyIntake" }), auth: { ...request("own", "own@example.test", {}).auth, token: { email: "own@example.test", email_verified: true, firebase: { sign_in_provider: "password" } } } }), /Google/);
  assert.equal((await db.collection("providers").get()).size, beforeIntake);
  for (const [token, inviteChanges, targetChanges] of [
    ["intake-expired", { expiresAt: admin.firestore.Timestamp.fromDate(new Date(0)) }, null],
    ["intake-cancelled", { status: "cancelled" }, null],
    ["intake-used", { status: "used", used: true }, null],
    ["intake-paid-work", {}, { paymentLocked: true }],
    ["intake-assigned-work", {}, { providerId: "foreign" }],
  ]) {
    const invite = { status: "pending", used: false, expiresAt: admin.firestore.Timestamp.fromDate(new Date("2026-12-31")), ...inviteChanges };
    if (targetChanges) {
      Object.assign(invite, { projectId: "project", collectionName: "areaExpenses", expenseId: token });
      await db.doc(`projects/project/areaExpenses/${token}`).set({ providerId: "", paymentHistory: [], ...targetChanges });
    }
    await db.doc(`providerInvites/${token}`).set(invite);
    await assert.rejects(register({ inviteToken: token, attemptId: token }));
  }
  const added = await register();
  assert.equal((await register()).providerId, added.providerId);
  await assert.rejects(register({ party: { ...intakeParty, activity: "Otros servicios" } }), /otros datos/);
  const newProvider = (await db.doc(`providers/${added.providerId}`).get()).data();
  assert.equal(newProvider.cuit, ""); assert.equal(newProvider.bankAccount_alias, "own.new.alias");
  const intakeDraft = (await db.doc(`providerPortalIntakeRequests/${added.providerId}`).get()).data();
  assert.equal(newProvider.thirdPartyIntake, undefined, "third-party personal/bank data are not added to the broad supplier catalog");
  assert.equal(intakeDraft.party.relationship, "Hermana");
  assert.equal(intakeDraft.party.activity, "Servicios de fotografía");
  assert.deepEqual(intakeDraft.workKeys, ["project/areaExpenses/new-person-work"]);
  await assertFails(getDoc(doc(external, `providerPortalIntakeRequests/${added.providerId}`)));
  await assertFails(getDoc(doc(authContext("admin").firestore(), `providerPortalIntakeRequests/${added.providerId}`)));
  assert.equal((await db.doc("providerIdentifiers/cuit_20333333334").get()).exists, false, "the third party's CUIT never becomes the service provider's identifier");
  assert.equal((await db.doc("projects/project/areaExpenses/new-person-work").get()).data().providerId, added.providerId);
  assert.deepEqual((await db.doc("projects/project/areaExpenses/new-person-work").get()).data().paymentHistory, []);
  await assert.rejects(register({ attemptId: "new-person-again" }), error => error.code === 'failed-precondition' && /ya fue utilizado/.test(error.message) && /Mi proveedor/.test(error.message));
  assert.equal((await db.doc('providerInvites/new-person').get()).data().used, true);
  await db.doc("providerInvites/intake-duplicate").set({ status: "pending", used: false });
  await assert.rejects(register({ inviteToken: "intake-duplicate" }), /ya tiene un alta/);
  const general = await register({ inviteToken: "intake-duplicate", attemptId: "general-legacy", form: { ...intakeForm, dni: "34567890" } });
  assert.deepEqual((await db.doc(`providerPortalIntakeRequests/${general.providerId}`).get()).data().workKeys, [], "a general legacy invitation never grants a global authorization");
  await db.doc("providerInvites/intake-multi").set({ status: "pending", used: false, mode: "multi_use", usageCount: 0 });
  const multi = await register({ inviteToken: "intake-multi", attemptId: "multi-use", form: { ...intakeForm, dni: "45678901", cuit: "20456789016", bankAccount_alias: "own.alias" } });
  assert.equal((await db.doc(`providers/${multi.providerId}`).get()).data().bankAccount_alias, "own.alias");
  await register({ inviteToken: "intake-multi", attemptId: "multi-use", form: { ...intakeForm, dni: "45678901", cuit: "20456789016", bankAccount_alias: "own.alias" } });
  assert.equal((await db.doc("providerInvites/intake-multi").get()).data().usageCount, 1);
  assert.equal((await db.doc("providerInvites/intake-multi").get()).data().used, false);
  await db.doc("providerInvites/intake-legacy-linked").set({ status: "pending", used: false, projectId: "project", expenseId: "legacy-intake-work" });
  await db.doc("projects/project/areaExpenses/legacy-intake-work").set({ providerId: "", providerName: "", area: "Campo", description: "Trabajo de enlace anterior", total: 200, paymentHistory: [] });
  const legacy = await register({ inviteToken: "intake-legacy-linked", attemptId: "legacy-linked", form: { ...intakeForm, dni: "56789012" } });
  assert.deepEqual((await db.doc(`providerPortalIntakeRequests/${legacy.providerId}`).get()).data().workKeys, ["project/areaExpenses/legacy-intake-work"]);
  assert.equal((await db.doc(`providerPortalUsers/own/memberships/${added.providerId}`).get()).data().status, "active");
  await assertFails(getDoc(doc(external, `providers/${added.providerId}`)));
  await assertFails(getDoc(doc(external, "projects/project/areaExpenses/foreign")));
  assert.equal((await own({ action: "overview", providerId: added.providerId })).thirdPartyIntake.party.relationship, 'Hermana');
  const intakeBoot = await own({ action: 'bootstrap' });
  assert.equal(intakeBoot.memberships.find(m => m.providerId === added.providerId).status, 'active');
  await assert.rejects(own({ action: 'prepareRepresentation', providerId: added.providerId, attemptId: 'unnecessary-signature', capacity: 'own' }), /no requiere firma/);
  const afterRepresentation = await own({ action: "overview", providerId: added.providerId });
  assert.equal(afterRepresentation.thirdPartyIntake.party.relationship, "Hermana");
  const newThird = await own({ action: "prepareThirdParty", providerId: added.providerId, attemptId: "new-authorization", ...afterRepresentation.thirdPartyIntake.party, responsibilityConfirmed: true, roles: ["invoice", "payment"], workKeys: afterRepresentation.thirdPartyIntake.workKeys, expiresOn: "2026-12-31" });
  await assert.rejects(other({ action: "completeDeclaration", providerId: added.providerId, declarationId: newThird.id }));
  assert.equal((await db.doc(`providerPortalDeclarations/${newThird.id}`).get()).data().status, "pending_signature");
  await assert.rejects(own({ action: "completeDeclaration", providerId: added.providerId, declarationId: newThird.id }), /Falta completar/);
  await signActual(newThird);
  await own({ action: "completeDeclaration", providerId: added.providerId, declarationId: newThird.id });
  assert.equal((await adminCall({ action: 'reviews' })).reviews.some(d => d.id === newThird.id), false);
  const newReview = (await db.doc(`providerPortalDeclarations/${newThird.id}`).get()).data();
  assert.equal(newReview.content.party.cuit, '20333333334');
  assert.equal(newReview.content.party.activity, undefined);
  assert.equal(newReview.content.evidence, undefined);
  assert.equal(newReview.content.expiresOn, undefined);
  assert.equal(newReview.content.ownAccount.alias, 'own.new.alias');
  assert.equal(newReview.status, "active");
  assert.deepEqual((await db.doc(`providerPortalDeclarations/${newThird.id}`).get()).data().effectiveRoles, ["invoice", "payment"]);
  const companyRef = db.doc("providers/company-no-third");
  await companyRef.set({ type: "empresa", businessName: "Empresa de prueba", cuit: "30111111112" });
  await assert.rejects(finance(request("admin", "admin@example.test", { ...actualPayment, id: "company-third-payment-blocked", providerId: "company-no-third", thirdPartyAuthorizationId: newThird.id })), /Sólo personas físicas/);
  assert.equal((await db.doc("providerFinancialRecords/company-third-payment-blocked").get()).exists, false);
  await db.doc("providerPortalUsers/own/memberships/company-no-third").set({ email: "own@example.test", status: "active" });
  await assert.rejects(own({ action: "prepareThirdParty", providerId: "company-no-third", attemptId: "company-third", ...intakeParty, roles: ["payment"], workKeys: ["project/areaExpenses/new-person-work"], expiresOn: "2026-12-31" }), /empresas/);
  await db.doc("providers/unknown-type").set({ name: "Antecedente sin tipo" });
  await db.doc("providerPortalUsers/own/memberships/unknown-type").set({ email: "own@example.test", status: "active" });
  await assert.rejects(own({ action: "prepareThirdParty", providerId: "unknown-type", attemptId: "unknown-third", ...intakeParty, roles: ["payment"], workKeys: ["project/areaExpenses/new-person-work"], expiresOn: "2026-12-31" }), error => error.code === 'permission-denied' && /clasificación/.test(error.message));
  await db.doc("providerPortalDeclarations/company-pending-history").set({ kind: "third_party", providerId: "company-no-third", status: "pending_review", proof: { complete: true }, content: { roles: ["payment"], expiresOn: "2026-12-31" } });
  await assert.rejects(adminCall({ action: "review", declarationId: "company-pending-history", roles: ["payment"], decision: "approved", reason: "No permitida" }), /sin revisión administrativa/);
  assert.equal((await db.doc("providerPortalDeclarations/company-pending-history").get()).data().status, "pending_review");
  await db.doc("providerPortalDeclarations/company-active-history").set({ kind: "third_party", providerId: "company-no-third", status: "active", proof: { complete: true }, effectiveRoles: ["payment"], content: { roles: ["payment"], expiresOn: "2026-12-31" } });
  const companyHistory = (await adminCall({ action: "authorizations", providerId: "company-no-third" })).authorizations.find(d => d.id === "company-active-history");
  assert.equal(companyHistory.valid, false);
  assert.equal(companyHistory.status, "active", "history is preserved without enabling new operations");
  assert.equal((await db.collection("providers").get()).size, beforeIntake + 6);
  const { testProjectContracts } = await import('./projectContracts.flow.mjs');
  await testProjectContracts({ db, admin, manage, request, sign, signActual, signEnv, env, assertFails, getDoc, updateDoc, doc });
  // A legacy profile can confirm its complete data without proposing a fictitious edit.
  const confirmationProvider = db.doc('providers/legacy-confirmation');
  await confirmationProvider.set({ type: 'persona', name: 'Persona', lastName: 'Prueba', dni: '12345678', email: 'own@example.test', address: 'Domicilio original', bankAccount_alias: 'cuenta.propia', bankAccount_holder: 'Persona Prueba' });
  await db.doc('providerPortalUsers/own/memberships/legacy-confirmation').set({ providerId: 'legacy-confirmation', email: 'own@example.test', status: 'active', source: 'verified_email_candidate' });
  const confirmationOverview = () => own({ action: 'overview', providerId: 'legacy-confirmation' });
  assert.equal((await confirmationOverview()).profileConfirmation.status, 'required');
  assert.equal((await own({ action: 'overview', providerId: added.providerId })).profileConfirmation.status, 'not_required');
  const confirmationInput = { action: 'prepareProfile', providerId: 'legacy-confirmation', changes: {}, confirmProfile: true, dataConfirmed: true, accessEmailConfirmed: true, ownAccountConfirmed: true, attemptId: 'confirm-no-changes' };
  await assert.rejects(own({ ...confirmationInput, accessEmailConfirmed: false }), /Confirmá/);
  const confirmation = await own(confirmationInput);
  assert.deepEqual(confirmation.content.changes, {});
  assert.equal(confirmation.content.confirmation.profile.bankAccount_alias, 'cuenta.propia');
  await assert.rejects(own({ action: 'completeDeclaration', providerId: 'legacy-confirmation', declarationId: confirmation.id }), /Falta completar/);
  await assert.rejects(other({ action: 'completeDeclaration', providerId: 'legacy-confirmation', declarationId: confirmation.id }));
  await signActual(confirmation);
  const confirmationBefore = (await confirmationProvider.get()).data();
  await own({ action: 'completeDeclaration', providerId: 'legacy-confirmation', declarationId: confirmation.id });
  const {registration:confirmedRegistration,...confirmedProfile}=(await confirmationProvider.get()).data();
  assert.deepEqual(confirmedProfile, confirmationBefore, 'confirmar no modifica los datos, las cuentas ni su revisión; sólo registra que el alta quedó completa');
  assert.equal(confirmedRegistration.status,'complete');
  assert.equal((await confirmationOverview()).profileConfirmation.status, 'confirmed');
  assert.equal((await db.doc('providers/legacy-confirmation').get()).data().registration.status, 'complete');
  await own({ action: 'completeDeclaration', providerId: 'legacy-confirmation', declarationId: confirmation.id });
  assert.equal((await confirmationOverview()).profileConfirmation.status, 'confirmed', 'reintentar no duplica ni vuelve a pedir la firma');
  const correction = await own({ ...confirmationInput, attemptId: 'confirm-with-correction', changes: { address: 'Nuevo domicilio', bankAccount_alias: 'cuenta.corregida' } });
  await signActual(correction);
  await own({ action: 'completeDeclaration', providerId: 'legacy-confirmation', declarationId: correction.id });
  assert.equal((await confirmationOverview()).profileConfirmation.status, 'confirmed');
  assert.equal((await confirmationProvider.get()).data().bankAccount_alias, 'cuenta.corregida');
  await assert.rejects(adminCall({ action: 'review', declarationId: correction.id, decision: 'approved', reason: 'Prueba local' }), /sin revisión administrativa/);
  assert.equal((await confirmationOverview()).profileConfirmation.status, 'confirmed');
  const stale = await own({ ...confirmationInput, attemptId: 'confirm-concurrent-edit' });
  await signActual(stale);
  await confirmationProvider.update({ phone: '123456789' });
  await assert.rejects(own({ action: 'completeDeclaration', providerId: 'legacy-confirmation', declarationId: stale.id }), /cambiaron/);
  assert.equal((await confirmationOverview()).profileConfirmation.status, 'required');
  console.log('PASS: signed profiles apply immediately, resume legacy signed updates, preserve unchanged profiles, reject duplicate identifiers, stale data and foreign accounts, and require no administrative review.');
  const { testProviderAccountChoice } = await import('./providerAccountChoice.flow.mjs');
  await testProviderAccountChoice({ db, admin, deps, request, signActual, env, doc, getDoc, setDoc, assertFails, createProviderPortalHandler, createProviderPortalAdminHandler });
  const { testProviderPortalOwnership } = await import('./providerPortalOwnership.flow.mjs');
  await testProviderPortalOwnership({ db, portal, request, sign, env, assertFails, admin });
  const { testPortalInvoiceUpload } = await import('./portalInvoiceUpload.flow.mjs');
  await testPortalInvoiceUpload({ db, portal, request, sign, env, assertFails, createProviderPortalHandler, deps });
  const { testProviderCashReceipts } = await import('./providerCashReceipts.flow.mjs');
  await testProviderCashReceipts({ db, admin, deps, manage, portal, request, sign, signActual, env, assertFails, getDoc, setDoc, doc, createProviderPortalAdminHandler, createProviderPortalHandler });
  await generalCash();
  console.log("PASS: own bank required at intake, personal signup without signature, company responsibility declaration with DNI and optional power activates without admin review, minimal third-party declaration, issuer-linked invoice and payout.");
  console.log(
    "PASS: real GB Sign PDF/signature/artifacts → immediate signed profile application; automatic scoped third-party application without admin review, no duplicate payment; external isolation and producer access.",
  );
  }
} finally {
  await env.cleanup();
  await signEnv.cleanup();
  await app.delete();
}
