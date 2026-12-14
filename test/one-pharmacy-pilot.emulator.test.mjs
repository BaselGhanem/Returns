import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {assertFails,assertSucceeds,initializeTestEnvironment} from '@firebase/rules-unit-testing';
import * as f from 'firebase/firestore';
import {preparePilot,stagePilot} from '../staging/spark-pilot-index.mjs';
import {createPilotFirestore} from '../staging/spark-pilot-firestore.mjs';

test('unsealed, wrong-principal and raw reads closed; exact representative can only read price-free projection',async()=>{
 const projectId='demo-returns';
 assert.ok(process.env.FIRESTORE_EMULATOR_HOST,'emulator required');
 const env=await initializeTestEnvironment({projectId,firestore:{rules:await readFile(new URL('../firestore.pilot-only.candidate.rules',import.meta.url),'utf8')}});
 const {doc,setDoc,getDoc,collection,getDocs}=f;
 const hash='a'.repeat(64),id='upload_'+hash;
 const google=(user,email)=>env.authenticatedContext(user,{email,email_verified:true,firebase:{sign_in_provider:'google.com'}}).firestore();
 try {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx=>{
    const db=ctx.firestore();
    await Promise.all([
      setDoc(doc(db,'returns_access','admin@example.test'),{active:true,role:'admin',owner:true}),
      setDoc(doc(db,'returns_access','pilot@example.test'),{active:true,role:'representative',owner:false}),
      setDoc(doc(db,'returns_access','other@example.test'),{active:true,role:'representative',owner:false}),
      setDoc(doc(db,'returns_imports',id),{fileHash:hash,hashAlgorithm:'SHA-256',completedAt:f.Timestamp.now(),documents:1,completedDocuments:1,records:1,status:'completed'}),
      setDoc(doc(db,'returns_sales_chunks','C1'),{
        sourceUploadId:id,sourceFileHash:hash,repPharmacyKey:'R1_P1',pharmacyCode:'P1',pharmacyName:'Synthetic',repKey:'R1',
        records:[{repPharmacyKey:'R1_P1',pharmacyCode:'P1',repKey:'R1',supervisorKey:'S1',productName:'Synthetic Item',batch:'B1',saleId:'synthetic',soldQty:2,bonusQty:1,unitPrice:987}]
      })
    ]);
  });
  const admin=google('admin-uid','admin@example.test'), pilot=google('pilot-uid','pilot@example.test');
  const other=google('other-uid','other@example.test'),wrongUid=google('wrong-uid','pilot@example.test');
  const nextHash='c'.repeat(64),nextId='upload_'+nextHash, ts=f.serverTimestamp;
  const m=doc(admin,'returns_imports',nextId);
  const p=doc(admin,'returns_pharmacies','regression-test');
  const q=doc(admin,'returns_sales_chunks','regression-test');
  await assertSucceeds(setDoc(m,{fileHash:nextHash,hashAlgorithm:'SHA-256',fileName:'synthetic.xlsx',records:1,pharmacies:1,documents:1,startedAt:ts(),updatedAt:ts(),status:'uploading'}));
  await assertSucceeds(setDoc(q,{id:'regression-test',sourceUploadId:nextId,sourceFileHash:nextHash,repPharmacyKey:'R2_P2',records:[{synthetic:true}],createdAt:ts(),updatedAt:ts()}));
  await assertSucceeds(setDoc(p,{repPharmacyKey:'R2_P2',updatedAt:ts()}));
  await assertSucceeds(f.updateDoc(m,{status:'completed',updatedAt:ts(),completedDocuments:1,completedAt:ts()}));
  await assertFails(getDoc(doc(pilot,'returns_imports',nextId)));
  await assertFails(getDoc(doc(pilot,'returns_pharmacies','regression-test')));
  await assertFails(setDoc(doc(pilot,'returns_requests','regression-test'),{synthetic:true}));
  const store=createPilotFirestore(admin,f);
  await assertFails(setDoc(doc(admin,'returns_pilot_generations','d'.repeat(64)),{email:'pilot@example.test',uid:'pilot-uid',repKey:'R1',importIds:[id],pharmacyIds:['a'.repeat(64),'b'.repeat(64)],sealed:false,createdAt:ts()}));
  const plan=await preparePilot({importIds:[id],pharmacyCodes:['P1'],repKey:'R1',email:'pilot@example.test',uid:'pilot-uid',maxSourceReads:3},store);
  const path=['returns_pilot_generations',plan.generation,'pharmacies',plan.rows[0].id];
  await stagePilot(plan,store,{maxWrites:1});
  await assertFails(getDoc(doc(pilot,...path)));
  await assert.rejects(store.activate(plan,{confirmPilotOnly:true,expectedActiveGeneration:null}),/not-sealed/);
  assert.equal((await stagePilot(plan,store)).ready,true);
  await assertFails(getDoc(doc(pilot,...path)));
  await store.activate(plan,{confirmPilotOnly:true,expectedActiveGeneration:null});
  const result=await assertSucceeds(getDoc(doc(pilot,...path)));
  assert.ok(!JSON.stringify(result.data()).includes('987'));
  assert.equal(JSON.parse(result.data().rowsJson)[0].totalPurchased,3);
  await assertFails(getDoc(doc(wrongUid,...path)));
  await assertFails(getDoc(doc(other,...path)));
  await assertFails(getDocs(collection(pilot,...path.slice(0,-1))));
  await assertFails(getDoc(doc(pilot,'returns_sales_chunks','C1')));
  await assertFails(setDoc(doc(pilot,...path),{...result.data()}));
  await store.disable(plan.generation);
  await assertFails(getDoc(doc(pilot,...path)));
 }finally{await env.cleanup();}
});