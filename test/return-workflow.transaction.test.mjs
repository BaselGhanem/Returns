import assert from 'node:assert/strict';
import fs from 'node:fs';
import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing';
import {doc,getDoc,getDocs,setDoc,collection} from 'firebase/firestore';
import {submitReturn,transitionReturn} from '../staging/return-workflow.mjs';
const env=await initializeTestEnvironment({projectId:'demo-returns',firestore:{rules:fs.readFileSync('firestore.staff-staging.rules','utf8')}});
const make=(uid,role,scopeKey='')=>({actor:{uid,email:uid+'@example.test',provider:'google.com',emailVerified:true},role,scopeKey});
const rep=make('rep-a','representative','rep-a'),wrongRep=make('rep-b','representative','rep-b');
const lead=make('lead-a','supervisor','lead-a'),wrongLead=make('lead-b','supervisor','lead-b');
const order=make('orders','returns_manager'), market=make('market','market_manager'),finance=make('finance','finance'),report=make('reports','reports');
const sample={batch:'BATCH-001',expiryDate:'2020-01-01',repKey:'rep-a',supervisorKey:'lead-a',paid:10,bonus:3,importStatus:'completed'};
try {
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async context=>{
   const db=context.firestore();
   for(const u of [rep,wrongRep,lead,wrongLead,order,market,finance,report])await setDoc(doc(db,'returns_access',u.actor.email),{active:true,boundUid:u.actor.uid,role:u.role,scopeKey:u.scopeKey});
   const sale=(id,patch={})=>setDoc(doc(db,'stage_workflow_sales',id),{...sample,...patch});
   await Promise.all([sale('sale-1'),sale('sale-2'),sale('sale-3',{importStatus:'uploading'}),sale('sale-4')]);
   const submit=(actor,requestId,saleId,paid,bonus)=>submitReturn(db,actor.actor,{requestId,saleId,paid,bonus});
   const move=(actor,requestId,expectedRevision,action,reason)=>transitionReturn(db,actor.actor,{requestId,expectedRevision,action,reason});
   const allocated=async id=>(await getDoc(doc(db,'stage_workflow_ledger',id))).data();
   const rejected=(fn,msg)=>assert.rejects(fn,{code:msg});
   await rejected(()=>submit(wrongRep,'unscoped','sale-1',1,0),'sale-not-eligible');
   await rejected(()=>submit(rep,'not-complete','sale-3',1,0),'sale-not-eligible');
   await rejected(()=>submit(rep,'bonus-over','sale-1',0,4),'over-limit');
   await rejected(()=>submit(rep,'paid-over','sale-1',11,0),'over-limit');
   const values=[7,6], requests=['one','two'];
   const results=await Promise.allSettled(requests.map((key,i)=>submit(rep,key,'sale-1',values[i],1)));
   assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
   const winner=results.findIndex(x=>x.status==='fulfilled');
   assert.equal(results[1-winner].reason.code,'over-limit');
   const id=requests[winner], paid=values[winner];
   assert.equal((await getDoc(doc(db,'stage_workflow_requests',id))).data().expiryDate,'2020-01-01');
   assert.deepEqual(await allocated('sale-1'),{paid,bonus:1});
   assert.equal((await submit(rep,id,'sale-1',paid,1)).replayed,true);
   await rejected(()=>submit(rep,id,'sale-1',paid-1,1),'request-id-conflict');
   assert.deepEqual(await allocated('sale-1'),{paid,bonus:1});
   await rejected(()=>move(finance,id,0,'approve'),'unauthorized-transition');
   await rejected(()=>move(report,id,0,'approve'),'unauthorized-transition');
   assert.equal((await move(order,id,0,'approve')).status,'pending_supervisor');
   await rejected(()=>move(wrongLead,id,1,'approve'),'unauthorized-transition');
   await rejected(()=>move(lead,id,0,'approve'),'stale-request');
   assert.equal((await move(lead,id,1,'approve')).status,'pending_market_manager');
   assert.equal((await move(market,id,2,'approve')).status,'pending_finance');
   assert.equal((await move(finance,id,3,'approve')).status,'approved_for_export');
   assert.equal((await getDocs(collection(db,'stage_workflow_requests',id,'events'))).size,5);
   assert.deepEqual(await allocated('sale-1'),{paid,bonus:1});

   await submit(rep,'correction','sale-2',4,2);
   await rejected(()=>move(order,'correction',0,'return',''),'reason-required');
   assert.equal((await move(order,'correction',0,'return','Correction')).status,'returned_to_rep');
   assert.deepEqual(await allocated('sale-2'),{paid:4,bonus:2});
   await rejected(()=>move(wrongRep,'correction',1,'resubmit'),'unauthorized-transition');
   assert.equal((await move(rep,'correction',1,'resubmit')).status,'pending_returns_manager');
   assert.equal((await move(order,'correction',2,'reject','Not eligible')).status,'rejected');
   await rejected(()=>move(order,'correction',3,'reject','repeat'),'unauthorized-transition');
   assert.deepEqual(await allocated('sale-2'),{paid:0,bonus:0});
   assert.equal((await submit(rep,'second','sale-2',10,3)).replayed,false);

   // Same rep and same printed batch can correspond to more than one sale line.
   // The ledger follows the immutable sale ID, not the displayed batch text.
   await submit(rep,'independent-line','sale-4',10,3);
   assert.deepEqual(await allocated('sale-4'),{paid:10,bonus:3});
 });
 const client=env.authenticatedContext('rep-a',{email:'rep-a@example.test',email_verified:true,firebase:{sign_in_provider:'google.com'}}).firestore();
 await assertFails(setDoc(doc(client,'stage_workflow_ledger','sale-1'),{paid:0,bonus:0}));
 await assertFails(getDoc(doc(client,'stage_workflow_requests','one')));
 console.log('PASS: concurrent cap, independent paid/bonus limits, idempotency, scoped actor routing, complete approval chain, corrections, rejection release, distinct sale IDs, and client writes blocked');
}finally{await env.cleanup();}
