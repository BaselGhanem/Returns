import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
const env=await initializeTestEnvironment({projectId:'demo-returns',firestore:{rules:fs.readFileSync('firestore.google-access.rules','utf8')}});
let n=0;
async function check(name,p){await p;console.log('PASS',++n,name)}
const access=(db,id)=>doc(db,'returns_access',id);
const sample=(role='admin')=>({displayName:'Test account',owner:false,active:true,role,updatedAt:serverTimestamp()});
const client=(uid,email,provider='google.com',verified=true)=>env.authenticatedContext(uid,{email,email_verified:verified,firebase:{sign_in_provider:provider}}).firestore();
try{
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async c=>{
  const db=c.firestore();
  await setDoc(access(db,'owner@example.test'),{displayName:'Owner',active:true,role:'admin',owner:true});
  await setDoc(access(db,'rep@example.test'),{displayName:'Rep',active:true,role:'representative',owner:false});
  await setDoc(access(db,'inactive@example.test'),{displayName:'Inactive',active:false,role:'admin',owner:false});
  await setDoc(doc(db,'returns_requests','test'),{synthetic:true});
 });
 const owner=client('own','Owner@Example.Test'), rep=client('rep','rep@example.test'), other=client('other','other@example.test'), next=client('next','next@example.test');
 await check('owner can read own record',assertSucceeds(getDoc(access(owner,'owner@example.test'))));
 await check('owner can grant another account admin',assertSucceeds(setDoc(access(owner,'next@example.test'),sample())));
 await check('delegated admin can list accounts',assertSucceeds(getDocs(collection(next,'returns_access'))));
 await check('delegated admin can add staff',assertSucceeds(setDoc(access(next,'staff@example.test'),sample('finance'))));
 await check('delegated admin cannot edit protected owner',assertFails(updateDoc(access(next,'owner@example.test'),{active:false,updatedAt:serverTimestamp()})));
 await check('delegated admin cannot delete protected owner',assertFails(deleteDoc(access(next,'owner@example.test'))));
 await check('representative can read just own record',assertSucceeds(getDoc(access(rep,'rep@example.test'))));
 await check('representative cannot list account directory',assertFails(getDocs(collection(rep,'returns_access'))));
 await check('representative cannot grant a role',assertFails(setDoc(access(rep,'staff2@example.test'),sample('admin'))));
 await check('unknown account gets no allowlisted profile',getDoc(access(other,'other@example.test')).then(s=>assert.equal(s.exists(),false)));
 await check('unverified Google account cannot read profile',assertFails(getDoc(access(client('rep','rep@example.test','google.com',false),'rep@example.test'))));
 await check('password sign-in cannot read profile',assertFails(getDoc(access(client('rep','rep@example.test','password'),'rep@example.test'))));
 await check('inactive admin cannot list directory',assertFails(getDocs(collection(client('inactive','inactive@example.test'),'returns_access'))));
 await check('business records remain closed in access pilot',assertFails(getDoc(doc(owner,'returns_requests','test'))));
 await check('anonymous account cannot read account data',assertFails(getDoc(access(env.unauthenticatedContext().firestore(),'owner@example.test'))));
}finally{await env.cleanup();}
