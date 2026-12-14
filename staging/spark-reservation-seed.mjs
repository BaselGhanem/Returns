import {readPharmacy} from './rep-pilot-view.mjs';
const MAX_QTY=1_000_000_000;
const SCALE=1_000_000;
const guard=(ok,reason)=>{if(!ok)throw new Error(reason)};
const normalized=x=>x.toLocaleLowerCase('ar').replace(/\s+/g,' ');
const id=async data=>{
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(data)));
  return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
};
// Stable across uploads, staff reassignments, and projection rebuilds; identical to the viewed row's identity.
export const balanceId=(pharmacyCode,productKey,batch)=>id(['return-batch-v1',pharmacyCode,productKey,batch]);
const qty=(n)=>Number.isSafeInteger(n)&&n>=0&&n<=MAX_QTY;
function micros(price){
  const n=Math.round(price*SCALE);
  guard(typeof price==='number'&&price>=0&&Number.isSafeInteger(n)&&n/SCALE===price,'unit-price-not-supported');
  return n;
}
function priceBook(records,total){
  const dates=new Map(), paid=[];
  let paidCapacity=0,bonusCapacity=0;
  for(const row of records){
    guard(qty(row.soldQty)&&qty(row.bonusQty)&&row.soldQty+row.bonusQty>0,'invalid-ledger-source-quantity');
    paidCapacity+=row.soldQty;bonusCapacity+=row.bonusQty;
    if(!row.soldQty)continue;
    guard(/^\d{4}-\d{2}-\d{2}$/.test(row.saleDate)&&new Date(row.saleDate+'T00:00:00Z').toISOString().slice(0,10)===row.saleDate,'invalid-ledger-source-date');
    const unit=micros(row.unitPrice);
    if(!dates.has(row.saleDate))dates.set(row.saleDate,new Set());
    dates.get(row.saleDate).add(unit);
    paid.push({date:row.saleDate,unit,count:row.soldQty});
  }
  guard(qty(total)&&total===paidCapacity+bonusCapacity,'purchase-total-mismatch');
  if([...dates.values()].some(prices=>prices.size>1))return null;
  paid.sort((a,b)=>b.date.localeCompare(a.date));
  const tiers=[];
  let end=0,prefix=0;
  for(const sale of paid){
    const prev=tiers.at(-1);
    if(prev?.data.unitMicros===sale.unit)prev.data.end+=sale.count;
    else tiers.push({id:'t'+tiers.length,data:{start:end,end:end+sale.count,prefixMicros:prefix,unitMicros:sale.unit}});
    end+=sale.count;prefix+=sale.count*sale.unit;
    guard(Number.isSafeInteger(prefix),'finance-total-overflow');
  }
  return {paidCapacity,bonusCapacity,scale:SCALE,published:true,tiers};
}
// ADMIN/EMULATOR ONLY. Call inside prepareReservationPilot, after validating complete source manifests.
export async function projectReservationSeed(plan,approvedRows,scopes){
  const assignments=[],stock=[],finance=[],holds=[];
  const approvedIndex=new Map(plan.rows.map(p=>[p.data.pharmacyCode,p]));
  const groups=new Map(),seen=new Set();
  for(const row of approvedRows){
    guard(approvedIndex.has(row.pharmacyCode)&&row.repKey===plan.binding.repKey&&
         scopes.get(row.pharmacyCode)===row.supervisorKey&&!seen.has(row.saleId),'reservation-source-scope-mismatch');
    seen.add(row.saleId);
    const key=JSON.stringify([row.pharmacyCode,normalized(row.productName),row.batch]);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(row);
  }
  for(const p of plan.rows){
    const view=readPharmacy(p.data);
    const supervisorKey=scopes.get(view.code);
    guard(typeof supervisorKey==='string'&&supervisorKey.length>0,'reservation-supervisor-missing');
    assignments.push({id:p.id,data:{repKey:plan.binding.repKey,repUid:plan.binding.uid,supervisorKey,pilotGeneration:plan.generation,enabled:true}});
    for(const item of view.rows){
      const key=JSON.stringify([view.code,item.productKey,item.batch]);
      const rows=groups.get(key);
      guard(rows?.length,'reservation-index-row-missing');
      groups.delete(key);
      const keyId=await balanceId(view.code,item.productKey,item.batch);
      const book=priceBook(rows,item.totalPurchased);
      stock.push({id:keyId,data:{pharmacyId:p.id,repKey:plan.binding.repKey,repUid:plan.binding.uid,totalPurchased:item.totalPurchased,pilotGeneration:plan.generation,approved:true}});
      if(book){
        const {tiers,...data}=book;
        finance.push({id:keyId,data:{...data,pharmacyId:p.id},tiers});
      }else holds.push({id:keyId,reason:'ambiguous-same-day-pricing'});
    }
  }
  guard(!groups.size,'unmatched-reservation-source');
  return {assignments,stock,finance,holds};
}
