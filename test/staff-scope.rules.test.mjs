import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
const env=await initializeTestEnvironment({projectId:'demo-returns',firestore:{rules:fs.readFileSync('firestore.staff-staging.rules','utf8')}});
const auth=(uid,email,provider='google.com',verified=true)=>env.authenticatedContext(uid,{email,email_verified:verified,firebase:{sign_in_provider:provider}}).firestore();
const user=(db,email)=>doc(db,'returns_access',email);
const profile=(role,extras={})=>({displayName:'Synthetic Name',role,active:true,owner:false,updatedAt:serverTimestamp(),...extras});
try {
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async c=>{
  const db=c.firestore();
  await setDoc(user(db,'owner@example.test'),profile('admin',{owner:true}));
  await setDoc(doc(db,'returns_pharmacies','fixture'),{repKey:'rep-a',supervisorKey:'lead-a'});
  await setDoc(doc(db,'returns_sales_chunks','fixture'),{repKey:'rep-a',records:[{batch:'B1'}]});
 });
 const owner=auth('owner','owner@example.test'), rep=auth('rep-uid','rep@example.test'), rival=auth('rival-uid','rep@example.test');
 await assertFails(setDoc(user(owner,'rep@example.test'),profile('representative')));
 await assertFails(setDoc(user(owner,'rep@example.test'),profile('representative',{scopeKey:'rep-a',boundUid:'forged'})));
 await assertSucceeds(setDoc(user(owner,'rep@example.test'),profile('representative',{scopeKey:'rep-a'})));
 await assertFails(updateDoc(user(auth('rep-uid','rep@example.test','password'),'rep@example.test'),{boundUid:'rep-uid'}));
 await assertFails(updateDoc(user(auth('rep-uid','rep@example.test','google.com',false),'rep@example.test'),{boundUid:'rep-uid'}));
 await assertFails(updateDoc(user(rep,'rep@example.test'),{boundUid:'stolen'}));
 await assertFails(updateDoc(user(rep,'rep@example.test'),{boundUid:'rep-uid',scopeKey:'other'}));
 await assertSucceeds(updateDoc(user(rep,'rep@example.test'),{boundUid:'rep-uid'}));
 await assertFails(updateDoc(user(rival,'rep@example.test'),{boundUid:'rival-uid'}));
 await assertFails(getDoc(user(rep,'owner@example.test')));
 await assertFails(getDocs(collection(rep,'returns_access')));
 await assertFails(getDoc(doc(rep,'returns_pharmacies','fixture')));
 await assertFails(getDoc(doc(rep,'returns_sales_chunks','fixture')));
 await assertFails(setDoc(doc(rep,'returns_requests','fixture'),{status:'pending_returns_manager'}));
 await assertFails(setDoc(user(owner,'rep@example.test'),profile('representative',{scopeKey:'rep-a',boundUid:'changed'})));
 await assertSucceeds(setDoc(user(owner,'rep@example.test'),profile('representative',{scopeKey:'rep-a',boundUid:'rep-uid',active:false})));
 assert.equal((await getDoc(user(owner,'rep@example.test'))).data().active,false);
 console.log('PASS: scoped assignment; Google UID pinning; no privilege escalation; disabled state; operational collections closed.');
} finally {await env.cleanup();}
