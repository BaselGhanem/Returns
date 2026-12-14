import test from 'node:test';
import assert from 'node:assert/strict';
import {readPharmacy,readPointer,filterRows,createScopedReader} from '../staging/rep-pilot-view.mjs';
const h=(c)=>c.repeat(64);
const row={productName:'صنف Test',productKey:'صنف test',batch:'AZ-010',totalPurchased:26};
const pharmacy=(rows=[row])=>({pharmacyCode:'001',pharmacyName:'صيدلية تجريبية',rowsJson:JSON.stringify(rows)});
const pointer=()=>({generation:h('a'),pharmacyIds:[h('b')],updatedAt:{}});
test('only the current active generation and approved pharmacy are read',async()=>{
  let active=pointer(),calls=[];
  const read=createScopedReader(async()=>active,async(...args)=>{calls.push(args);return pharmacy();});
  const p=await read();assert.deepEqual(p.pharmacyIds,[h('b')]);assert.equal(calls.length,0);
  await assert.rejects(()=>read(h('c')),/outside-pilot-scope/);
  const result=await read(h('b'));assert.equal(result.rows[0].totalPurchased,26);
  assert.deepEqual(calls,[[h('a'),h('b')]]);
  active={...pointer(),generation:h('d'),pharmacyIds:[h('e')]};
  await assert.rejects(()=>read(h('b')),/outside-pilot-scope/);
  active=null;await assert.rejects(()=>read(h('e')),/invalid-index-pointer/);
  assert.equal(calls.length,1);
});
test('rejects a duplicate or oversized pointer',()=>{
  assert.throws(()=>readPointer({...pointer(),pharmacyIds:[h('b'),h('b')]}),/invalid-index-pointer/);
  assert.throws(()=>readPointer({...pointer(),pharmacyIds:Array.from({length:26},(_,i)=>i.toString(16).padStart(64,'0'))}),/invalid-index-pointer/);
});
test('searches item or batch, never treats a leading-zero pharmacy code as a number',()=>{
  const data=readPharmacy(pharmacy());
  assert.equal(data.code,'001');assert.deepEqual(filterRows(data.rows,'az-010'),[row]);
  assert.deepEqual(filterRows(data.rows,'صنف   test'),[row]);assert.equal(filterRows(data.rows,'17384').length,0);
});
test('fails closed on leaked price fields or duplicate batch rows',()=>{
  assert.throws(()=>readPharmacy({...pharmacy(),price:10}),/invalid-pharmacy/);
  assert.throws(()=>readPharmacy(pharmacy([{...row,unitPrice:10}])),/invalid-pharmacy-record/);
  assert.throws(()=>readPharmacy(pharmacy([row,row])),/duplicate-index-record/);
});
