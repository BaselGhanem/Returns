// Finance accounting test kernel: trusted emulator worker only.
// Input is an approved split per line; prices come from authoritative fixtures/indexes.
import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import {priceLatestFirst} from './latest-sale-pricing.mjs';
const qty=x=>Number.isSafeInteger(x)&&x>=0;
const fail=(code,detail)=>{throw Object.assign(new Error(code),{code,detail});};
const canonical=x=>String(x??'').trim().toLocaleLowerCase('ar').replace(/\s+/g,' ');
function sumDecimal(values){
 const parts=values.map(x=>x.split('.')), n=Math.max(0,...parts.map(x=>(x[1]||'').length));
 const value=parts.reduce((s,[a,b=''])=>s+BigInt(a+b.padEnd(n,'0')),0n).toString().padStart(n+1,'0');
 if(!n)return value;
 const remainder=value.slice(-n).replace(/0+$/,'');
 return remainder?value.slice(0,-n)+'.'+remainder:value.slice(0,-n);
}
export async function finalizeBatchFinance(db,actor,{requestId,revision,splits}){
 if(db.app.options.projectId!=='demo-returns'||!process.env.FIRESTORE_EMULATOR_HOST)fail('emulator-only');
 if(!actor||actor.provider!=='google.com'||actor.emailVerified!==true||typeof actor.uid!=='string'||!actor.uid||
       typeof actor.email!=='string'||!/^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(actor.email))fail('unauthenticated');
 if(typeof requestId!=='string'||!/^[-_a-zA-Z0-9]{1,140}$/.test(requestId)||!qty(revision))fail('invalid-input');
 return runTransaction(db,async tx=>{
  const profile=(await tx.get(doc(db,'returns_access',actor.email.toLowerCase()))).data();
  if(!profile||profile.active!==true||profile.role!=='finance'||profile.boundUid!==actor.uid)fail('unauthorized');
  const ref=doc(db,'stage_batch_claims',requestId),row=(await tx.get(ref)).data();
  if(!row)fail('not-found');
  if(!['pending_finance','approved_for_export'].includes(row.status))fail('unauthorized-transition');
  if(row.revision!==revision||row.status!=='pending_finance')fail('stale-request');
  if(!Array.isArray(splits)||row.lines.length!==splits.length||row.lines.length<1||row.lines.length>40)fail('invalid-split');
  const prepared=[],reserves=new Map();
  for(const [i,line] of row.lines.entries()){
   const s=splits[i];
   if(!s||!qty(s.paid)||!qty(s.bonus)||s.paid+s.bonus!==line.quantity)fail('invalid-split',{line:i});
   const p=(await tx.get(doc(db,'stage_finance_price_sources',line.purchaseId))).data();
   if(!p||p.pharmacyCode!==row.pharmacyCode||canonical(p.itemName)!==canonical(line.itemName)||p.batch!==line.batch||!Array.isArray(p.sales)||!p.sales.length)fail('missing-verified-prices',{line:i});
   const allocationRef=doc(db,'stage_finance_allocations',line.purchaseId);
   const prior=(await tx.get(allocationRef)).data()?.used||[];
   const priced=priceLatestFirst(p.sales,{pharmacyCode:row.pharmacyCode,itemName:line.itemName,batch:line.batch,paidQty:s.paid,bonusQty:s.bonus,used:prior});
   const amounts=new Map(prior.map(x=>[x.saleId,{...x}]));
   for(const x of priced.allocations){
    const prev=amounts.get(x.saleId)||{saleId:x.saleId,paid:0,bonus:0};
    const updated={saleId:x.saleId,paid:prev.paid+x.paid,bonus:prev.bonus+x.bonus};
    if(!qty(updated.paid)||!qty(updated.bonus))fail('invalid-ledger');
    amounts.set(x.saleId,updated);
   }
   if(reserves.has(line.purchaseId))fail('duplicate-batch');
   reserves.set(line.purchaseId,{ref:allocationRef,used:[...amounts.values()]});
   prepared.push({...line,paid:s.paid,bonus:s.bonus,amount:priced.total,allocations:priced.allocations});
  }
  const total=sumDecimal(prepared.map(x=>x.amount)),next=revision+1,status='approved_for_export';
  for(const v of reserves.values())tx.set(v.ref,{used:v.used,updatedAt:serverTimestamp()});
  tx.update(ref,{status,revision:next,finance:{lines:prepared,total,valuedBy:actor.uid},updatedAt:serverTimestamp()});
  tx.set(doc(db,'stage_batch_claims',requestId,'events',String(next)),{
   action:'finance-valued-and-approved',role:'finance',uid:actor.uid,from:'pending_finance',to:status,at:serverTimestamp()
  });
  return {status,revision:next,total};
 });
}
