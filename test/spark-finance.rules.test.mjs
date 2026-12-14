import fs from 'node:fs';
import assert from 'node:assert/strict';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,getDoc,serverTimestamp,setDoc,writeBatch} from 'firebase/firestore';
const env=await initializeTestEnvironment({projectId:'demo-returns',firestore:{rules:fs.readFileSync('firestore.spark-finance.rules','utf8')}});
const actor=(id)=>env.authenticatedContext(id,{email:id+'@example.test',email_verified:true,firebase:{sign_in_provider:'google.com'}}).firestore();
const finance=actor('finance'), rep=actor('rep'), ledger=(db)=>doc(db,'spark_finance_ledger','lot-1');
const claim=(db,id)=>doc(db,'spark_return_requests',id);
const data=(id,paid,bonus,lastPaid,lastBonus,amount,from,to)=>({paid,bonus,lastRequest:id,lastPaid,lastBonus,lastAmountMicros:amount,startTier:from,endTier:to,updatedAt:serverTimestamp()});
const approval=(paid,bonus,amount)=>({status:'approved_for_export',revision:5,updatedAt:serverTimestamp(),finance:{paid,bonus,amountMicros:amount,scale:1000000}});
function attempt(db,id,patch,receipt){
 const b=writeBatch(db);b.update(claim(db,id),patch);b.set(ledger(db),receipt);return b.commit();
}
try{
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async c=>{
  const db=c.firestore();
  for(const [id,role] of [['finance','finance'],['rep','representative']])await setDoc(doc(db,'returns_access',id+'@example.test'),{active:true,role,boundUid:id,scopeKey:'rep-a'});
  await setDoc(doc(db,'spark_finance_prices','lot-1'),{published:true,pharmacyId:'p1',scale:1000000,paidCapacity:8,bonusCapacity:2});
  await setDoc(doc(db,'spark_finance_prices','lot-1','tiers','new'),{start:0,end:5,prefixMicros:0,unitMicros:4200000});
  await setDoc(doc(db,'spark_finance_prices','lot-1','tiers','old'),{start:5,end:8,prefixMicros:21000000,unitMicros:3100000});
  for(const [id,quantity] of [['first',7],['second',2],['third',1]])await setDoc(claim(db,id),{
   status:'pending_finance',pharmacyId:'p1',revision:4,repUid:'rep',repKey:'rep-a',supervisorKey:'lead',lines:[{balanceId:'lot-1',quantity}]
  });
 });
 const good=approval(6,1,24100000), valid=data('first',6,1,6,1,24100000,'','old');
 await assertFails(getDoc(doc(rep,'spark_finance_prices','lot-1','tiers','new')));
 await assertFails(attempt(rep,'first',good,valid));
 await assertFails(setDoc(ledger(finance),valid));
 await assertFails(setDoc(claim(finance,'first'),good,{merge:true}));
 await assertFails(attempt(finance,'first',approval(6,1,25000000),data('first',6,1,6,1,25000000,'','old')));
 await assertFails(attempt(finance,'first',approval(6,1,25200000),data('first',6,1,6,1,25200000,'','new')));
 await assertSucceeds(attempt(finance,'first',good,valid));
 await assertFails(attempt(finance,'first',good,valid));
 await assertFails(attempt(finance,'second',approval(2,0,8400000),data('second',8,1,2,0,8400000,'new','old')));
 await assertSucceeds(attempt(finance,'second',approval(2,0,6200000),data('second',8,1,2,0,6200000,'old','old')));
 await assertSucceeds(attempt(finance,'third',approval(0,1,0),data('third',8,2,0,1,0,'old','old')));
 const l=(await getDoc(ledger(finance))).data();assert.equal(l.paid,8);assert.equal(l.bonus,2);
 console.log('PASS: finance pricing proof enforces latest price, tier boundary, exhausted units, zero-valued bonus, scoped prices and atomic approval.');
}finally{await env.cleanup();}
