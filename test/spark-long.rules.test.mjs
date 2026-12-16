import fs from 'node:fs';
import assert from 'node:assert/strict';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,getDoc,serverTimestamp,setDoc,updateDoc,writeBatch} from 'firebase/firestore';
import {submitSparkReturn,moveSparkReturn,correctSparkReturn,rejectSparkReturn} from '../staging/spark-long-client.mjs';
const env=await initializeTestEnvironment({projectId:'demo-returns',firestore:{rules:fs.readFileSync('firestore.spark-long.rules','utf8')}});
const finance=env.authenticatedContext('finance',{email:'finance@example.test',email_verified:true,firebase:{sign_in_provider:'google.com'}}).firestore();
const keys=['a','b','c','d'], request=(db,id)=>doc(db,'spark_return_requests',id),ledger=(db,id)=>doc(db,'spark_finance_ledger',id);
const lines=keys.map((balanceId,i)=>({balanceId,paid:1,bonus:0,amountMicros:(i+1)*1000000}));
function attempt(id,proofs,total,marks){
 const b=writeBatch(finance);
 b.update(request(finance,id),{status:'approved_for_export',revision:5,updatedAt:serverTimestamp(),finance:{lines:proofs,amountMicros:total,scale:1000000}});
 for(const i of marks){
  const v=proofs[i];
  b.set(ledger(finance,v.balanceId),{paid:v.paid,bonus:v.bonus,lastRequest:id,lastSlot:i,lastPaid:v.paid,lastBonus:v.bonus,
    lastAmountMicros:v.amountMicros,startTier:'',endTier:'fresh',updatedAt:serverTimestamp()});
 }
 return b.commit();
}
try{
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async c=>{
  const db=c.firestore();
  await setDoc(doc(db,'returns_access','finance@example.test'),{role:'finance',boundUid:'finance',active:true});
  for(const [i,k] of keys.entries()){
   await setDoc(doc(db,'spark_batch_balances',k),{pharmacyId:'p1',repKey:'r',totalPurchased:4,approved:true});
   await setDoc(doc(db,'spark_finance_prices',k),{published:true,pharmacyId:'p1',scale:1000000,paidCapacity:4,bonusCapacity:0});
   await setDoc(doc(db,'spark_finance_prices',k,'tiers','fresh'),{start:0,end:1,prefixMicros:0,unitMicros:(i+1)*1000000});
   await setDoc(doc(db,'spark_finance_prices',k,'tiers','older'),{start:1,end:4,prefixMicros:(i+1)*1000000,unitMicros:(i+2)*1000000});
  }
  await setDoc(doc(db,'returns_access','rep@example.test'),{role:'representative',boundUid:'rep',scopeKey:'r',active:true});
  await setDoc(doc(db,'spark_pharmacy_assignments','p1'),{enabled:true,repKey:'r',supervisorKey:'s'});
  await setDoc(doc(db,'spark_batch_balances','i1'),{pharmacyId:'p1',repKey:'r',totalPurchased:5,approved:true});
  await setDoc(doc(db,'spark_finance_prices','i1'),{published:true,pharmacyId:'p1',scale:1000000,paidCapacity:5,bonusCapacity:0});
  await setDoc(doc(db,'spark_finance_prices','i1','tiers','fresh'),{start:0,end:5,prefixMicros:0,unitMicros:3250000});
  for(const [id,role,scopeKey] of [['manager','returns_manager',''],['sup','supervisor','s'],['market','market_manager','']])await setDoc(doc(db,'returns_access',id+'@example.test'),{role,boundUid:id,scopeKey,active:true});
  await setDoc(request(db,'req'),{pharmacyId:'p1',status:'pending_finance',revision:4,repUid:'rep',repKey:'r',supervisorKey:'s',lines:keys.map(balanceId=>({balanceId,quantity:1}))});
 });
 await assertFails(attempt('req',lines,10000000,[0,1,2]));
 await assertFails(attempt('req',lines,10000001,[0,1,2,3]));
 const wrong=[...lines];wrong[1]={...wrong[1],amountMicros:1000000};
 await assertFails(attempt('req',wrong,9000000,[0,1,2,3]));
 await assertSucceeds(attempt('req',lines,10000000,[0,1,2,3]));
 let stored;
 await env.withSecurityRulesDisabled(async c=>{stored=(await getDoc(request(c.firestore(),'req'))).data();});
 assert.equal(stored.status,'approved_for_export');assert.equal(stored.finance.amountMicros,10000000);
 const rep=env.authenticatedContext('rep',{email:'rep@example.test',email_verified:true,firebase:{sign_in_provider:'google.com'}}).firestore();
 await assertFails(getDoc(request(rep,'req')));
 await assertSucceeds(getDoc(request(finance,'req')));
 const auth=id=>env.authenticatedContext(id,{email:id+'@example.test',email_verified:true,firebase:{sign_in_provider:'google.com'}}).firestore();
 await submitSparkReturn(rep,'rep',{requestId:'complete',pharmacyId:'p1',lines:[{balanceId:'i1',quantity:2}]});
 await moveSparkReturn(auth('manager'),'complete',{revision:0,status:'pending_supervisor'});
 await moveSparkReturn(auth('sup'),'complete',{revision:1,status:'pending_market_manager'});
 await moveSparkReturn(auth('market'),'complete',{revision:2,status:'pending_finance'});
 const b=writeBatch(finance);
 b.update(request(finance,'complete'),{status:'approved_for_export',revision:4,updatedAt:serverTimestamp(),finance:{lines:[{balanceId:'i1',paid:2,bonus:0,amountMicros:6500000}],scale:1000000,amountMicros:6500000}});
 b.set(ledger(finance,'i1'),{paid:2,bonus:0,lastRequest:'complete',lastSlot:0,lastPaid:2,lastBonus:0,lastAmountMicros:6500000,startTier:'',endTier:'fresh',updatedAt:serverTimestamp()});
 await assertSucceeds(b.commit());
 assert.equal((await getDoc(request(finance,'complete'))).data().finance.amountMicros,6500000);
 await assertFails(getDoc(request(rep,'complete')));
 const contenders=await Promise.allSettled(['race-a','race-b'].map(requestId=>submitSparkReturn(rep,'rep',{requestId,pharmacyId:'p1',lines:[{balanceId:'i1',quantity:2}]})));
 assert.equal(contenders.filter(x=>x.status==='fulfilled').length,1);
 assert.match(contenders.find(x=>x.status==='rejected').reason.message,/quantity-exceeds-remaining|PERMISSION_DENIED/);
 assert.equal((await getDoc(doc(rep,'spark_batch_ledger','i1'))).data().reserved,4);
 console.log('PASS: two simultaneous requests cannot reserve more than purchased for the same batch.');
 const repL=(k)=>doc(rep,'spark_batch_ledger',k), toLines=(q)=>keys.map(balanceId=>({balanceId,quantity:q}));
 await assert.rejects(submitSparkReturn(rep,'rep',{requestId:'duplicate',pharmacyId:'p1',lines:[...toLines(1).slice(0,3),{balanceId:'a',quantity:1}]}),/batch-already-in-request/);
 const winner=contenders.findIndex(x=>x.status==='fulfilled')===0?'race-a':'race-b';
 const manager=auth('manager');
 await assertFails(moveSparkReturn(manager,winner,{revision:0,status:'rejected',reason:'Invalid without release'}));
 await assertFails(rejectSparkReturn(rep,winner,{revision:0,reason:'Not authorized'}));
 await assertSucceeds(rejectSparkReturn(manager,winner,{revision:0,reason:'Rejected at review'}));
 assert.equal((await getDoc(repL('i1'))).data().reserved,2);
 assert.equal((await getDoc(request(rep,winner))).data().status,'rejected');
 await assert.rejects(rejectSparkReturn(manager,winner,{revision:0,reason:'Duplicate'}),/stale-rejection/);
 await submitSparkReturn(rep,'rep',{requestId:'replacement',pharmacyId:'p1',lines:[{balanceId:'i1',quantity:3}]});
 assert.equal((await getDoc(repL('i1'))).data().reserved,5);
 console.log('PASS: rejection releases stock once and a replacement can use it.');
 await submitSparkReturn(rep,'rep',{requestId:'block',pharmacyId:'p1',lines:[{balanceId:'a',quantity:1}]});
 await submitSparkReturn(rep,'rep',{requestId:'correction',pharmacyId:'p1',lines:toLines(2)});
 await moveSparkReturn(auth('manager'),'correction',{revision:0,status:'returned_to_rep',reason:'Correct quantities'});
 await assert.rejects(correctSparkReturn(rep,'correction',{revision:1,quantities:[4,3,3,3]}),/quantity-exceeds-remaining/);
 assert.equal((await getDoc(repL('b'))).data().reserved,2);
 assert.equal((await getDoc(request(rep,'correction'))).data().status,'returned_to_rep');
 await assertFails(updateDoc(request(rep,'correction'),{lines:toLines(3),status:'pending_returns_manager',reason:'',revision:2,updatedAt:serverTimestamp()}));
 await correctSparkReturn(rep,'correction',{revision:1,quantities:[3,1,3,1]});
 await assert.rejects(correctSparkReturn(rep,'correction',{revision:1,quantities:[3,1,3,1]}),/stale-correction/);
 assert.deepEqual((await Promise.all(keys.map(k=>getDoc(repL(k))))).map(d=>d.data().reserved),[4,1,3,1]);
 await moveSparkReturn(auth('manager'),'correction',{revision:2,status:'returned_to_rep',reason:'Correct again'});
 await correctSparkReturn(rep,'correction',{revision:3,quantities:[2,2,2,2]});
 assert.deepEqual((await Promise.all(keys.map(k=>getDoc(repL(k))))).map(d=>d.data().reserved),[3,2,2,2]);
 await moveSparkReturn(auth('manager'),'correction',{revision:4,status:'pending_supervisor'});
 await moveSparkReturn(auth('sup'),'correction',{revision:5,status:'pending_market_manager'});
 await moveSparkReturn(auth('market'),'correction',{revision:6,status:'pending_finance'});
 const finalProofs=keys.map((balanceId,i)=>({balanceId,paid:2,bonus:0,amountMicros:2*(i+2)*1000000}));
 async function approveCorrected(count){
   const batch=writeBatch(finance);
   batch.update(request(finance,'correction'),{status:'approved_for_export',revision:8,updatedAt:serverTimestamp(),finance:{lines:finalProofs,scale:1000000,amountMicros:28000000}});
   for(const [i,p] of finalProofs.slice(0,count).entries())batch.set(ledger(finance,p.balanceId),{paid:3,bonus:0,lastRequest:'correction',lastSlot:i,lastPaid:2,lastBonus:0,lastAmountMicros:p.amountMicros,startTier:'fresh',endTier:'older',updatedAt:serverTimestamp()});
   return batch.commit();
 }
 await assertFails(approveCorrected(3));
 assert.equal((await getDoc(request(finance,'correction'))).data().status,'pending_finance');
 assert.deepEqual((await Promise.all(keys.map(k=>getDoc(ledger(finance,k))))).map(d=>d.data().paid),[1,1,1,1]);
 await assertSucceeds(approveCorrected(4));
 assert.equal((await getDoc(request(finance,'correction'))).data().finance.amountMicros,28000000);
 await assertFails(approveCorrected(4));
 const beforeReject=await Promise.all(keys.map(async k=>(await getDoc(repL(k))).data().reserved));
 await submitSparkReturn(rep,'rep',{requestId:'four-reject',pharmacyId:'p1',lines:toLines(1)});
 await assertSucceeds(rejectSparkReturn(manager,'four-reject',{revision:0,reason:'Rejected all lines'}));
 assert.deepEqual(await Promise.all(keys.map(async k=>(await getDoc(repL(k))).data().reserved)),beforeReject);
 console.log('PASS: all four reservations release in one transaction.');
 console.log('PASS: four batches price independently and approve once, partial proof and amount overrides denied.');
}finally{await env.cleanup();}
