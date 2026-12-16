// Offline, read-only preflight. Never seed or reset reservation ledgers here.
import {createHash} from 'node:crypto';
import {projectCompletedSales} from './completed-sales-projection.mjs';
import {buildSparkPriceTiers} from './spark-price-tiers.mjs';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const norm=value=>String(value??'').trim().toLocaleLowerCase('ar').replace(/\s+/g,' ');
const key=(pharmacy,product,batch)=>JSON.stringify([pharmacy,norm(product),batch.trim()]);
const needed=['returns_manager','supervisor','market_manager','finance'];
const safeCount=n=>Number.isSafeInteger(n)&&n>0&&n<=1_000_000_000;

export function prepareSparkRollout(input,{coveredOnly=false}={}){
 return prepare(input,{coveredOnly,approvedPair:null});
}
// Stock catalog preparation is not user authorization. No UID or access record is generated.
export function prepareClosedStockCatalog(input,approvedPair){
 if(!Array.isArray(approvedPair)||approvedPair.length!==2||!approvedPair.every(x=>typeof x==='string'&&norm(x)))throw Error('invalid-approved-team-pair');
 return prepare(input,{coveredOnly:true,approvedPair:approvedPair.map(norm)});
}
function prepare({imports,chunks,roles},{coveredOnly,approvedPair}){
 const source=projectCompletedSales(imports,chunks);
 const active=approvedPair?[]:(Array.isArray(roles)?roles:[]).filter(x=>x?.active===true&&typeof x.boundUid==='string'&&x.boundUid.trim()===x.boundUid&&x.boundUid.length>0);
 const holds=[], excluded=[], missingRoles=approvedPair?[]:needed.filter(role=>!active.some(x=>x.role===role));
 if(!source.processed)holds.push({reason:'no-completed-sales'});
 const counts=new Map();
 for(const x of active)counts.set(x.boundUid,(counts.get(x.boundUid)||0)+1);
 if([...counts.values()].some(x=>x>1))holds.push({reason:'duplicate-verified-account'});
 const index=new Map();
 const names=new Map();
 const selected=new Set(source.sourceUploads);
 for(const c of chunks){
  if(!selected.has(c?.sourceUploadId))continue;
  const name=norm(c.pharmacyName);
  if(!name)continue;
  const set=names.get(c.pharmacyCode)||new Map();
  const display=c.pharmacyName.trim();
  const prior=set.get(name);
  if(!prior||display<prior)set.set(name,display);
  names.set(c.pharmacyCode,set);
 }
 for(const row of source.priceSources){
  const k=key(row.pharmacyCode,row.itemName,row.batch), list=index.get(k)||[];
  list.push(row);index.set(k,list);
 }
 const assignments=[], balances=[], prices=[];
 const owners=new Map();
 for(const x of source.conflicts)holds.push({pharmacyCode:x.pharmacyCode,reason:'conflicting-pharmacy-assignment'});
 for(const a of source.assignments){
  const covered=approvedPair
   ? a.repKey===approvedPair[0]&&a.supervisorKey===approvedPair[1]
   : active.some(x=>x.role==='representative'&&x.scopeKey===a.repKey)&&active.some(x=>x.role==='supervisor'&&x.scopeKey===a.supervisorKey);
  if(!covered){
    (coveredOnly?excluded:holds).push({pharmacyCode:a.pharmacyCode,reason:'unlinked-representative-or-supervisor'});continue;
  }
  if(names.get(a.pharmacyCode)?.size!==1){
    holds.push({pharmacyCode:a.pharmacyCode,reason:'missing-or-conflicting-pharmacy-name'});continue;
  }
  const id=digest(a.pharmacyCode);
  owners.set(a.pharmacyCode,id);
  assignments.push({id,data:{enabled:true,repKey:a.repKey,supervisorKey:a.supervisorKey,pharmacyCode:a.pharmacyCode,pharmacyName:[...names.get(a.pharmacyCode).values()][0]}});
 }
 const byCode=new Map(source.assignments.map(x=>[x.pharmacyCode,x]));
 for(const b of source.balances){
  const pharmacyId=owners.get(b.pharmacyCode);
  if(!pharmacyId)continue;
  const totalPurchased=b.soldQty+b.bonusQty;
  const id=digest(['return-batch-v1',b.pharmacyCode,b.productKey,b.batch]);
  try{
   if(!safeCount(totalPurchased))throw Object.assign(new Error(),{code:'unsupported-purchased-quantity'});
   const book=buildSparkPriceTiers(index.get(key(b.pharmacyCode,b.productKey,b.batch)));
   if(book.paidCapacity+book.bonusCapacity!==totalPurchased)throw Object.assign(new Error(),{code:'quantity-mismatch'});
   balances.push({id,data:{pharmacyId,repKey:byCode.get(b.pharmacyCode).repKey,totalPurchased,approved:true,productName:b.itemName,batch:b.batch}});
   prices.push({id,data:{published:true,pharmacyId,scale:book.scale,paidCapacity:book.paidCapacity,bonusCapacity:book.bonusCapacity},
     tiers:book.tiers.map(({id,start,end,prefixMicros,unitMicros})=>({id,data:{start,end,prefixMicros,unitMicros}}))});
  }catch(err){holds.push({pharmacyCode:b.pharmacyCode,balanceId:id,reason:err.code||'price-review-required'});}
 }
 for(const list of [assignments,balances,prices])list.sort((a,b)=>a.id.localeCompare(b.id));
 const ready=missingRoles.length===0&&holds.length===0&&balances.length>0;
 return {ready, missingRoles, holds, excluded, count:{imports:source.sourceUploads.length,sales:source.processed,pharmacies:assignments.length,batches:balances.length},
  plan:{assignments,balances,prices}};
}
