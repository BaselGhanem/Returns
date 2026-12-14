import fs from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {collection,doc,getDoc,getDocs,limit,query,setDoc} from 'firebase/firestore';
const env=await initializeTestEnvironment({projectId:'demo-returns',firestore:{rules:fs.readFileSync('firestore.pilot-views.rules','utf8')}});
const bind=(uid,email,provider='google.com')=>env.authenticatedContext(uid,{email,email_verified:true,firebase:{sign_in_provider:provider}}).firestore();
const row=(db,id)=>doc(db,'stage_staff_inbox',id,'rows','sample');
try{
 await env.withSecurityRulesDisabled(async c=>{const db=c.firestore();await setDoc(doc(db,'returns_access','a@example.test'),{active:true,role:'representative',boundUid:'a',scopeKey:'a'});await setDoc(doc(db,'returns_access','b@example.test'),{active:false,role:'representative',boundUid:'b',scopeKey:'b'});for(const id of ['a','b'])await setDoc(row(db,id),{status:'pending_returns_manager'});});
 const a=bind('a','a@example.test'),b=bind('b','b@example.test'),wrong=bind('wrong','a@example.test'),password=bind('a','a@example.test','password');
 const rows=collection(a,'stage_staff_inbox','a','rows');
 await assertSucceeds(getDoc(row(a,'a')));
 await assertSucceeds(getDocs(query(rows,limit(75))));
 await assertFails(getDocs(rows));await assertFails(getDocs(query(rows,limit(76))));
 await assertFails(getDoc(row(a,'b')));await assertFails(getDoc(row(b,'b')));await assertFails(getDoc(row(wrong,'a')));await assertFails(getDoc(row(password,'a')));
 await assertFails(setDoc(row(a,'a'),{status:'approved_for_export'}));
 console.log('PASS: owned paginated inbox only; cross-account, disabled, unverified providers, and direct approvals denied.');
}finally{await env.cleanup();}
