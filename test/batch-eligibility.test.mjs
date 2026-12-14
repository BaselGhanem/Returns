import assert from 'node:assert/strict';
import fs from 'node:fs';
import {initializeTestEnvironment} from '@firebase/rules-unit-testing';
import {doc,getDoc,getDocs,setDoc,collection} from 'firebase/firestore';
import {aggregateCompletedPurchases,batchAssignmentId,submitBatchClaim,reviewBatchClaim} from '../staging/batch-eligibility.mjs';

const env=await initializeTestEnvironment({projectId:'demo-returns',firestore:{rules:fs.readFileSync('firestore.staff-staging.rules','utf8')}});
const rep={uid:'same-rep',email:'rep@example.test',provider:'google.com',emailVerified:true};
const seed={pharmacyCode:'0001',itemName:'Product Z',expiryDate:'2020-01-01',importStatus:'completed'};
const sale=(saleId,batch,soldQty,bonusQty=0,patch={})=>({...seed,saleId,batch,soldQty,bonusQty,...patch});
const data=[sale('s1','A',4,1),sale('s2','A',5),sale('s2','A',5),sale('s3','B',6),
    sale('s4','C',20,0,{pharmacyCode:'0002'}),sale('s5','D',99,0,{importStatus:'uploading'})];
const line=(batch,quantity)=>({itemName:'Product Z',batch,quantity});
try{
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async c=>{
  const db=c.firestore(),groups=aggregateCompletedPurchases(data);
  assert.equal(groups.length,3);
  assert.equal(groups.find(x=>x.batch==='A').soldQty,9);
  assert.equal(groups.find(x=>x.batch==='A').bonusQty,1);
  await setDoc(doc(db,'returns_access',rep.email),{boundUid:rep.uid,active:true,role:'representative',scopeKey:'rep-new'});
  await setDoc(doc(db,'stage_batch_assignments',batchAssignmentId('0001')),{repKey:'rep-new',supervisorKey:'lead'});
  await Promise.all(groups.map(g=>setDoc(doc(db,'stage_batch_purchases',g.id),g)));
  const submit=(requestId,lines)=>submitBatchClaim(db,rep,{requestId,pharmacyCode:'0001',lines});
  await assert.rejects(()=>submit('duplicate',[line('A',6),line('A',5)]),{code:'batch-already-in-request'});
  await assert.rejects(()=>submit('two-invalid',[line('B',1),line('A',11)]),{code:'quantity-exceeds-remaining'});
  assert.equal((await getDocs(collection(db,'stage_batch_reservations'))).size,0);
  await assert.rejects(()=>submit('not-bought',[line('C',1)]),{code:'batch-not-purchased'});
  await assert.rejects(()=>submit('unpublished',[line('D',1)]),{code:'batch-not-purchased'});
  const result=await submit('both',[line('A',3),line('B',4)]);
  assert.deepEqual(result.lines.map(x=>[x.batch,x.quantity]).sort(),[['A',3],['B',4]]);
  assert.ok(result.lines.every(x=>x.expiryDates.includes('2020-01-01')));
  assert.equal((await submit('both',[line('B',4),line('A',3)])).replayed,true);
  const contenders=await Promise.allSettled([submit('r1',[line('A',5),line('B',2)]),submit('r2',[line('A',4),line('B',2)])]);
  assert.equal(contenders.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(contenders.find(x=>x.status==='rejected').reason.code,'quantity-exceeds-remaining');
  assert.equal((await getDoc(doc(db,'stage_batch_reservations',groups.find(x=>x.batch==='B').id))).data().quantity,6);
  assert.equal((await getDocs(collection(db,'stage_batch_claims'))).size,2);
  const users=[['orders','returns_manager',''],['bad-lead','supervisor','elsewhere'],['lead','supervisor','lead'],['market','market_manager',''],['finance','finance','']];
  for(const [id,role,scopeKey] of users)await setDoc(doc(db,'returns_access',id+'@example.test'),{boundUid:id,active:true,role,scopeKey});
  const review=(id,revision,action='approve',reason='')=>reviewBatchClaim(db,{...rep,uid:id,email:id+'@example.test'},{requestId:'both',revision,action,reason});
  await assert.rejects(()=>review('finance',0),{code:'unauthorized-transition'});
  await assert.rejects(()=>review('orders',0,'reject','Arbitrary'),{code:'invalid-input'});
  assert.equal((await review('orders',0)).status,'pending_supervisor');
  await assert.rejects(()=>review('bad-lead',1),{code:'unauthorized-transition'});
  assert.equal((await review('lead',1)).status,'pending_market_manager');
  assert.equal((await review('market',2)).status,'pending_finance');
  await assert.rejects(()=>review('finance',3),{code:'unauthorized-transition'}); // approval must use the atomic pricing transaction
  assert.equal((await getDocs(collection(db,'stage_batch_claims','both','events'))).size,4);
 });
 console.log('PASS: exact pharmacy/item/batch; sums across sales; duplicate rows and repeat requests; same item across batches; expiry allowed; uncompleted imports excluded; atomic multi-line concurrency.');
}finally{await env.cleanup();}
