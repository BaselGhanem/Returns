import assert from 'node:assert/strict';
import {makeCatalogProvision,provisionCatalogPage} from '../staging/returns-team-catalog-provision.mjs';
const ready={ready:true,holds:[],missingRoles:[],count:{imports:1,sales:100,pharmacies:1,batches:1},plan:{
 assignments:[{id:'a',data:{enabled:true,repKey:'r',supervisorKey:'s',pharmacyCode:'001'}}],
 balances:[{id:'b',data:{pharmacyId:'a',totalPurchased:4,approved:true}}],
 prices:[{id:'b',data:{pharmacyId:'a',paidCapacity:3,bonusCapacity:1},tiers:[{id:'tier-0',data:{start:0,end:3,prefixMicros:0,unitMicros:50}}]}]}};
const revision=[{id:'upload_'+'a'.repeat(64),documents:2,records:100}];
const plan=makeCatalogProvision(ready,revision), found=new Map();
let condition={teamGateClosed:true,sourcesUnchanged:true,legacyReservations:0,legacyFinanceEntries:0,teamReservations:0,teamFinanceEntries:0};
const store={transaction:fn=>fn({readPreconditions:async()=>condition,readCatalog:async path=>found.get(path.join('/')),createExclusive:(path,data)=>{
 const full=path.join('/'); assert.ok(!found.has(full));found.set(full,data);
}})};
assert.equal(plan.writes.length,4);
assert.equal(makeCatalogProvision(ready,revision).revision,plan.revision);
assert.throws(()=>makeCatalogProvision({...ready,ready:false},revision),/catalog-preflight-not-ready/);
condition.legacyReservations=1;
await assert.rejects(provisionCatalogPage(plan,store),/existing-ledger-needs-reconciliation/);
assert.equal(found.size,0);condition.legacyReservations=0;
condition.sourcesUnchanged=false;
await assert.rejects(provisionCatalogPage(plan,store),/catalog-source-or-gate-changed/);
condition.sourcesUnchanged=true;
const p=await provisionCatalogPage(plan,store,{limit:2});
assert.equal(p.created,2);assert.equal(p.next,2);
const repeat=await provisionCatalogPage(plan,store,{limit:2});
assert.equal(repeat.created,0);assert.equal(repeat.existing,2);
assert.equal((await provisionCatalogPage(plan,store,{after:2})).next,null);
found.set(plan.writes[0].path.join('/'),{conflict:true});
await assert.rejects(provisionCatalogPage(plan,store),/existing-catalog-record-differs/);
assert.equal(found.size,4);
const bad=structuredClone(plan);bad.writes[0].data.invalid=true;
await assert.rejects(provisionCatalogPage(bad,store),/catalog-plan-changed/);
console.log('PASS: immutable paged catalog, repeat-safe, aborts on old balances, new sales, conflicts or changed plan.');
