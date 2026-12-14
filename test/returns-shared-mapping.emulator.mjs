import {readFile} from 'node:fs/promises';import {test} from 'node:test';import assert from 'node:assert/strict';
import {initializeTestEnvironment,assertSucceeds,assertFails} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDoc,getDocs,collection,deleteDoc,serverTimestamp,Timestamp} from 'firebase/firestore';
test('shared mapping: only admins can read/save, revision cannot be skipped, no deletion',async()=>{
 const rules=await readFile('firestore.shared-mapping.candidate.rules','utf8'), env=await initializeTestEnvironment({projectId:'demo-returns-shared-mapping',firestore:{rules}});
 try{
   await env.withSecurityRulesDisabled(async c=>{
    const db=c.firestore();
    for(const [email,role] of [['a@example.test','admin'],['b@example.test','admin'],['r@example.test','representative']])
      await setDoc(doc(db,'returns_access',email),{active:true,role,displayName:role,owner:false,updatedAt:Timestamp.now()});
   });
   const db=(email,verified=true)=>env.authenticatedContext(email.split('@')[0],{email,email_verified:verified,firebase:{sign_in_provider:'google.com'}}).firestore();
   const a=db('a@example.test'), b=db('b@example.test'), r=db('r@example.test'), dirty=db('a@example.test',false);
   const ref=x=>doc(x,'returns_settings','sales_mapping');
   const payload=(email,revision,supervisor)=>({schemaVersion:1,pairsJson:JSON.stringify([['Name',supervisor]]),count:1,revision,updatedBy:email,updatedAt:serverTimestamp()});
   assert.equal((await assertSucceeds(getDoc(ref(a)))).exists(),false);
   await assertFails(setDoc(ref(r),payload('r@example.test',1,'Lead')));
   await assertSucceeds(setDoc(ref(a),payload('a@example.test',1,'Lead')));
   assert.equal((await assertSucceeds(getDoc(ref(b)))).data().revision,1);
   await assertFails(getDoc(ref(r)));await assertFails(getDoc(ref(dirty)));await assertFails(getDocs(collection(a,'returns_settings')));
   await assertFails(setDoc(ref(b),payload('b@example.test',1,'New Lead')));
   await assertFails(setDoc(ref(b),payload('b@example.test',3,'New Lead')));
   await assertSucceeds(setDoc(ref(b),payload('b@example.test',2,'New Lead')));
   assert.equal((await getDoc(ref(a))).data().pairsJson,'[["Name","New Lead"]]');
   await assertFails(deleteDoc(ref(a)));
   await assertFails(setDoc(doc(a,'returns_settings','other'),payload('a@example.test',1,'Lead')));
 }finally{await env.cleanup();}
});
