import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {collection,doc,getDoc,getDocs,setDoc,updateDoc,serverTimestamp,Timestamp} from 'firebase/firestore';
import {prepareTeamIdentity} from '../staging/returns-team-access.mjs';
const email=uid=>uid+'@example.test', projectId='demo-returns-approvals';
const rules=await readFile('firestore.returns-team-access.candidate.rules','utf8');
const profiles={r1:'representative',r2:'representative',s1:'supervisor',m1:'returns_manager',f1:'finance',admin:'admin'};

test('scoped onboarding never opens reservations and retains legacy approvals',async()=>{
 const env=await initializeTestEnvironment({projectId,firestore:{rules}});
 try{
 const as=(uid,opts={})=>env.authenticatedContext(opts.actualUid||uid,{email:email(uid),email_verified:opts.verified??true,firebase:{sign_in_provider:opts.provider??'google.com'}}).firestore();
 const owner=as('admin'),rep=as('r1'),other=as('r2'),manager=as('m1'),finance=as('f1');
 const prof=(db,uid)=>doc(db,'returns_access',email(uid));
 const identity=(db,uid)=>doc(db,'returns_approval_identities',email(uid));
 const team=(db,uid)=>doc(db,'returns_team_scopes',email(uid));
 const data=(role,scopeKey)=>({role,scopeKey,enabled:true,updatedAt:serverTimestamp()});
 const proof=(uid,role)=>({uid,role,confirmedAt:serverTimestamp()});
 const bridge=(db)=>({
 readProfile:async address=>(await getDoc(doc(db,'returns_access',address))).data(),
 readScope:async address=>(await getDoc(doc(db,'returns_team_scopes',address))).data(),
 readProof:async address=>(await getDoc(doc(db,'returns_approval_identities',address))).data(),
 createOwnProof:(address,{uid,role})=>setDoc(doc(db,'returns_approval_identities',address),proof(uid,role))
 });
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async c=>{
  const db=c.firestore();
  for(const [uid,role] of Object.entries(profiles))await setDoc(prof(db,uid),{role,active:true,displayName:uid,owner:false});
  await setDoc(identity(db,'m1'),{role:'returns_manager',uid:'m1',confirmedAt:Timestamp.fromMillis(500)});
 });
 assert.equal((await assertSucceeds(getDoc(identity(manager,'m1')))).data().uid,'m1');
 await assertSucceeds(setDoc(identity(finance,'f1'),proof('f1','finance')));
 await assertFails(setDoc(identity(rep,'r1'),proof('r1','representative')));
 await assertFails(setDoc(team(rep,'r1'),data('representative','r1')));
 await assertFails(setDoc(team(owner,'r1'),data('supervisor','r1')));
 await assertFails(setDoc(team(owner,'r1'),data('representative',' r1 ')));
 await assertSucceeds(setDoc(team(owner,'r1'),data('representative','فريق عمان 1')));
 await assertSucceeds(setDoc(team(owner,'s1'),data('supervisor','عمان')));
 await assertFails(getDoc(team(other,'r1')));
 await assertFails(getDocs(collection(rep,'returns_team_scopes')));
 await assertFails(getDoc(team(as('r1',{provider:'password'}),'r1')));
 await assertFails(setDoc(identity(as('r1',{verified:false}),'r1'),proof('r1','representative')));
 await assertFails(setDoc(identity(rep,'r1'),proof('r2','representative')));
 const args={email:email('r1'),uid:'r1',role:'representative'};
 assert.deepEqual(await prepareTeamIdentity(args,bridge(rep)),{ready:false,reason:'confirm-google-account'});
 const ready=await prepareTeamIdentity(args,bridge(rep),{confirm:true});
 assert.equal(ready.ready,true);assert.equal(ready.profile.scopeKey,'فريق عمان 1');
 assert.equal((await prepareTeamIdentity({...args,uid:'copy'},bridge(as('r1',{actualUid:'copy'})))).reason,'google-identity-mismatch');
 await assertFails(setDoc(identity(rep,'r1'),proof('r1','representative')));
 await assertFails(setDoc(doc(rep,'spark_return_requests','test-new-request'),{status:'pending_returns_manager'}));
 await assertFails(setDoc(doc(rep,'spark_batch_ledger','test-batch'),{reserved:100}));
 await assertSucceeds(updateDoc(team(owner,'r1'),{enabled:false,updatedAt:serverTimestamp()}));
 assert.equal((await prepareTeamIdentity(args,bridge(rep))).reason,'missing-approved-scope');
 await assertSucceeds(updateDoc(prof(owner,'r1'),{active:false,updatedAt:serverTimestamp()}));
 assert.equal((await prepareTeamIdentity(args,bridge(rep))).reason,'inactive-or-changed-role');
 await assertFails(getDoc(team(rep,'r1')));
 }finally{await env.cleanup();}
});
