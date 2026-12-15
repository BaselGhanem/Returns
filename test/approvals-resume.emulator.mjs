import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,getDoc,setDoc,updateDoc,serverTimestamp,Timestamp} from 'firebase/firestore';
const req='trial_'+'d'.repeat(32);
const email=uid=>uid+'@example.test';
const previous={enabled:true,expiresAt:Timestamp.fromMillis(1000),updatedAt:Timestamp.fromMillis(1000),requestId:req,generation:'g',pharmacyId:'p',balanceId:'b',actors:{representative:'rep'}};
const roles={rep:'representative',orders:'returns_manager',sup:'supervisor',market:'market_manager',finance:'finance',admin:'admin'};
const actors={representative:'rep',returns_manager:'orders',supervisor:'sup',market_manager:'market',finance:'finance'};
test('role proof is own-account only; admin can verify one request and resume its scope only once',async()=>{
 const rules=await readFile('firestore.returns-approvals-resume.candidate.rules','utf8');
 const env=await initializeTestEnvironment({projectId:'demo-returns-approvals',firestore:{rules}});
 try{
  await env.withSecurityRulesDisabled(async context=>{
   const d=context.firestore();
   for(const [uid,role] of Object.entries(roles))await setDoc(doc(d,'returns_access',email(uid)),{active:true,role,displayName:uid,owner:false});
   await setDoc(doc(d,'returns_workflow_control','single_trial'),previous);
   await setDoc(doc(d,'returns_pilot_control','active'),{generation:'g'});
   await setDoc(doc(d,'spark_return_requests',req),{status:'pending_returns_manager'});
  });
  const user=(uid)=>env.authenticatedContext(uid,{email:email(uid),email_verified:true,firebase:{sign_in_provider:'google.com'}}).firestore();
  const manager=user('orders'), owner=user('admin'), rep=user('rep'), fin=user('finance');
  const proof=(db,uid)=>doc(db,'returns_approval_identities',email(uid));
  const gate=db=>doc(db,'returns_workflow_control','single_trial');
  const newGate=(overrides={})=>({actors,updatedAt:serverTimestamp(),approvalResumeAt:serverTimestamp(),expiresAt:Timestamp.fromMillis(Date.now()+120000),...overrides});
  await assertFails(setDoc(proof(rep,'orders'),{uid:'orders',role:'returns_manager',confirmedAt:serverTimestamp()}));
  await assertFails(setDoc(proof(manager,'orders'),{uid:'finance',role:'returns_manager',confirmedAt:serverTimestamp()}));
  await assertFails(setDoc(proof(manager,'orders'),{uid:'orders',role:'finance',confirmedAt:serverTimestamp()}));
  await assertSucceeds(setDoc(proof(manager,'orders'),{uid:'orders',role:'returns_manager',confirmedAt:serverTimestamp()}));
  await assertFails(getDoc(proof(fin,'orders')));
  assert.equal((await assertSucceeds(getDoc(proof(owner,'orders')))).data().uid,'orders');
  assert.equal((await assertSucceeds(getDoc(doc(owner,'spark_return_requests',req)))).data().status,'pending_returns_manager');
  await assertFails(getDoc(doc(owner,'spark_return_requests','unrelated')));
  await assertFails(updateDoc(gate(manager),newGate()));
  await assertFails(updateDoc(gate(owner),newGate({pharmacyId:'other'})));
  await assertFails(updateDoc(gate(owner),newGate({actors:{...actors,finance:'orders'}})));
  await assertFails(updateDoc(gate(owner),newGate({expiresAt:Timestamp.fromMillis(Date.now()+2*3600000)})));
  await assertSucceeds(updateDoc(gate(owner),newGate()));
  const after=(await getDoc(gate(owner))).data();
  assert.equal(after.requestId,req);assert.equal(after.pharmacyId,previous.pharmacyId);
  await assertFails(updateDoc(gate(owner),newGate()));
  await env.withSecurityRulesDisabled(async context=>{await updateDoc(gate(context.firestore()),{expiresAt:Timestamp.fromMillis(1000)});});
  await assertFails(updateDoc(gate(owner),newGate()));
 }finally{await env.cleanup();}
});
