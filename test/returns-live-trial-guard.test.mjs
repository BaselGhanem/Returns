import {test} from 'node:test';
import assert from 'node:assert/strict';
import {launchSingleTrial} from '../staging/returns-live-guard.mjs';
import {createLiveTransactions} from '../staging/returns-live-transactions.mjs';
const generation='a'.repeat(64),pharmacyId='b'.repeat(64),balanceId='c'.repeat(64),requestId='trial_'+'d'.repeat(32);
function fixture(){
 let actor={uid:'rep-uid',email:'trial@example.test',role:'representative'},current='rep-uid';
 let gate={enabled:true,actors:{representative:'rep-uid'},generation,pharmacyId,balanceId,requestId,expiresAt:{toMillis:()=>2000}};
 return {args:{readActor:async()=>actor,readGate:async()=>gate,currentUid:()=>current,now:()=>1000},setGate:x=>gate=x,setActor:x=>actor=x,setUID:x=>current=x,get gate(){return gate;}};
}
test('allows only the exact active unexpired identity, pharmacy, batch, and stable request',async()=>{
 const f=fixture(),s=await launchSingleTrial(f.args);
 assert.equal(s.binding.pharmacyId,pharmacyId);assert.equal(s.binding.requestId,requestId);
 f.setGate({...f.gate,requestId:'trial_'+'e'.repeat(32)});
 await assert.rejects(s.recheck(),{code:'trial-scope-changed'});
});
test('missing gate, revocation, expiration and account switch fail closed',async()=>{
 for(const change of [
  f=>f.setGate(null),f=>f.setGate({...f.gate,enabled:false}),
  f=>f.setGate({...f.gate,expiresAt:{toMillis:()=>900}}),
  f=>f.setUID('other'),f=>f.setActor({uid:'rep-uid',role:'finance',email:'trial@example.test'})
 ]){const f=fixture(),s=await launchSingleTrial(f.args);change(f);await assert.rejects(s.recheck());}
});
test('the live transport never sends above-cap, other-batch, other-id or multi-batch writes',async()=>{
 const f=fixture(),s=await launchSingleTrial(f.args);
 const db={app:{options:{projectId:'dad-returns'}}};
 const rows=new Map([
  ['spark_pharmacy_assignments/'+pharmacyId,{enabled:true,repKey:'rep',supervisorKey:'lead',pilotGeneration:generation}],
  ['spark_batch_balances/'+balanceId,{approved:true,pharmacyId,totalPurchased:3}],
  ['spark_batch_ledger/'+balanceId,{reserved:2}]
 ]);
 const commits=[];
 const sdk={doc:(_,c,id)=>c+'/'+id,serverTimestamp:()=>0,runTransaction:async(_,callback)=>{
  const writes=[];await callback({get:async k=>({data:()=>rows.get(k)}),set:(key,data)=>writes.push({key,data})});
  commits.push(writes);
 }};
 const client=createLiveTransactions({db,sdk,recheck:s.recheck});
 const go=(opt={})=>client.submitSparkReturn(db,'rep-uid',{requestId,pharmacyId,lines:[{balanceId,quantity:1}],returnType:'expired',note:'pilot',...opt});
 await assert.rejects(go({requestId:'different'}),{code:'outside-live-trial'});
 await assert.rejects(go({lines:[{balanceId:'other',quantity:1}]}),{code:'invalid-input'});
 await assert.rejects(go({lines:[{balanceId,quantity:1},{balanceId,quantity:1}]}),{code:'invalid-input'});
 await assert.rejects(go({lines:[{balanceId,quantity:2}]}),{code:'quantity-exceeds-remaining'});
 assert.equal(commits.length,0);
 await go();assert.equal(commits.length,1);assert.equal(commits[0].length,2);
 assert.equal(commits[0][0].data.returnType,'expired');assert.equal(commits[0][1].data.reserved,3);
});
