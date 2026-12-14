import assert from 'node:assert/strict';
import fs from 'node:fs';
import {initializeTestEnvironment} from '@firebase/rules-unit-testing';
import {doc,getDoc,setDoc} from 'firebase/firestore';
import {finalizeBatchFinance} from '../staging/batch-finance.mjs';
const env=await initializeTestEnvironment({projectId:'demo-returns',firestore:{rules:fs.readFileSync('firestore.staff-staging.rules','utf8')}});
const finance={uid:'f1',email:'f@example.test',provider:'google.com',emailVerified:true};
const key={pharmacyCode:'001',itemName:'Item Z',batch:'B1'};
const r=(saleId,saleDate,unitPrice,paid,bonus=0)=>({...key,saleId,saleDate,unitPrice,paid,bonus});
try{
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async c=>{
  const db=c.firestore(), ref=id=>doc(db,'stage_batch_claims',id);
  const set=(id,quantity)=>setDoc(ref(id),{status:'pending_finance',revision:4,pharmacyCode:'001',lines:[{purchaseId:'z',itemName:'Item Z',batch:'B1',quantity}]});
  await setDoc(doc(db,'returns_access',finance.email),{role:'finance',active:true,boundUid:finance.uid});
  await setDoc(doc(db,'stage_finance_price_sources','z'),{...key,sales:[r('old','2022-01-01','2.00',3,2),r('new','2022-12-01','3.50',5,0)]});
  await Promise.all([set('first',6),set('second',3),set('outside',3)]);
  const act=(id,paid,bonus,actor=finance)=>finalizeBatchFinance(db,actor,{requestId:id,revision:4,splits:[{paid,bonus}]});
  await assert.rejects(()=>act('first',3,0),{code:'invalid-split'});
  await assert.rejects(()=>act('outside',3,0,{...finance,uid:'other'}),{code:'unauthorized'});
  const x=await act('first',6,0);assert.equal(x.total,'19.5');assert.equal(x.status,'approved_for_export');
  assert.deepEqual((await getDoc(ref('first'))).data().finance.lines[0].allocations.map(a=>[a.saleId,a.paid]),[['new',5],['old',1]]);
  await assert.rejects(()=>act('first',6,0),{code:'stale-request'});
  const y=await act('second',2,1);assert.equal(y.total,'4');
  await assert.rejects(()=>act('outside',3,0),{code:'quantity-exceeds-available-split'});
  assert.equal((await getDoc(ref('outside'))).data().status,'pending_finance');
  assert.equal((await getDoc(ref('second'))).data().finance.lines[0].allocations[0].bonus,1);
 });
 console.log('PASS: finance authorization, latest-first allocation, bonus zero value, residual sale quantity and approval committed together.');
}finally{await env.cleanup();}
