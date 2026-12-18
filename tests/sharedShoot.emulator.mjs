import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, updateDoc, deleteDoc, setDoc } from 'firebase/firestore';
import { calculateProjectFinance, calculateProjectResult } from '../src/lib/projectFinance.ts';
import { BANI_PROVIDER_ID } from '../src/lib/internalBudgetEstimate.ts';

if (!/^127\.0\.0\.1:|^localhost:/.test(process.env.FIRESTORE_EMULATOR_HOST || '')
  || process.env.GCLOUD_PROJECT !== 'demo-goat-shoot') throw Error('Usar el emulador local demo-goat-shoot');
const require = createRequire(new URL('../functions/package.json', import.meta.url));
const firebase = require('firebase-admin');
const { createProviderFinanceHandler } = require('../functions/providerFinance');
const { splitProjectCommercial } = require('../functions/projectCommercial');
const { ownExpense } = require('../functions/providerPortalModel');
const { createDashboardTotals } = require('../functions/dashboardTotals');
const { portions } = require('../functions/sharedShoot');
const projectId = 'demo-goat-shoot';
const env = await initializeTestEnvironment({ projectId, firestore: {
  rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'),
} });
const app = firebase.initializeApp({ projectId });
const db = app.firestore();
const [a,b] = process.env.SHOOT_PILOT_IDS?.split(',') || ['video-a','video-b'];
const area = 'Producción de Campo';
const email = uid => uid + '@example.test';
const member = (id, uid) => db.doc('projects/' + id + '/collaborators/' + email(uid));
const access = { allowedTabs: ['areas','resumen','cajas'], allowedCategories: [area], canEditBudgetAreas: true, role: 'jefe_produccion' };
const project = id => db.doc('projects/' + id);
let metadata;
const handler = createProviderFinanceHandler({ db, timestamp: firebase.firestore.FieldValue.serverTimestamp,
  inspectUpload: async () => ({ contentType: 'application/pdf', size: 123, metadata }) });
