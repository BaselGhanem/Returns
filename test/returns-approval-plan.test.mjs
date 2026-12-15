import test from 'node:test';
import assert from 'node:assert/strict';
import {APPROVAL_ROLES,planApprovalBinding} from '../staging/returns-approval-plan.mjs';
const keys=APPROVAL_ROLES.map(([key])=>key);
const state=()=>({gate:{enabled:true,generation:'g',actors:{representative:'rep'},expiresAt:{toMillis:()=>1000}},
 scope:{enabled:true,pilotGeneration:'g',repUid:'rep',supervisorKey:'same lead'},activeGeneration:'g',now:2000,
 profiles:Object.fromEntries(keys.map(role=>[role,{role,active:true,displayName:role==='supervisor'?'Same Lead':role}])),
 proofs:Object.fromEntries(keys.map(role=>[role,{role,uid:role}]))});
test('bind four verified roles to the expired scoped trial without changing the request',()=>{
 const before=state(), expected=Object.fromEntries(keys.map(v=>[v,v]));
 assert.deepEqual(planApprovalBinding(before),{actors:{representative:'rep',...expected},changed:true,expired:true});
 assert.deepEqual(before.gate.actors,{representative:'rep'});
 before.now=999;
 assert.equal(planApprovalBinding(before).expired,false);
});
test('reject missing proof, wrong supervisor, swapped actor, duplicate uid, second resume and changed pharmacy',()=>{
 for(const mutate of [
  x=>delete x.proofs.finance,
  x=>x.profiles.supervisor.displayName='Unrelated',
  x=>x.gate.actors.returns_manager='old uid',
  x=>x.proofs.finance.uid=x.proofs.supervisor.uid,
  x=>x.gate.approvalResumeAt=1001,
  x=>x.activeGeneration='different',
  x=>x.gate.enabled=false
 ]){const x=state();mutate(x);assert.throws(()=>planApprovalBinding(x));}
});
