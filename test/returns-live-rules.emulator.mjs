import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,getDoc,setDoc,updateDoc,writeBatch,serverTimestamp,Timestamp} from 'firebase/firestore';
const gen='a'.repeat(64), pharmacy='b'.repeat(64), balance='c'.repeat(64), otherBalance='e'.repeat(64);
const req='trial_'+'d'.repeat(32), another='trial_'+'e'.repeat(32);
const actors={representative:'rep',returns_manager:'returns',supervisor:'supervisor',market_manager:'market',finance:'finance'};
const access=(role)=>({displayName:role,role,owner:false,active:true,updatedAt:Timestamp.now()});
const rep={repKey:'rep-scope',repUid:'rep',supervisorKey:'lead-scope',pilotGeneration:gen,enabled:true};
const stock={pharmacyId:pharmacy,totalPurchased:3,approved:true,repKey:rep.repKey,repUid:rep.repUid,pilotGeneration:gen};
const exportRow={pharmacyId:pharmacy,balanceId:balance,pharmacyCode:'001',pharmacyName:'Example pharmacy',productName:'Item',productKey:'item',batch:'007'};
const email=id=>id+'@example.test';
const claims=(db,id=req)=>doc(db,'spark_return_requests',id);
const gateRef=db=>doc(db,'returns_workflow_control','single_trial');
const ledger=db=>doc(db,'spark_batch_ledger',balance);
const finLedger=db=>doc(db,'spark_finance_ledger',balance);
const now=()=>serverTimestamp();
function draft(db,{id=req,balanceId=balance,quantity=2,returnType='expired',note='test'}={}){
 const b=writeBatch(db);
 b.set(claims(db,id),{pharmacyId:pharmacy,repUid:'rep',repKey:rep.repKey,supervisorKey:rep.supervisorKey,lines:[{balanceId,quantity}],
  status:'pending_returns_manager',revision:0,reason:'',returnType,note,createdAt:now(),updatedAt:now()});
 b.set(doc(db,'spark_batch_ledger',balanceId),{reserved:quantity,lastRequest:id,lastSlot:0,lastQuantity:quantity,updatedAt:now()});
 return b.commit();
}
test('single trial rules: pause, one atomic request, scoped approvals and price proof',async()=>{
 const rules=await readFile('firestore.returns-single-trial.candidate.rules','utf8');
 const env=await initializeTestEnvironment({projectId:'demo-returns-single-trial',firestore:{rules}});
 try{
  const db=id=>env.authenticatedContext(id,{email:email(id),email_verified:true,firebase:{sign_in_provider:'google.com'}}).firestore();
  const repDb=db('rep'), admin=db('admin'), finance=db('finance'), supervisor=db('supervisor'), market=db('market'), returns=db('returns');
  await env.withSecurityRulesDisabled(async c=>{
   const d=c.firestore(), writes=writeBatch(d), set=(path,v)=>writes.set(doc(d,...path),v);
   for(const [role,id] of Object.entries(actors))set(['returns_access',email(id)],access(role));
   set(['returns_access',email('admin')],access('admin'));
   set(['returns_access',email('stray')],access('representative'));
   set(['returns_pilot_control','active'],{generation:gen,pharmacyIds:[pharmacy],updatedAt:Timestamp.now()});
   set(['returns_pilot_generations',gen],{sealed:true,email:email('rep'),uid:'rep',repKey:rep.repKey,pharmacyIds:[pharmacy]});
   set(['returns_pilot_generations',gen,'pharmacies',pharmacy],{pharmacyCode:'001',pharmacyName:'Example pharmacy',rowsJson:'[]'});
   await writes.commit();
  });
  await assertSucceeds(getDoc(doc(repDb,'returns_pilot_generations',gen,'pharmacies',pharmacy)));
  await assertFails(getDoc(doc(repDb,'returns_sales_chunks','some-sale')));
  await assertFails(draft(repDb));
  const seed=(path,row)=>assertSucceeds(setDoc(doc(admin,...path),row));
  await seed(['spark_pharmacy_assignments',pharmacy],rep);
  await seed(['spark_batch_balances',balance],stock);
  await seed(['spark_batch_balances',otherBalance],stock);
  await seed(['spark_finance_prices',balance],{paidCapacity:3,bonusCapacity:0,scale:1000000,published:true,pharmacyId:pharmacy});
  await seed(['spark_finance_prices',balance,'tiers','t0'],{start:0,end:3,prefixMicros:0,unitMicros:1500000});
  await seed(['spark_finance_prices',otherBalance],{paidCapacity:3,bonusCapacity:0,scale:1000000,published:true,pharmacyId:pharmacy});
  await seed(['returns_workflow_exports',req],{...exportRow,createdAt:now()});
  await seed(['returns_pilot_seed_receipts',gen],{generation:gen,total:7,verifiedAt:now()});
  await assertFails(setDoc(doc(admin,'spark_finance_prices',otherBalance,'tiers','t1'),{start:0,end:1,prefixMicros:0,unitMicros:999}));
  const gate={enabled:true,expiresAt:Timestamp.fromMillis(Date.now()+3600000),updatedAt:now(),requestId:req,generation:gen,pharmacyId:pharmacy,balanceId:balance,actors};
  await assertFails(setDoc(gateRef(repDb),gate));
  await assertSucceeds(setDoc(gateRef(admin),gate));
  await assertFails(getDoc(gateRef(db('stray'))));
  await assertSucceeds(getDoc(gateRef(repDb)));
  await assertFails(getDoc(doc(finance,'spark_finance_prices',otherBalance)));
  await assertFails(getDoc(doc(repDb,'spark_batch_balances',otherBalance)));
  await assertFails(draft(repDb,{id:another}));
  await assertFails(draft(repDb,{balanceId:otherBalance}));
  await assertFails(draft(repDb,{quantity:4}));
  await assertFails(draft(repDb,{returnType:'unsupported'}));
  await assertFails(draft(db('stray')));
  await assertSucceeds(draft(repDb));
  await assertFails(draft(repDb));
  assert.equal((await getDoc(ledger(repDb))).data().reserved,2);
  const move=(db,status,revision)=>updateDoc(claims(db),{status,revision,reason:'',updatedAt:now()});
  await assertFails(move(market,'pending_finance',1));
  await assertSucceeds(move(returns,'pending_supervisor',1));
  await assertSucceeds(move(supervisor,'pending_market_manager',2));
  await assertSucceeds(move(market,'pending_finance',3));
  const approve=(amount)=>{
   const batch=writeBatch(finance);
   batch.update(claims(finance),{status:'approved_for_export',revision:4,updatedAt:now(),finance:{lines:[{balanceId:balance,paid:2,bonus:0,amountMicros:amount}],amountMicros:amount,scale:1000000}});
   batch.set(finLedger(finance),{paid:2,bonus:0,lastRequest:req,lastSlot:0,lastPaid:2,lastBonus:0,lastAmountMicros:amount,startTier:'',endTier:'t0',updatedAt:now()});
   return batch.commit();
  };
  await assertFails(approve(1));
  await assertSucceeds(approve(3000000));
  await assertSucceeds(getDoc(doc(finance,'returns_workflow_exports',req)));
  await assertFails(getDoc(doc(repDb,'returns_workflow_exports',req)));
  await assertSucceeds(updateDoc(gateRef(admin),{enabled:false,updatedAt:now()}));
  await assertFails(getDoc(claims(finance)));
  await assertSucceeds(getDoc(doc(repDb,'returns_pilot_generations',gen,'pharmacies',pharmacy)));
 }finally{await env.cleanup();}
});
