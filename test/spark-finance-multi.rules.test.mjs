import fs from 'node:fs';
import assert from 'node:assert/strict';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,getDoc,serverTimestamp,setDoc,writeBatch} from 'firebase/firestore';
import {submitSparkReturn,moveSparkReturn} from '../staging/spark-client.mjs';
const env=await initializeTestEnvironment({projectId:'demo-returns',firestore:{rules:fs.readFileSync('firestore.spark-finance-multi.rules','utf8')}});
const finance=env.authenticatedContext('finance',{email:'finance@example.test',email_verified:true,firebase:{sign_in_provider:'google.com'}}).firestore();
const keys=['a','b','c'], request=(db,id)=>doc(db,'spark_return_requests',id),ledger=(db,id)=>doc(db,'spark_finance_ledger',id);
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
   await setDoc(doc(db,'spark_finance_prices',k),{published:true,pharmacyId:'p1',scale:1000000,paidCapacity:4,bonusCapacity:0});
   await setDoc(doc(db,'spark_finance_prices',k,'tiers','fresh'),{start:0,end:4,prefixMicros:0,unitMicros:(i+1)*1000000});
  }
  await setDoc(doc(db,'returns_access','rep@example.test'),{role:'representative',boundUid:'rep',scopeKey:'r',active:true});
  await setDoc(doc(db,'spark_pharmacy_assignments','p1'),{enabled:true,repKey:'r',supervisorKey:'s'});
  await setDoc(doc(db,'spark_batch_balances','i1'),{pharmacyId:'p1',repKey:'r',totalPurchased:5,approved:true});
  await setDoc(doc(db,'spark_finance_prices','i1'),{published:true,pharmacyId:'p1',scale:1000000,paidCapacity:5,bonusCapacity:0});
  await setDoc(doc(db,'spark_finance_prices','i1','tiers','fresh'),{start:0,end:5,prefixMicros:0,unitMicros:3250000});
  for(const [id,role,scopeKey] of [['manager','returns_manager',''],['sup','supervisor','s'],['market','market_manager','']])await setDoc(doc(db,'returns_access',id+'@example.test'),{role,boundUid:id,scopeKey,active:true});
  await setDoc(request(db,'req'),{pharmacyId:'p1',status:'pending_finance',revision:4,repUid:'rep',repKey:'r',supervisorKey:'s',lines:keys.map(balanceId=>({balanceId,quantity:1}))});
 });
 await assertFails(attempt('req',lines,6000000,[0,1]));
 await assertFails(attempt('req',lines,6000001,[0,1,2]));
 const wrong=[...lines];wrong[1]={...wrong[1],amountMicros:1000000};
 await assertFails(attempt('req',wrong,5000000,[0,1,2]));
 await assertSucceeds(attempt('req',lines,6000000,[0,1,2]));
 let stored;
 await env.withSecurityRulesDisabled(async c=>{stored=(await getDoc(request(c.firestore(),'req'))).data();});
 assert.equal(stored.status,'approved_for_export');assert.equal(stored.finance.amountMicros,6000000);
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
 console.log('PASS: three batches price independently and approve once, partial proof and amount overrides denied.');
}finally{await env.cleanup();}
