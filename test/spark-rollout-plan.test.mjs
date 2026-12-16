import assert from 'node:assert/strict';
import {prepareSparkRollout,prepareClosedStockCatalog} from '../staging/spark-rollout-plan.mjs';
const fileHash='a'.repeat(64), id='upload_'+fileHash;
const manifest={id,fileHash,status:'completed',documents:2,completedDocuments:2,records:2};
function chunk(i,repKey='rep-'+i,qty=2,price=2.5){
 const pharmacyCode='00'+i,repPharmacyKey=repKey+'__'+pharmacyCode;
 return {id:'doc-'+i,sourceUploadId:id,sourceFileHash:fileHash,repKey,pharmacyCode,pharmacyName:'صيدلية '+i,repPharmacyKey,records:[{
  saleId:'line-'+i,repKey,pharmacyCode,repPharmacyKey,supervisorKey:'sup-'+i,productName:'Sample',batch:'007',soldQty:qty,bonusQty:1,saleDate:'2026-01-01',unitPrice:price}]};
}
const roles=[['representative','rep-1'],['representative','rep-2'],['supervisor','sup-1'],['supervisor','sup-2'],['returns_manager'],['market_manager'],['finance']]
 .map(([role,scopeKey],i)=>({role,scopeKey,active:true,boundUid:'uid-'+i}));
const args={imports:[manifest],chunks:[chunk(1),chunk(2)],roles};
const p=prepareSparkRollout(args);
assert.equal(p.ready,true);
assert.deepEqual(p.count,{imports:1,sales:2,pharmacies:2,batches:2});
assert.deepEqual(p.plan.balances.map(x=>x.data.totalPurchased),[3,3]);
assert.deepEqual(p.plan.prices.map(x=>x.tiers[0].data.unitMicros),[2500000,2500000]);
const second=prepareSparkRollout({...args,chunks:[chunk(2),chunk(1)]});
assert.deepEqual(second.plan,p.plan);
const changed=prepareSparkRollout({...args,chunks:[chunk(1,'rep-1',3),chunk(2)]});
assert.deepEqual(changed.plan.balances.map(x=>x.id),p.plan.balances.map(x=>x.id));
assert.equal(prepareSparkRollout({...args,roles:roles.slice(0,-1)}).ready,false);
assert.equal(prepareSparkRollout({...args,roles:roles.filter(x=>x.scopeKey!=='rep-1')}).holds[0].reason,'unlinked-representative-or-supervisor');
assert.equal(prepareSparkRollout({...args,chunks:[chunk(1,'rep-1',2,2.1234567),chunk(2)]}).ready,false);
assert.throws(()=>prepareSparkRollout({...args,chunks:[chunk(1)]}),{code:'incomplete-snapshot'});
assert.equal(prepareSparkRollout({imports:[],chunks:[],roles}).ready,false);
console.log('PASS: scoped preflight from two completed pharmacies; exact prices, stable IDs and no writes; blocks incomplete, unlinked or ambiguous inputs.');

const opts={coveredOnly:true};
const partial=prepareSparkRollout({...args,roles:roles.filter(x=>x.scopeKey!=='rep-2')},opts);
assert.equal(partial.ready,true);
assert.equal(partial.excluded.length,1);
assert.equal(partial.excluded[0].pharmacyCode,'002');
assert.equal(partial.plan.assignments.length,1);
assert.ok(partial.plan.balances.every(x=>x.data.repKey==='rep-1'));
assert.equal(partial.plan.prices.length,1);
assert.equal(prepareSparkRollout({...args,roles:roles.filter(x=>x.role!=='representative')},opts).ready,false);
assert.equal(prepareSparkRollout({...args,roles:roles.filter(x=>x.role!=='finance')},opts).ready,false);
assert.equal(prepareSparkRollout({...args,chunks:[chunk(1,'rep-1',2,2.1234567),chunk(2)]},opts).ready,false);
assert.equal(prepareSparkRollout({...args,roles:[...roles,{...roles[0],scopeKey:'rep-3'}]},opts).ready,false);
console.log('PASS: confirmed scope only, no unassigned stock/prices, and pipeline rejects no representative or missing approvals.');

const closed=prepareClosedStockCatalog({...args,roles:[]},['rep-1','sup-1']);
assert.equal(closed.ready,true);
assert.deepEqual(closed.plan.assignments.map(x=>x.data.pharmacyCode),['001']);
assert.equal(closed.plan.balances.length,1);
assert.equal(closed.plan.prices.length,1);
assert.equal(prepareClosedStockCatalog(args,['rep-1','sup-2']).ready,false);
assert.equal(prepareSparkRollout({...args,roles:[]},{coveredOnly:true}).ready,false);
console.log('PASS: stock can be prepared for an approved pair without generating identity authorization.');