const call = (uid, data, verified = true) => handler({auth: { uid, token: { email: email(uid), email_verified: verified } }, data});
const admin = env.authenticatedContext('admin', {email: email('admin'), email_verified: true}).firestore();
const denied = p => assert.rejects(p, error => error.code === 'permission-denied');
const snapshot = (id, uid = 'editor') => call(uid, { action: 'projectScopedSnapshot', projectId: id });
try {
  for (const uid of ['admin','editor','one','none']) {
    await db.doc('users/' + uid).set({role: uid === 'admin' ? 'admin' : 'colaborador', email: email(uid)});
  }
  const budget = [{ area: 'Post Producción', providerId: BANI_PROVIDER_ID, economicNature: 'internal_estimate', total: 3500000 }];
  for (const id of [a,b,'normal']) {
    const parts = splitProjectCommercial({ status: 'Presupuesto', name: id, commercialDataVersion: 1,
      activeAreas: [area], categories: [area,'Post Producción'], categoryBudgets: { [area]: 6020500 },
      areaExpenseSubcategories: { [area]: ['Equipo'] }, companyName: 'Prueba', controlTotalOwnerUnit: 'GB',
      collaboratorEmails: [email('editor')], budgetTotal: 18880000 });
    await project(id).set(parts.publicData);
    await db.doc('projectCommercial/' + id).set(parts.commercial);
    await project(id).collection('budgetItems').doc('post').set(budget[0]);
    await member(id,'editor').set(access);
  }
  await member(a,'one').set(access);
  const configure = { action: 'configureShoot', projectId: a, projectIds: [b,a] };
  await denied(call('editor', configure));
  await denied(call('admin', configure, false));
  assert.equal((await call('admin', { action:'shootCandidates', projectId:a })).candidates.length, 2);
  await project(b).update({archived:true});
  await assert.rejects(call('admin', configure));
  await project(b).update({archived:false});
  await Promise.all([call('admin', configure),call('admin', configure)]);
  await assert.rejects(call('admin', {...configure, projectIds:[a,'normal']}));
  assert.deepEqual([...portions(['a','b','c'],100).values()], [34,33,33]);
  const options = { action: 'shootOptions', projectId: a, area };
  assert.equal((await call('one', options)).all,false);
  assert.equal((await call('one', options)).projects.length,1);
  const add = { action:'addShootExpense', projectId:a, area, description:'Cámara', amountCents:60000001, destination:'all', operationId:'first' };
  await denied(call('one',add));
  await denied(call('none',add));
  await member(b,'editor').update({excludedSubcategories:[area+'||Equipo']});
  await denied(call('editor',{...add,subcategory:'Equipo'}));
  await member(b,'editor').set(access);
  await project(b).update({status:'Cerrado'});
  await denied(call('editor',add));
  await project(b).update({status:'Presupuesto'});
  const [first, retry] = await Promise.all([call('editor',add),call('editor',add)]);
  assert.equal(first.itemId,retry.itemId);
  await assert.rejects(call('editor',{...add, projectId:b,operationId:'second'}), /Ya se registró/);
  const itemId = first.itemId;
  const path = 'projects/'+a+'/areaExpenses/'+itemId;
  const ref = db.doc(path);
  const row = async () => (await ref.get()).data();
  assert.equal((await row()).shootShare.cents,30000001);
  assert.equal((await snapshot(b)).project.shootCosts[0].amount,300000);
  const peerView = await snapshot(b);
  assert.equal(peerView.areaExpenses.length,0);
  assert.equal(peerView.project.shootCosts[0].total,600000.01);
  assert.equal((await project(b).collection('areaExpenses').get()).size,0);
  const correct = { ...add, action:'correctShootExpense', itemId, amountCents:60000000, previousCents:60000001, operationId:'fix' };
  await denied(call('one',correct));
  await call('editor',correct);
  assert.equal((await row()).createdBy,'editor');
  assert.equal((await project(b).collection('shootCosts').doc(itemId).get()).data().source,a);
  for (const id of [a,b]) {
    const history = await project(id).collection('activityLog').where('itemId','==',itemId).get();
    assert.deepEqual(history.docs.map(d=>d.data().action).sort(), ['shoot_amount_corrected','shoot_cost_allocated']);
  }
  assert.ok((await call('editor',correct)).repeated);
  await assert.rejects(call('editor',{...correct,operationId:'old',amountCents:60900000}));
  const target = doc(admin,path);
  await assertFails(updateDoc(target,{total:1}));
  await assertFails(updateDoc(target,{shootShare:null}));
  await assertFails(deleteDoc(target));
  await assertFails(setDoc(doc(admin,'projects/'+a+'/areaExpenses/forged'),{...await row(),createdBy:'admin',createdAt:new Date(),updatedAt:new Date()}));
  await assertFails(updateDoc(doc(admin,'projects/'+b),{activeAreas:[]}));
  await assertFails(getDoc(doc(admin,'projects/'+b+'/shootCosts/'+itemId)));
  await db.doc('providers/synthetic').set({name:'Prueba',type:'persona'});
  await assertSucceeds(updateDoc(target,{providerId:'synthetic',providerName:'Prueba',updatedAt:new Date()}));
  metadata = { uploadAccessScope:'area_editor',projectId:a,collectionName:'areaExpenses',itemId,uploaderUid:'editor',area,areaFolder:'campo' };
  const attach = { action:'attachScopedAreaExpenseFile', projectId:a, itemId, fileId:'test', path:'projects/'+a+'/areas/campo/facturas/test.pdf',kind:'invoice' };
  await call('editor',attach);
  await call('editor',attach);
  assert.equal((await row()).invoices.length,1);
  const blocked = {...correct,operationId:'later',previousCents:60000000,amountCents:60500000};
  await assert.rejects(call('editor',blocked),/documentos/);
  await project(a).collection('cashMovements').doc('opening').set({type:'entrega',status:'confirmed',toUserEmail:email('editor'),amount:700000});
  const payment = {action:'registerScopedAreaExpensePayment',projectId:a,itemId,method:'caja_efectivo',cashAccount:'personal',
    expected:{...await row(),id:itemId},amount:600000,paymentId:'testPayment',detail:'Prueba',date:new Date().toISOString()};
  await Promise.all([call('editor',payment),call('editor',payment)]);
  await assert.rejects(call('editor',{...payment,paymentId:'repeat'}));
  assert.equal((await row()).paymentHistory.length,1);
  assert.equal((await project(a).collection('cashMovements').where('type','==','pago').get()).size,1);
  assert.equal((await project(b).collection('cashMovements').get()).size,0);
  const work = ownExpense(await row(),(await project(a).get()).data(),path);
  assert.equal(work.shootCount,2);
  assert.equal(work.total,600000);
  assert.equal(work.paid,600000);
  assert.equal(work.invoiceCount,1);
  const sides = await Promise.all([snapshot(a),snapshot(b)]);
  const totals = sides.map(s=>calculateProjectFinance(s.project,budget,s.areaExpenses));
  assert.deepEqual(totals.map(f=>[f.spent,f.paid,f.debt]),[[300000,600000,0],[300000,0,0]]);
  for (const side of sides) assert.equal(calculateProjectResult(side.project,budget,side.areaExpenses).directCostTotal,3800000);
  const dashboard = await createDashboardTotals(db)({uid:'admin',email:email('admin')},{projectIds:[a,b]});
  assert.deepEqual(dashboard.results.map(r=>r.spent),[300000,300000]);
  await member(b,'one').set(access);
  await member(a,'one').update({allowedTabs:['resumen']});
  assert.equal((await snapshot(b,'one')).project.shootCosts[0].description,undefined);
  await member(a,'one').delete();
  const scoped = (await snapshot(b,'one')).project.shootCosts[0];
  assert.equal(scoped.source,undefined);
  assert.equal(scoped.description,undefined);
  assert.equal(scoped.total,undefined);
  const solo = {...add,description:'Solo B',projectId:b,destination:b,operationId:'solo'};
  const attempts = await Promise.allSettled([call('one',solo),call('editor',{...solo,projectId:a,operationId:'race'})]);
  assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1);
  assert.match(attempts.find(r=>r.status==='rejected').reason.message,/Ya se registró/);
  assert.equal((await snapshot(b)).areaExpenses.length,1);
  assert.equal((await snapshot(a)).areaExpenses.length,1);
  assert.equal((await snapshot('normal')).project.shootRevision,undefined);
  console.log('OK: pilot', a, b, 'permissions, split, retry, correction, rules, invoice, payment, cash, portal, dashboard, result, solo');
} finally {
  await env.cleanup();
  await app.delete();
}
