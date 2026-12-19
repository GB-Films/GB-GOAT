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
      activeAreas: [area], categories: [area,'Post Producción'], categoryBudgets: { [area]: 6020500, Derechos: 2880000 },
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
  // Existing budget rows on the second video, before any local area expense.
  const exec = 'Ejecutiva';
  const budgetRoot = project(b).collection('budgetItems');
  const optionsFor = (collectionName, itemId, category = exec) => ({
    action:'shootOptions', collectionName, area:category, itemId, projectId:b, subcategory:'',
  });
  const distribution = async (uid, options, destination = 'all') => {
    const {version, description, amountCents, all} = await call(uid, options);
    if (destination === 'all') assert.equal(all,true);
    return { ...options, action:'distributeShootExpense', version, description, amountCents,
      destination, operationId:'split-'+options.itemId };
  };
  const original = (description,total) => ({ description,total,quantity:1,unitPrice:total,area:exec,providerId:'crew',projectId:b });
  for (const [key,label,value] of [['production','Produccion Ejecutiva',400000],['direction','Dirección',450000]]) {
    const item = original(label,value);
    await budgetRoot.doc(key).set(item);
    const input = optionsFor('budgetItems',key);
    await denied(call('editor',input));
    const request = await distribution('admin',input);
    await denied(call('editor',request));
    await denied(call('admin',request,false));
    await assert.rejects(call('admin',{...request,amountCents:1e7}));
    const [once,repeat] = await Promise.all([call('admin',request),call('admin',request)]);
    assert.equal(once.itemId,key);
    assert.equal(repeat.itemId,key);
    assert.ok(once.repeated || repeat.repeated);
    await assert.rejects(call('admin',{...request,operationId:'again-'+key}));
    const {shootShare,updatedAt,...unchanged}=(await budgetRoot.doc(key).get()).data();
    assert.deepEqual(unchanged,item);
    assert.equal(shootShare.cents,value*50);
  }
  const adminSides = await Promise.all([snapshot(a,'admin'),snapshot(b,'admin')]);
  for (const [n,side] of adminSides.entries()) {
    const financial = calculateProjectFinance(side.project,side.budgetItems,side.areaExpenses);
    assert.equal(financial.spent,425000);
    assert.equal(financial.committedBudget,12825500);
    assert.equal(financial.debt,n ? 850000 : 0);
    assert.equal(financial.paid,0);
    assert.equal(side.budgetItems.length,n ? 3 : 1);
    assert.equal(side.areaExpenses.length,0);
    assert.equal(calculateProjectResult(side.project,side.budgetItems,[]).directCostTotal,12825500);
    assert.equal(side.project.categoryBudgets[area],6020500);
    assert.equal(side.project.categoryBudgets.Derechos,2880000);
  }
  assert.deepEqual(adminSides[0].project.shootCosts.map(x=>x.amount).sort(),[200000,225000]);
  assert.ok(adminSides[0].project.shootCosts.every(x=>x.source.id===b && x.collectionName==='budgetItems' && x.sourceItemId));
  assert.equal((await snapshot(a)).project.shootCosts.length,0);
  const executiveDashboard = await createDashboardTotals(db)({uid:'admin',email:email('admin')},{projectIds:[a,b]});
  assert.deepEqual([a,b].map(id=>{const x=executiveDashboard.results.find(r=>r.projectId===id);return [x.committedBudget,x.spent,x.debt]}),[[12825500,425000,0],[12825500,425000,850000]]);
  await assert.rejects(call('admin',optionsFor('budgetItems','post','Post Producción')),/gastos reales/);
  await assertFails(updateDoc(doc(admin,'projects/'+b+'/budgetItems/direction'),{total:1}));
  await assertFails(updateDoc(doc(admin,'projects/'+b+'/budgetItems/direction'),{shootShare:null}));
  await assertFails(deleteDoc(doc(admin,'projects/'+b+'/budgetItems/direction')));
  await assertFails(updateDoc(doc(admin,'projects/'+a),{activeAreas:[area,exec]}));
  await assertFails(updateDoc(doc(admin,'projects/'+b),{categories:[area]}));
  await assertSucceeds(updateDoc(doc(admin,'projects/'+b+'/budgetItems/direction'),{paymentDate:'2026-12-28'}));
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
  assert.deepEqual(dashboard.results.map(r=>r.spent),[725000,725000]);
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
  const addBudget = { ...add, collectionName:'budgetItems',operationId:'new-budget',description:'Coordinación', area:exec,amountCents:10001 };
  await denied(call('editor',addBudget));
  await denied(call('admin',{...addBudget,area}));
  await denied(call('admin',{...addBudget,area:'No existe'}));
  const created = await call('admin',addBudget);
  assert.ok((await call('admin',addBudget)).repeated);
  await assert.rejects(call('admin',{...addBudget,projectId:b,operationId:'concurrent-budget'}));
  const sourceBudget = project(a).collection('budgetItems').doc(created.itemId);
  assert.equal((await sourceBudget.get()).data().shootShare.cents,5001);
  await call('admin',{...addBudget,action:'correctShootExpense',itemId:created.itemId,previousCents:10001,amountCents:20001,operationId:'corr-budget'});
  assert.equal((await sourceBudget.get()).data().shootShare.cents,10001);
  const single = await call('admin',{...addBudget,destination:b,operationId:'only-budget',description:'Individual'});
  assert.equal((await budgetRoot.doc(single.itemId).get()).data().shootShare,undefined);
  const paidRow = {...original('Equipo propio',700),area,invoice:{path:'mock'},paymentHistory:[{id:'first',amount:300,createdBy:'admin'}]};
  const paidRef=project(b).collection('areaExpenses').doc('paid');
  await paidRef.set(paidRow);
  const priorOptions = optionsFor('areaExpenses','paid',area);
  await denied(call('editor',priorOptions));
  const stale = await distribution('admin',priorOptions);
  await paidRef.update({providerName:'Proveedor'});
  await assert.rejects(call('admin',stale),/cambió/);
  const splitPaid = await distribution('admin',priorOptions);
  await call('admin',splitPaid);
  const after = (await paidRef.get()).data();
  assert.equal(after.shootShare.cents,35000);
  assert.deepEqual(after.paymentHistory,paidRow.paymentHistory);
  assert.deepEqual(after.invoice,paidRow.invoice);
  assert.equal(after.providerId,paidRow.providerId);
  const soloRef = (await project(b).collection('areaExpenses').where('description','==','Solo B').get()).docs[0];
  const fromSolo = await distribution('editor',optionsFor('areaExpenses',soloRef.id,area),a);
  await call('editor',fromSolo);
  assert.equal((await soloRef.ref.get()).data().shootShare.cents,0);
  assert.equal((await project(a).collection('cashMovements').where('type','==','pago').get()).size,1);
  assert.equal((await project(b).collection('cashMovements').get()).size,0);
  console.log('OK: V2 executive costs, summary, permissions, existing budget and paid area, stale preview, new budget and correction');
  console.log('OK: pilot', a, b, 'permissions, split, retry, correction, rules, invoice, payment, cash, portal, dashboard, result, solo');
} finally {
  await env.cleanup();
  await app.delete();
}
