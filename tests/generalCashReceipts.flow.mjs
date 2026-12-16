import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { hash } = require('../functions/providerPortalModel');
const { GENERAL_CASH_EMAILS } = require('../functions/generalCashAccess');

export async function testGeneralCash({db, deps, portal, request, signActual, env, assertFails, getDoc, setDoc, doc, createProviderPortalAdminHandler}) {
  if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_STORAGE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) throw Error('Demo only');
  const [operator] = GENERAL_CASH_EMAILS;
  const providerId = 'demo-fixed', uid = 'demo-receiver', email = 'fixed@example.test';
  const roster = new Map([[providerId, {fixed:true,uidHash:hash(uid)}], ['demo-partner', {uidHash:hash('partner')}]]);
  const account = address => Promise.resolve({email:address, uid:address===email?uid:'partner',emailVerified:true,providerData:[{providerId:'google.com'}]});
  const handler = (extra={}) => createProviderPortalAdminHandler({...deps, generalCashRoster:roster,findAccount:account,...extra});
  const manage = handler();
  const call = (data, fn=manage) => fn(request('cash-owner',operator,data));
  const personal = data => portal(request(uid,email,{providerId,...data}));
  await db.doc('users/cash-owner').set({email:operator,role:'admin'});
  await db.doc('users/partner').set({email:GENERAL_CASH_EMAILS[1],role:'admin'});
  await db.doc('users/demo-receiver').set({email,role:'admin'});
  await db.doc('providers/'+providerId).set({type:'persona',name:'Persona',lastName:'Ficticia',dni:'12345678',portalAccessEmail:email});
  await db.doc('providers/demo-partner').set({type:'persona',name:'Socio',dni:'12345678',portalAccessEmail:GENERAL_CASH_EMAILS[1],status:'provisional'});
  await db.doc('providerPortalUsers/partner/memberships/demo-partner').set({status:'active',email:GENERAL_CASH_EMAILS[1],representation:'own',providerId:'demo-partner'});
  const generation = 'demo-current';
  await db.doc('providerPortalConfig/accessPreparation').set({generation});
  const candidate = db.doc('providerPortalCandidates/'+hash(email));
  await candidate.set({email,generation,status:'ready',providerIds:[providerId]});
  const input = {action:'registerGeneralCash',method:'caja_efectivo',providerId,reference:'ct-123',confirmed:true,kind:'fixed',
    amount:1000000,currency:'ARS',concept:'Honorarios generales',date:'2026-10-20',period:'2026-10'};
  const book = {action:'generalCashBook',month:'2026-10'};
  const projects = (await db.collection('projects').get()).size;
  const movements = db.collection('generalCashMovements');
  const count = async () => (await movements.get()).size;
  const start = await count();
  await assert.rejects(manage(request(uid,email,book)),/Caja General/);
  await assert.rejects(manage(request('bad-user',operator,input)),/Caja General/);
  await assert.rejects(call(input,handler({generalCashRoster:undefined})));
  await assert.rejects(call(input,handler({findAccount:async()=>({...await account(email),uid:'impostor'})})),/cuenta personal/);
  for (const bad of [{method:'transferencia'},{kind:'partner'},{period:''},{date:'2026-11-31'},{confirmed:false},{projectId:'fake'},{reference:' '},{amount:-5},{currency:'EUR'},{providerId:'fake'}])
    await assert.rejects(call({...input,...bad}));
  await candidate.update({generation:'old'});
  await assert.rejects(call(input),/vínculo/);
  await candidate.update({generation});
  assert.equal(await count(),start);
  const [a,b] = await Promise.all([call(input),call({...input,reference:' CT-123 '})]);
  assert.equal(a.status,'waiting_identity');assert.equal(a.receiptId,b.receiptId);
  assert.equal(await count(),start+1);
  const receiptId=a.receiptId;
  await assert.rejects(call({...input,amount:9999}),/referencia/);
  const membership=db.doc('providerPortalUsers/'+uid+'/memberships/'+providerId);
  assert.equal((await membership.get()).exists,false);
  assert.equal((await personal({action:'myDocuments'})).documents.length,0);
  await personal({action:'bootstrap'});
  assert.equal((await membership.get()).data().status,'active');
  const retry={action:'retryGeneralCashReceipt',receiptId};
  await assert.rejects(call(retry,handler({sign:{...deps.sign,prepare:async()=>{throw Error('simulated')}}})),/simulated/);
  assert.equal((await call(retry)).status,'requested');
  const listed=(await personal({action:'myDocuments'})).documents.find(d=>d.documentId===receiptId);
  assert.equal(listed.generalCash,true);
  assert.equal(listed.receiptAmountCents,100000000);
  const file={action:'signingFile',documentId:receiptId,projectId:listed.projectId,requestId:listed.id,artifact:'original'};
  await assert.rejects(portal(request('partner',GENERAL_CASH_EMAILS[1],file)));
  await assert.rejects(portal(request('different',email,file)));
  await assert.rejects(call({action:'cancelCashReceipt',receiptId,reason:'demo'}));
  await assert.rejects(call({action:'cashReceiptFile',receiptId,artifact:'original'}));
  await personal({action:'reportCashReceiptDifference',receiptId,message:'Verificar concepto'});
  assert.equal((await call(book)).history[0].difference,'Verificar concepto');
  await signActual({id:receiptId},email,uid);
  for (let i=0;i<2;i++) assert.equal((await personal({action:'completeCashReceipt',receiptId})).status,'signed');
  for (const artifact of ['original','signed','certificate']) {
    const adminFile=await call({action:'generalCashFile',receiptId,artifact});
    const ownFile=await personal({...file,artifact});
    assert.ok(ownFile.base64.startsWith('JVBER'));
    assert.equal(adminFile.base64,ownFile.base64);
  }
  assert.equal((await call(input)).status,'signed');
  assert.equal(await count(),start+1);
  await membership.update({status:'revoked'});
  assert.equal((await personal({action:'myDocuments'})).documents.length,0);
  await assert.rejects(personal(file));
  await membership.update({status:'active'});
  const partner={...input,providerId:'demo-partner',reference:'currency-2',kind:'partner',concept:'Deuda de socio',amount:50,rate:1200,currency:'USD',period:''};
  const result=await call(partner,handler({sign:{...deps.sign,prepare:async()=>{throw Error('offline')}}}));
  assert.ok(result.warning);
  const signedPartner=await call(partner);
  assert.equal(signedPartner.receiptId,result.receiptId);
  assert.equal(signedPartner.amountCents,6000000);
  await signActual({id:result.receiptId},GENERAL_CASH_EMAILS[1],'partner');
  const completed=await portal(request('partner',GENERAL_CASH_EMAILS[1],{action:'completeCashReceipt',providerId:'demo-partner',receiptId:result.receiptId}));
  assert.equal(completed.status,'signed');
  assert.equal((await personal({action:'myDocuments'})).documents.length,1);
  assert.deepEqual((await call(book)).totals,{arsCents:100000000,usdCents:5000});
  for (const suffix of ['', '_requested', '_signed'])
    assert.ok((await db.doc('generalCashAudit/'+receiptId+suffix).get()).exists);
  assert.equal((await call(book)).history.filter(r=>r.status==='signed').length,2);
  assert.equal((await db.collection('projects').get()).size,projects);
  assert.equal(await count(),start+2);
  const sdk=env.authenticatedContext('cash-owner',{email:operator,email_verified:true}).firestore();
  for(const path of ['generalCashMovements/'+hash('CT-123'),'providerCashReceipts/'+receiptId,'generalCashAudit/'+receiptId]){
    await assertFails(getDoc(doc(sdk,path)));await assertFails(setDoc(doc(sdk,path),{fake:true}));
  }
  console.log('PASS general cash: no project, verified individual, candidate activation, denied reads, unique movement, retries, ARS, USD, partner signs, artifacts and audit.');
}
