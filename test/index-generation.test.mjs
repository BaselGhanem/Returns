import assert from 'node:assert/strict';
import fs from 'node:fs';
import {initializeTestEnvironment} from '@firebase/rules-unit-testing';
import {doc,getDoc} from 'firebase/firestore';
import {writeIndexParts,activateIndexGeneration} from '../staging/index-generation.mjs';
const env=await initializeTestEnvironment({projectId:'demo-returns',firestore:{rules:fs.readFileSync('firestore.staff-staging.rules','utf8')}});
const packed=(char)=>({generation:char.repeat(64),expected:{directory:1,rep:121,finance:1},
 directories:[{pharmacyCode:'001',repKey:'R',supervisorKey:'S',repChunkIds:Array.from({length:121},(_,i)=>String(i)),financeChunkIds:['0']}],
 repDocs:Array.from({length:121},(_,i)=>({id:String(i),rows:[{totalPurchased:3}]})),
 financeDocs:[{id:'0',rows:[{saleId:'s1',unitPrice:4.2}]}]});
try{
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async c=>{
  const db=c.firestore(),a=packed('a'),next=packed('b'),active=()=>getDoc(doc(db,'stage_indexes','active'));
  assert.deepEqual(await writeIndexParts(db,a,{maxParts:1}),{processed:1,written:1,total:2});
  await assert.rejects(()=>activateIndexGeneration(db,a),{code:'generation-incomplete'});
  assert.equal((await active()).exists(),false);
  assert.deepEqual(await writeIndexParts(db,a),{processed:2,written:1,total:2});
  assert.equal((await activateIndexGeneration(db,a)).replayed,false);
  assert.equal((await activateIndexGeneration(db,a)).replayed,true);
  await writeIndexParts(db,next,{maxParts:1});
  await assert.rejects(()=>activateIndexGeneration(db,next,{expectedActive:a.generation}),{code:'generation-incomplete'});
  assert.equal((await active()).data().generation,a.generation);
  await writeIndexParts(db,next);
  await assert.rejects(()=>activateIndexGeneration(db,next,{expectedActive:null}),{code:'active-generation-changed'});
  await activateIndexGeneration(db,next,{expectedActive:a.generation});
  assert.equal((await active()).data().generation,next.generation);
  const different=packed('b');different.repDocs[0].rows[0].totalPurchased=99;
  await assert.rejects(()=>writeIndexParts(db,different),{code:'generation-content-conflict'});
 });
 console.log('PASS: resumed indexing; no premature publication; atomic generation flip; stale operator cannot replace active version.');
}finally{await env.cleanup();}
