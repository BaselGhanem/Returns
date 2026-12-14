import fs from 'node:fs';
import assert from 'node:assert/strict';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,getDoc,setDoc,serverTimestamp,writeBatch} from 'firebase/firestore';
import {submitSparkReturn,moveSparkReturn} from '../staging/spark-client.mjs';
const env=await initializeTestEnvironment({projectId:'demo-returns',firestore:{rules:fs.readFileSync('firestore.spark-pilot.rules','utf8')}});
const auth=(id,uid=id)=>env.authenticatedContext(uid,{email:id+'@example.test',email_verified:true,firebase:{sign_in_provider:'google.com'}}).firestore();
const rep=auth('rep'), other=auth('other'), wrongUid=auth('rep','spoof'), manager=auth('manager'), sup=auth('sup'), otherSup=auth('other-sup'), market=auth('market'), finance=auth('finance');
const claim=(db,id)=>doc(db,'spark_return_requests',id);
const ledger=(db,id)=>doc(db,'spark_batch_ledger',id);
const stock=(db,id)=>doc(db,'spark_batch_balances',id);
const line=(balanceId,quantity)=>({balanceId,quantity});
async function balance(id){let data;await env.withSecurityRulesDisabled(async c=>{data=(await getDoc(ledger(c.firestore(),id))).data();});return data;}
try{
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async c=>{
  const db=c.firestore(),profiles=[['rep','representative','rep-a'],['other','representative','rep-b'],['manager','returns_manager',''],['sup','supervisor','sup-a'],['other-sup','supervisor','sup-b'],['market','market_manager',''],['finance','finance','']];
  await Promise.all(profiles.map(([id,role,scopeKey])=>setDoc(doc(db,'returns_access',id+'@example.test'),{active:true,boundUid:id,role,scopeKey})));
  await setDoc(doc(db,'spark_pharmacy_assignments','p1'),{enabled:true,repKey:'rep-a',supervisorKey:'sup-a'});
  await setDoc(doc(db,'spark_pharmacy_assignments','p2'),{enabled:true,repKey:'rep-b',supervisorKey:'sup-b'});
  for(const [id,pharmacyId,repKey,totalPurchased] of [['a','p1','rep-a',10],['b','p1','rep-a',6],['c','p1','rep-a',4],['d','p2','rep-b',15],['unapproved','p1','rep-a',99]])
   await setDoc(stock(db,id),{pharmacyId,repKey,totalPurchased,approved:id!=='unapproved'});
 });
 const submit=(requestId,lines,db=rep,uid='rep',pharmacyId='p1')=>submitSparkReturn(db,uid,{requestId,pharmacyId,lines});
 const fake=(id,lines)=>({pharmacyId:'p1',repUid:'rep',repKey:'rep-a',supervisorKey:'sup-a',lines,status:'pending_returns_manager',revision:0,reason:'',createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
 const fakeReserve=(id,lastSlot,lastQuantity,reserved=lastQuantity)=>({reserved,lastRequest:id,lastSlot,lastQuantity,updatedAt:serverTimestamp()});
 const batch=(id,lines,marks)=>{const b=writeBatch(rep);b.set(claim(rep,id),fake(id,lines));for(const [key,slot,quantity,full] of marks)b.set(ledger(rep,key),fakeReserve(id,slot,quantity,full));return b.commit();};
 await assertFails(setDoc(claim(rep,'unbacked'),fake('unbacked',[line('a',1)])));
 await assertFails(setDoc(ledger(rep,'a'),fakeReserve('unrelated',0,1)));
 await assertFails(batch('over',[line('a',11)],[['a',0,11]]));
 await assertFails(batch('fake',['a'].map(k=>line(k,2)),[['a',0,2,1]]));
 await assertFails(batch('duplicate',[line('a',1),line('a',1)],[['a',1,1]]));
 await assertFails(batch('wrong-pharmacy',[line('d',2)],[['d',0,2]]));
 await assertFails(batch('partial',[line('a',1),line('b',2)],[['a',0,1]]));
 await assertFails(batch('unpublished',[line('unapproved',1)],[['unapproved',0,1]]));
 await assertFails(getDoc(stock(other,'a')));await assertFails(getDoc(stock(wrongUid,'a')));
 assert.equal(await balance('a'),undefined);
 await assertSucceeds(submit('main',[line('a',3),line('b',2),line('c',1)]));
 assert.equal((await balance('a')).reserved,3);
 assert.equal((await balance('b')).reserved,2);
 assert.equal((await balance('c')).reserved,1);
 await assertFails(setDoc(ledger(rep,'a'),fakeReserve('main',0,3,6)));
 const contenders=await Promise.allSettled([submit('race-one',[line('a',4)]),submit('race-two',[line('a',5)])]);
 assert.equal(contenders.filter(v=>v.status==='fulfilled').length,1);
 assert.ok([7,8].includes((await balance('a')).reserved));
 await assertFails(getDoc(claim(other,'main')));await assertFails(getDoc(claim(otherSup,'main')));
 await assertFails(moveSparkReturn(finance,'main',{revision:0,status:'approved_for_export'}));
 await assertSucceeds(moveSparkReturn(manager,'main',{revision:0,status:'pending_supervisor'}));
 await assertFails(moveSparkReturn(otherSup,'main',{revision:1,status:'pending_market_manager'}));
 await assertSucceeds(moveSparkReturn(sup,'main',{revision:1,status:'pending_market_manager'}));
 await assertSucceeds(moveSparkReturn(market,'main',{revision:2,status:'pending_finance'}));
 await assertFails(moveSparkReturn(finance,'main',{revision:3,status:'approved_for_export'}));
 await assertSucceeds(moveSparkReturn(finance,'main',{revision:3,status:'returned_to_returns_manager',reason:'تصحيح'}));
 console.log('PASS: Spark rules permit scoped multi-line reservation; prevent over-return, unapproved batch, replay, duplicates, partial write, cross-scope action and skipped approval; finance finalization remains locked.');
}finally{await env.cleanup();}
