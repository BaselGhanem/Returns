import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {packReturnsCatalog} from '../staging/returns-compact-catalog.mjs';
const id=x=>createHash('sha256').update(String(x)).digest('hex'), p=id('p'), q=id('q');
function example(n) {
 const as=[{id:p,data:{repKey:'rep-1',supervisorKey:'sup-1',enabled:true}},{id:q,data:{repKey:'rep-2',supervisorKey:'sup-2',enabled:true}}];
 const stocks=[],prices=[];
 for(let i=0;i<n;i++){
  const a=as[i%2],hash=id(i);
  stocks.push({id:hash,data:{pharmacyId:a.id,repKey:a.data.repKey,approved:true,productName:'Product',batch:String(i).padStart(5,'0'),totalPurchased:3}});
  prices.push({id:hash,data:{pharmacyId:a.id,published:true,scale:1e6,paidCapacity:2,bonusCapacity:1},tiers:[{id:'tier-0',data:{start:0,end:2,prefixMicros:0,unitMicros:1250500}}]});
 }
 return {ready:true,missingRoles:[],holds:[],count:{pharmacies:as.length,batches:n},plan:{assignments:as,balances:stocks,prices}};
}
const sample=example(130), out=packReturnsCatalog(sample);
assert.equal(out.count.batches,130);assert.equal(out.count.documents,10);assert.equal(out.stockPages.length,4);
const seen=[];
for(const [i,x] of out.stockPages.entries()){
 const f=out.financePages[i];assert.equal(f.id,x.id);assert.equal(f.data.pharmacyId,x.data.pharmacyId);
 assert.deepEqual(Object.keys(f.data.entries),Object.keys(x.data.entries));
 assert.ok(Object.keys(x.data.entries).length<=64);
 for(const [k,v] of Object.entries(x.data.entries)){
  assert.equal(v.batch,sample.plan.balances.find(a=>a.id===k).data.batch);
  assert.ok(!('tiers' in v));
  assert.deepEqual(f.data.entries[k].tiers,[[0,2,0,1250500]]);
  const stock=sample.plan.balances.find(a=>a.id===k);
  assert.equal(stock.data.repKey,x.data.repKey);
  seen.push(k);
 }
}
assert.equal(new Set(seen).size,130);
sample.plan.prices.reverse();sample.plan.balances.reverse();sample.plan.assignments.reverse();
assert.deepEqual(packReturnsCatalog(sample),out);
assert.ok(packReturnsCatalog(sample,{maxBytes:1024}).count.documents>out.count.documents);
assert.throws(()=>packReturnsCatalog({...sample,ready:false}),/preflight-not-ready/);
sample.plan.balances[0].data.repKey='wrong';assert.throws(()=>packReturnsCatalog(sample),/stock-scope-mismatch/);
sample.plan.balances[0].data.repKey='rep-2';sample.plan.prices[0].tiers[0].data.prefixMicros=3;assert.throws(()=>packReturnsCatalog(sample),/invalid-price-tier/);
console.log('PASS: compact catalog keeps balances and exact finance tiers, isolates pharmacies, obeys byte limits and rejects invalid access inputs.');
