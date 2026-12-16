// Administration-only provisioning logic. It has no launch, update or delete operation.
import {createHash} from 'node:crypto';
import {packReturnsCatalog} from './returns-compact-catalog.mjs';
const target=new Set(['team_pharmacy_assignments','team_batch_balances','team_finance_prices']);
const ident=x=>typeof x==='string'&&/^[a-z0-9-]{1,80}$/.test(x);
function must(value,reason){if(!value)throw Object.assign(new Error(reason),{code:reason});}
function ordered(x){
 if(Array.isArray(x))return x.map(ordered);
 if(x&&typeof x==='object')return Object.fromEntries(Object.keys(x).sort().map(k=>[k,ordered(x[k])]));
 return x;
}
const json=x=>JSON.stringify(ordered(x));
const digest=x=>createHash('sha256').update(json(x)).digest('hex');
export function makeCatalogProvision(ready,sourceRevisions){
 must(ready?.ready===true&&ready.holds?.length===0&&ready.missingRoles?.length===0,'catalog-preflight-not-ready');
 must(Array.isArray(sourceRevisions)&&sourceRevisions.length===ready.count.imports&&sourceRevisions.every(x=>/^upload_[a-f0-9]{64}$/.test(x?.id)&&Number.isSafeInteger(x.documents)&&x.documents>0&&Number.isSafeInteger(x.records)&&x.records>=x.documents),'invalid-source-revisions');
 must(new Set(sourceRevisions.map(x=>x.id)).size===sourceRevisions.length,'invalid-source-revisions');
 const {assignments,balances,prices}=ready.plan;
 const pharmacyIds=new Set(assignments.map(x=>x.id));
 must(assignments.length===ready.count.pharmacies&&balances.length===ready.count.batches&&balances.length===prices.length&&balances.length>0,'catalog-count-mismatch');
 must(pharmacyIds.size===assignments.length&&balances.every(x=>pharmacyIds.has(x.data.pharmacyId)),'catalog-pharmacy-mismatch');
 const stocks=new Map(balances.map(x=>[x.id,x]));
 must(stocks.size===balances.length&&new Set(prices.map(x=>x.id)).size===prices.length,'duplicate-catalog-batch');
 must(prices.every(x=>x.data.pharmacyId===stocks.get(x.id)?.data.pharmacyId&&x.data.paidCapacity+x.data.bonusCapacity===stocks.get(x.id)?.data.totalPurchased),'catalog-stock-mismatch');
 const writes=[];
 const append=(name,id,data,tier)=>{must(target.has(name)&&ident(id)&&(!tier||ident(tier)),'invalid-catalog-path');writes.push({path:[name,id,...(tier?['tiers',tier]:[])],data});};
 for(const x of assignments)append('team_pharmacy_assignments',x.id,x.data);
 for(const x of balances)append('team_batch_balances',x.id,x.data);
 for(const x of prices){
  append('team_finance_prices',x.id,x.data);
  for(const t of x.tiers)append('team_finance_prices',x.id,t.data,t.id);
 }
 writes.sort((a,b)=>a.path.join('/').localeCompare(b.path.join('/')));
 must(writes.length===new Set(writes.map(x=>x.path.join('/'))).size,'duplicate-catalog-path');
 const revisions=sourceRevisions.map(({id,documents,records,completedAtMs})=>({id,documents,records,...(Number.isSafeInteger(completedAtMs)?{completedAtMs}:{})})).sort((a,b)=>a.id.localeCompare(b.id));
 return {schemaVersion:1,revision:digest({revisions,writes}),source:revisions,count:{...ready.count,documents:writes.length},writes};
}
export function makeCompactProvision(ready,sourceRevisions){
 const packed=packReturnsCatalog(ready);
 must(Array.isArray(sourceRevisions)&&sourceRevisions.length===ready.count.imports&&sourceRevisions.every(x=>/^upload_[a-f0-9]{64}$/.test(x?.id)&&Number.isSafeInteger(x.documents)&&x.documents>0&&Number.isSafeInteger(x.records)&&x.records>=x.documents),'invalid-source-revisions');
 must(new Set(sourceRevisions.map(x=>x.id)).size===sourceRevisions.length,'invalid-source-revisions');
 const writes=[
  ...ready.plan.assignments.map(x=>({path:['team_pharmacy_assignments',x.id],data:x.data})),
  ...packed.stockPages.map(x=>({path:['team_stock_pages',x.id],data:x.data})),
  ...packed.financePages.map(x=>({path:['team_finance_pages',x.id],data:x.data}))
 ].sort((a,b)=>a.path.join('/').localeCompare(b.path.join('/')));
 const revisions=sourceRevisions.map(({id,documents,records,completedAtMs})=>({id,documents,records,...(Number.isSafeInteger(completedAtMs)?{completedAtMs}:{})})).sort((a,b)=>a.id.localeCompare(b.id));
 must(writes.length===packed.count.documents&&new Set(writes.map(x=>x.path.join('/'))).size===writes.length,'catalog-count-mismatch');
 return {schemaVersion:2,revision:digest({revisions,writes}),source:revisions,count:{...ready.count,...packed.count},writes};
}
export async function provisionCatalogPage(plan,store,{after=0,limit=200}={}){
 must([1,2].includes(plan?.schemaVersion)&&digest({revisions:plan.source,writes:plan.writes})===plan.revision,'catalog-plan-changed');
 must(Number.isSafeInteger(after)&&after>=0&&after<=plan.writes.length&&Number.isSafeInteger(limit)&&limit>0&&limit<=200,'invalid-provisioning-page');
 const page=plan.writes.slice(after,after+limit);
 return store.transaction(async tx=>{
  const state=await tx.readPreconditions(plan.source);
  must(state?.teamGateClosed===true&&state?.sourcesUnchanged===true,'catalog-source-or-gate-changed');
  must(state?.legacyReservations===0&&state?.legacyFinanceEntries===0&&state?.teamReservations===0&&state?.teamFinanceEntries===0,'existing-ledger-needs-reconciliation');
  const fresh=[];let existing=0;
  for(const row of page){
   const old=await tx.readCatalog(row.path);
   if(old==null)fresh.push(row);
   else{must(json(old)===json(row.data),'existing-catalog-record-differs');existing++;}
  }
  for(const row of fresh)tx.createExclusive(row.path,row.data);
  return {created:fresh.length,existing,next:after+page.length===plan.writes.length?null:after+page.length,total:plan.writes.length,revision:plan.revision};
 });
}
