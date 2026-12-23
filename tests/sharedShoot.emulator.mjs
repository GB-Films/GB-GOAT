import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, updateDoc, deleteDoc, setDoc, runTransaction, serverTimestamp } from 'firebase/firestore';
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
  // V3: mutate only cost projections, including V1 peers without collectionName/itemId.
  let changeId = 0;
  const change = async (uid, options, destination, currentDestination) => {
    const preview = await call(uid,{...options,modify:true});
    assert.equal(preview.currentDestination,currentDestination);
    return {...options,action:'redistributeShootExpense',version:preview.version,amountCents:preview.amountCents,
      description:preview.description.trim(),operationId:'change-'+(++changeId),destination};
  };
  const businessFields = ({shootShare,updatedAt,...business})=>business;
  const beforeCash = (await project(a).collection('cashMovements').get()).docs.map(d=>d.data());
  const beforeWork = businessFields(await row());
  const firstPeer = project(b).collection('shootCosts').doc(itemId);
  const remove = firebase.firestore.FieldValue.delete();
  await firstPeer.update({collectionName:remove,itemId:remove});
  const ops = db.collection('sharedShootOperations');
  const originalOp = (await ops.where('itemId','==',itemId).get()).docs[0];
  await originalOp.ref.update({collectionName:remove});
  const v1 = {...optionsFor('areaExpenses',itemId,area),projectId:a};
  const onlyA = await change('editor',v1,a,'all');
  await denied(call('editor',onlyA,false));
  await denied(call('none',onlyA));
  await member(b,'editor').update({canEditBudgetAreas:false});
  await denied(call('editor',onlyA));
  await denied(call('editor',{...v1,modify:true}));
  await member(b,'editor').set(access);
  await project(b).update({status:'Cerrado'});
  await denied(call('editor',onlyA));
  await project(b).update({status:'Presupuesto'});
  await assert.rejects(call('editor',{...onlyA,amountCents:1}));
  await assert.rejects(call('editor',{...onlyA,destination:'all'}));
  const changes = await Promise.all([call('editor',onlyA),call('editor',onlyA)]);
  assert.equal(changes.filter(x=>x.repeated).length,1);
  assert.equal((await firstPeer.get()).exists,false);
  assert.equal((await row()).shootShare.cents,60000000);
  await assert.rejects(call('editor',{...onlyA,destination:b}));
  await assert.rejects(call('editor',{...onlyA,destination:b,operationId:'stale-after'}));
  const onlyB = await change('editor',v1,b,a);
  await call('editor',onlyB);
  assert.equal((await firstPeer.get()).data().cents,60000000);
  assert.equal((await row()).shootShare.cents,0);
  const withCap = {activeAreas:[area],categoryBudgets:{[area]:6020500}};
  assert.equal(calculateProjectResult(withCap,[],[await row()]).directCostTotal,0);
  assert.equal(ownExpense(await row(),(await project(a).get()).data(),path).shootCount,1);
  const toBoth = await change('editor',v1,'all',b);
  const race = await Promise.allSettled([call('editor',toBoth),call('editor',{...toBoth,operationId:'other-client'})]);
  assert.equal(race.filter(v=>v.status==='fulfilled').length,1);
  assert.equal((await row()).shootShare.cents,30000000);
  assert.equal((await firstPeer.get()).data().cents,30000000);
  assert.deepEqual(businessFields(await row()),beforeWork);
  assert.deepEqual((await project(a).collection('cashMovements').get()).docs.map(d=>d.data()),beforeCash);
  assert.equal((await project(b).collection('cashMovements').get()).size,0);
  const history = (await project(b).collection('activityLog').where('itemId','==',itemId).get()).docs
    .map(d=>d.data()).filter(x=>x.action==='shoot_cost_redistributed');
  assert.equal(history.length,3);
  assert.ok(history.every(x=>x.createdBy==='editor' && x.createdAt && !x.source && !x.targets));
  assert.ok(history.some(x=>x.previousAmount===300000 && x.amount===0));
  const paidTransfers = await change('editor',priorOptions,b,'all');
  await paidRef.update({thirdPartyPayoutRequired:true,authorizationId:'fixture',paymentLocked:true});
  await assert.rejects(call('editor',paidTransfers),/cambió/);
  const beforePaid = businessFields((await paidRef.get()).data());
  await call('editor',await change('editor',priorOptions,b,'all'));
  await call('editor',await change('editor',priorOptions,a,b));
  await call('editor',await change('editor',priorOptions,'all',a));
  assert.deepEqual(businessFields((await paidRef.get()).data()),beforePaid);
  assert.equal((await soloRef.ref.get()).data().shootShare.count,1);
  await soloRef.ref.update({'shootShare.count':2}); // V2 counted the origin even with a zero share.
  await call('editor',await change('editor',optionsFor('areaExpenses',soloRef.id,area),b,a));
  assert.equal((await soloRef.ref.get()).data().shootShare.cents,Math.round(solo.amountCents));
  const director = budgetRoot.doc('direction');
  const direction = optionsFor('budgetItems','direction');
  await director.update({paymentHistory:[{id:'p',amount:450000,createdBy:'admin'}],paid:true,
    invoices:[{id:'pdf'}],sharedReceipts:[{id:'receipt'}],thirdPartyPayoutRequired:true,authorizationId:'test'});
  const paidBudget = businessFields((await director.get()).data());
  await denied(call('editor',{...direction,modify:true}));
  const requestBudget = await change('admin',direction,a,'all');
  await member(b,'editor').update({role:'admin'});
  await denied(call('editor',requestBudget));
  await member(b,'editor').set(access);
  const finances = async ()=>(await Promise.all([a,b].map(async id=>{
    const side=await snapshot(id,'admin');
    const {spent,paid,debt}=calculateProjectFinance(side.project,side.budgetItems,side.areaExpenses);
    return [Math.round(spent*100),paid,debt];
  })));
  const initial = await finances();
  await call('admin',requestBudget);
  const shifted = await finances();
  assert.deepEqual(shifted,initial.map(([cost,paid,debt],i)=>[cost+(i?-22500000:22500000),paid,debt]));
  await call('admin',await change('admin',direction,b,a));
  await call('admin',await change('admin',direction,'all',b));
  assert.deepEqual(await finances(),initial);
  assert.deepEqual(businessFields((await director.get()).data()),paidBudget);
  const rename = async (uid, opt, description) => {
    const preview = await call(uid,{...opt,modify:true});
    return {...opt,action:'editShootDescription',operationId:'edit-'+(++changeId),description,version:preview.version};
  };
  for(const [opt,ref] of [[direction,director],[priorOptions,paidRef]]) {
    const oldRow = (await ref.get()).data();
    const edit = await rename('admin', opt, 'Actualizado '+opt.itemId);
    await denied(call('editor',edit));
    await denied(call('none',edit));
    await denied(call('admin',edit,false));
    await assert.rejects(call('admin',{...edit,description:' '}));
    const peer = (await project(a).collection('shootCosts').where('itemId','==',opt.itemId).get()).docs[0];
    const snap = peer.data();
    await peer.ref.update({description:'concurrent'});
    await assert.rejects(call('admin',edit));
    await peer.ref.update({description:snap.description});
    await assert.rejects(call('admin',edit));
    const fresh = await rename('admin',opt,edit.description);
    await call('admin',fresh);
    assert.equal((await call('admin',fresh)).repeated,true);
    const live = (await ref.get()).data();
    assert.deepEqual(live,{...oldRow,description:fresh.description,updatedAt:live.updatedAt});
    assert.deepEqual((await peer.ref.get()).data(),{...snap,description:fresh.description});
    await call('admin',await rename('admin',opt,oldRow.description));
    assert.equal((await call('admin',{...opt,modify:true})).description,oldRow.description);
  }
  assert.deepEqual(await finances(),initial);
  const sub = await call('editor',{...add,description:'Sonido',subcategory:'Equipo',operationId:'sub'});
  const subOptions = {...v1,itemId:sub.itemId,subcategory:'Equipo'};
  const editSub = await rename('editor',subOptions,'Viaje de ida');
  await member(b,'editor').update({excludedSubcategories:[area+'||Equipo']});
  await denied(call('editor',editSub));
  await member(b,'editor').set(access);
  await denied(call('one',editSub));
  await project(b).update({status:'Cerrado'});
  await denied(call('editor',editSub));
  await project(b).update({status:'Presupuesto'});
  await call('editor',editSub);
  await assert.rejects(call('editor',{...editSub,operationId:'another-edit',description:'stale'}));
  assert.equal((await project(b).collection('shootCosts').doc(sub.itemId).get()).data().description,'Viaje de ida');
  console.log('OK: shared description, both collections, immutable payments, conflict, permissions, retries and projections');
  const subMove = await change('editor',subOptions,a,'all');
  await member(b,'editor').update({excludedSubcategories:[area+'||Equipo']});
  await denied(call('editor',subMove));
  await member(b,'editor').set(access);
  await denied(call('editor',{...subMove,subcategory:''}));
  await call('editor',subMove);
  // A participant without access to a third, unaffected video can still move between the first two.
  const trio=['trio-a','trio-b','trio-c'];
  for (const id of trio) {
    await project(id).set({status:'Rodaje',name:id,activeAreas:[area],companyName:'Trio',controlTotalOwnerUnit:'GB'});
    if (id!==trio[2]) await member(id,'editor').set(access);
  }
  await call('admin',{action:'configureShoot',projectId:trio[0],projectIds:trio});
  const tri = await call('admin',{...add,projectId:trio[0],operationId:'tri',amountCents:100});
  const triOpt = {...v1,projectId:trio[0],itemId:tri.itemId};
  await denied(call('editor',{...triOpt,modify:true}));
  await call('admin',await change('admin',triOpt,trio[1],'all'));
  const scopedOptions=await call('editor',{...triOpt,modify:true});
  assert.equal(scopedOptions.all,false);
  assert.deepEqual(scopedOptions.projects.map(p=>p.id),trio.slice(0,2));
  const move = await change('editor',triOpt,trio[0],trio[1]);
  await denied(call('editor',{...move,destination:trio[2]}));
  await denied(call('editor',{...move,destination:'all'}));
  const peer=project(trio[1]).collection('shootCosts').doc(tri.itemId);
  await peer.update({cents:99});
  await assert.rejects(call('editor',move),/cambió/);
  await peer.update({cents:100});
  await assert.rejects(call('editor',move),/cambió/);
  await call('editor',await change('editor',triOpt,trio[0],trio[1]));
  assert.equal((await project(trio[1]).get()).data().shootAreas.includes(area),false);
  await call('admin',await change('admin',triOpt,'all',trio[0]));
  assert.equal((await peer.get()).data().cents,33);
  assert.equal((await project(trio[0]).collection('areaExpenses').doc(tri.itemId).get()).data().shootShare.cents,34);
  // Only the chosen destinations inherit the name, never the budget or a second payable.
  const cast = { ...add, projectId:b, subcategory:'Elenco', description:'Actuación', operationId:'cast', amountCents:10000 };
  const castOptions = { ...options, projectId:b, subcategory:'Elenco' };
  const destinationProject = async () => (await project(a).get()).data();
  await project(b).update({areaExpenseSubcategories:{[area]:['Equipo','Elenco','Extras']},
    areaExpenseSubcategoryBudgets:{[area+'||Elenco']:{budget:12000}}});
  await project(a).update({areaExpenseSubcategories:{[area]:['Equipo'], Arte:['Diseño']}});
  const beforeCast = await destinationProject();
  assert.equal((await call('editor',castOptions)).all,true);
  await call('editor',{...cast,destination:b,operationId:'cast-local',description:'Sólo local'});
  await assert.rejects(call('editor',{...cast,subcategory:'Inventada'}),/subcategoría/);
  for (const restriction of [
    {excludedSubcategories:[area+'||Elenco']}, {excludedSubcategories:[area+'||ELENCO']},
    {allowedCategories:[],allowedSubcategories:[area+'||Elenco']}, {canEditBudgetAreas:false},
  ]) {
    await member(a,'editor').set({...access,...restriction});
    assert.equal((await call('editor',castOptions)).all,false);
    await denied(call('editor',cast));
  }
  await member(a,'editor').set(access);
  assert.deepEqual(await destinationProject(),beforeCast);
  await project(a).update({areaExpenseSubcategories:{[area]:['ELENCO']}});
  await denied(call('editor',cast));
  await project(a).update({areaExpenseSubcategories:beforeCast.areaExpenseSubcategories});
  const localCount = (await project(a).collection('areaExpenses').get()).size;
  const [castCreated, castRepeated] = await Promise.all([call('editor',cast),call('editor',cast)]);
  assert.equal(castCreated.itemId,castRepeated.itemId);
  const afterCast = await destinationProject();
  assert.deepEqual(afterCast.areaExpenseSubcategories,{[area]:['Equipo','Elenco'], Arte:['Diseño']});
  assert.deepEqual(afterCast.areaExpenseSubcategoryBudgets,beforeCast.areaExpenseSubcategoryBudgets);
  assert.equal(afterCast.budgetRevision,(beforeCast.budgetRevision || 0)+1);
  assert.equal((await project(a).collection('areaExpenses').get()).size,localCount);
  const castCost = (await project(a).collection('shootCosts').doc(castCreated.itemId).get()).data();
  assert.equal(castCost.cents,5000);
  assert.equal(castCost.subcategory,'Elenco');
  const log = await project(a).collection('activityLog').where('itemId','==',castCreated.itemId).get();
  assert.equal(log.size,1);
  assert.equal(log.docs[0].data().subcategoryCreated,true);
  const existingCast = {...castOptions,itemId:castCreated.itemId};
  await call('editor',await change('editor',existingCast,b,'all'));
  await project(a).update({areaExpenseSubcategories:beforeCast.areaExpenseSubcategories});
  const restore = await change('editor',existingCast,'all',b);
  await member(a,'editor').update({excludedSubcategories:[area+'||Elenco']});
  await denied(call('editor',restore));
  assert.deepEqual((await destinationProject()).areaExpenseSubcategories,beforeCast.areaExpenseSubcategories);
  await member(a,'editor').set(access);
  await call('editor',restore);
  assert.deepEqual((await destinationProject()).areaExpenseSubcategories,afterCast.areaExpenseSubcategories);
  await call('editor',{...cast,subcategory:'Extras',destination:a,operationId:'extras',description:'Extras'});
  assert.deepEqual((await destinationProject()).areaExpenseSubcategories[area],['Equipo','Elenco','Extras']);
  // A linked shoot can have Post in different management modes on each video.
  const postArea = 'Post Producción';
  const draft = { projectId: a, area: postArea, providerId: '', providerName: '', description: '', unit: 'Unidad',
    quantity: 1, unitPrice: 0, total: 0, order: 1, createdAt: serverTimestamp() };
  const localBudget = doc(admin, 'projects/' + a + '/budgetItems/local-post');
  const parent = doc(admin, 'projects/' + a);
  await assertSucceeds(runTransaction(admin, async tx => {
    const root = await tx.get(parent);
    tx.set(localBudget, draft);
    tx.update(parent, { budgetRevision: Number(root.data().budgetRevision || 0) + 1, updatedAt: serverTimestamp() });
  }));
  assert.equal((await getDoc(localBudget)).data().total, 0);
  await assertSucceeds(deleteLocalBudget());
  function deleteLocalBudget() {
    return runTransaction(admin, async tx => {
      const root = await tx.get(parent);
      tx.delete(localBudget);
      tx.update(parent, { budgetRevision: root.data().budgetRevision + 1, updatedAt: serverTimestamp() });
    });
  }
  await project(a).update({ activeAreas: [area, postArea] });
  const postOptions = { action: 'shootOptions', projectId: a, area: postArea };
  const only = await call('admin', postOptions);
  assert.equal(only.all, false);
  assert.deepEqual(only.projects.map(p => p.id), [a]);
  const postPath = 'projects/' + a + '/areaExpenses/local-post';
  const localDraft = { ...draft, subcategory: '', createdBy: 'admin', createdByEmail: email('admin'),
    paymentHistory: [], paymentLocked: false, paymentAuthorIds: [], updatedAt: serverTimestamp() };
  await assertSucceeds(setDoc(doc(admin, postPath), localDraft));
  await member(a, 'one').set(access);
  const limited = env.authenticatedContext('one', { email: email('one'), email_verified: true }).firestore();
  await assertFails(setDoc(doc(limited, postPath + '-denied'), { ...localDraft, createdBy: 'one', createdByEmail: email('one') }));
  await member(a, 'one').set({ ...access, allowedCategories: [postArea] });
  await assertSucceeds(setDoc(doc(limited, postPath + '-allowed'), { ...localDraft, createdBy: 'one', createdByEmail: email('one') }));
  await assertSucceeds(updateDoc(doc(admin, postPath), { description: 'Edición', unitPrice: 600000, total: 600000, updatedAt: serverTimestamp() }));
  assert.equal((await db.doc(postPath).get()).data().shootShare, undefined);
  assert.equal((await project(b).collection('areaExpenses').doc('local-post').get()).exists, false);
  await project(b).update({ activeAreas: [area, postArea] });
  assert.equal((await call('admin', postOptions)).all, true);
  const splitPost = await distribution('admin', { ...postOptions, collectionName: 'areaExpenses', itemId: 'local-post' });
  await call('admin', splitPost);
  await call('admin', splitPost);
  const postRow = (await db.doc(postPath).get()).data();
  assert.equal(postRow.total, 600000);
  assert.equal(postRow.shootShare.cents, 30000000);
  const postShares = await project(b).collection('shootCosts').where('itemId', '==', 'local-post').get();
  assert.equal(postShares.size, 1);
  assert.equal(postShares.docs[0].data().cents, 30000000);
  assert.equal((await project(b).collection('areaExpenses').doc('local-post').get()).exists, false);
  console.log('OK: local Post, asymmetric management, denied collaborator and eligible destinations');
  console.log('OK: shared subcategory creation, access, isolation, retries and audit');
  console.log('OK: V3 legacy + existing + new, paid, payer, authorization, files, roles, losing destination, closed, conflicts, retries and audit');
  console.log('OK: V2 executive costs, summary, permissions, existing budget and paid area, stale preview, new budget and correction');
  console.log('OK: pilot', a, b, 'permissions, split, retry, correction, rules, invoice, payment, cash, portal, dashboard, result, solo');
} finally {
  await env.cleanup();
  await app.delete();
}
