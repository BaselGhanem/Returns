import {aggregateCompletedPurchases} from './batch-eligibility.mjs';
const clean=v=>typeof v==='string'?v.trim():'';
const int=n=>Number.isSafeInteger(n)&&n>=0;
const fail=(code,context)=>{throw Object.assign(new Error(code),{code,context});};
// Supply a complete, authorized snapshot; no network access or writes here.
export function projectCompletedSales(imports,chunks){
 const ok=new Map();
 for(const x of imports){
  if(x?.status!=='completed')continue;
  if(!/^[a-f0-9]{64}$/.test(x.fileHash)||x.id!=='upload_'+x.fileHash||ok.has(x.id)||!int(x.documents)||!int(x.records)||!x.documents||x.completedDocuments!==x.documents||x.records<x.documents)fail('invalid-manifest',x.id);
  ok.set(x.id,{x,seen:new Set(),records:0});
 }
 const rows=[], priceSources=[], sales=new Set(), owners=new Map();
 for(const c of chunks){
  const z=ok.get(c?.sourceUploadId);if(!z)continue;
  if(!clean(c.id)||z.seen.has(c.id)||c.sourceFileHash!==z.x.fileHash||!Array.isArray(c.records)||!c.records.length||c.records.length>160)fail('invalid-chunk',c.id);
  z.seen.add(c.id);
  for(const r of c.records){
   const {saleId,pharmacyCode,repKey,supervisorKey}=r;
   if(!clean(saleId)||sales.has(saleId)||!clean(pharmacyCode)||!clean(repKey)||!clean(supervisorKey)||r.repPharmacyKey!==c.repPharmacyKey||repKey!==c.repKey||pharmacyCode!==c.pharmacyCode||!clean(r.productName)||!clean(r.batch)||!int(r.soldQty)||!int(r.bonusQty)||!int(r.soldQty+r.bonusQty)||(!r.soldQty&&!r.bonusQty))fail('invalid-sale-row',saleId);
   sales.add(saleId);
   const group=owners.get(pharmacyCode)||new Map();
   group.set(JSON.stringify([repKey,supervisorKey]),{repKey,supervisorKey});owners.set(pharmacyCode,group);
   rows.push({importStatus:'completed',saleId,pharmacyCode,itemName:r.productName,batch:r.batch,expiryDate:r.expiryDate||'',soldQty:r.soldQty,bonusQty:r.bonusQty});
   priceSources.push({saleId,pharmacyCode,itemName:r.productName,batch:r.batch,saleDate:r.saleDate,unitPrice:r.unitPrice,paid:r.soldQty,bonus:r.bonusQty});
   z.records++;
  }
 }
 for(const [id,z] of ok)if(z.seen.size!==z.x.documents||z.records!==z.x.records)fail('incomplete-snapshot',id);
 const assignments=[],conflicts=[];
 for(const [pharmacyCode,group] of owners){
  if(group.size===1)assignments.push({pharmacyCode,...group.values().next().value});
  else conflicts.push({pharmacyCode,assignments:[...group.values()]});
 }
 return {processed:rows.length,sourceUploads:[...ok.keys()],balances:aggregateCompletedPurchases(rows),priceSources,assignments,conflicts};
}
