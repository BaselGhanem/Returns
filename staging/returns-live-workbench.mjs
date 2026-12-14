import {createLiveTransactions} from './returns-live-transactions.mjs';
import {balanceId} from './spark-reservation-seed.mjs';
import {createScopedReader} from './rep-pilot-view.mjs';
import {approvedExportWorkbook} from './spark-approved-export.mjs';

const SCALE=1_000_000, internalId=/^[A-Za-z0-9_-]{1,120}$/;
const check=(ok,reason)=>{if(!ok)throw new Error(reason)};
const qty=x=>Number.isSafeInteger(x)&&x>=0&&x<=1_000_000_000;
const pending={
 returns_manager:{pending_returns_manager:['pending_supervisor','returned_to_rep'],returned_to_returns_manager:['pending_supervisor','returned_to_rep']},
 supervisor:{pending_supervisor:['pending_market_manager','returned_to_returns_manager']},
 market_manager:{pending_market_manager:['pending_finance','returned_to_returns_manager']},
 finance:{pending_finance:['returned_to_returns_manager']}
};
export const allowedMoves=(role,status)=>pending[role]?.[status]||[];

export function createReturnsLiveWorkbench({db,sdk,session,exportPharmacy}){
 check(db?.app?.options?.projectId==='dad-returns','wrong-returns-project');
 const {role,uid,pharmacyId:allowedPharmacy,requestId:allowedId,balanceId:allowedBalance}=session.binding;
 const recheck=()=>session.recheck();
 const {submitSparkReturn,moveSparkReturn,correctSparkReturn}=createLiveTransactions({db,sdk,recheck});
 const {doc,collection,query,where,orderBy,limit,getDocsFromServer,getDocFromServer,runTransaction,serverTimestamp}=sdk;
 const ref=(id)=>doc(db,'spark_return_requests',id);
 const server=async (...path)=>{const snap=await getDocFromServer(doc(db,...path));return snap.exists()?snap.data():null;};
 const reader=createScopedReader(()=>server('returns_pilot_control','active'),
    (id,pharmacyId)=>server('returns_pilot_generations',id,'pharmacies',pharmacyId));
 async function openRequest(id){
  await recheck();
  check(internalId.test(id)&&id===allowedId,'invalid-request-id');
  const row=await server('spark_return_requests',id);
  check(row,'missing-request');
  return {id,...row};
 }
 async function submit({pharmacyId,selection,requestId,returnType,note}){
  await recheck();
  check(pharmacyId===allowedPharmacy&&requestId===allowedId&&selection?.length===1,'outside-live-trial');
  check(role==='representative'&&Array.isArray(selection)&&selection.length>0&&selection.length<=4,'invalid-submit');
  const data=await reader(pharmacyId), lines=[],seen=new Set();
  for (const part of selection){
   const r=data.rows.find(x=>x.productKey===part.productKey&&x.batch===part.batch);
   check(r,'batch-not-purchased');
   check(qty(part.quantity)&&part.quantity>0,'invalid-quantity');
   const k=await balanceId(data.code,r.productKey,r.batch);
   check(!seen.has(k),'batch-already-in-request');
   seen.add(k);lines.push({balanceId:k,quantity:part.quantity});
  }
  check(lines[0].balanceId===allowedBalance,'outside-live-trial');
  await submitSparkReturn(db,uid,{pharmacyId,requestId,lines,returnType,note});
  return openRequest(requestId);
 }
 async function move(request,target,reason){
  check(allowedMoves(role,request.status).includes(target),'invalid-transition');
  const note=String(reason??'').trim();
  check(!target.startsWith('returned_')||note.length>0,'return-reason-required');
  await moveSparkReturn(db,request.id,{revision:request.revision,status:target,reason:target.startsWith('returned_')?note:''});
 }
 function correct(request,quantities){
  check(role==='representative'&&request.status==='returned_to_rep','invalid-correction');
  return correctSparkReturn(db,request.id,{revision:request.revision,quantities});
 }
 async function tier(k,position){
  if(position===0)return {id:'',amount:0};
  const result=await getDocsFromServer(query(collection(db,'spark_finance_prices',k,'tiers'),
    where('start','<=',position),orderBy('start','desc'),limit(1)));
  const t=result.docs[0],d=t?.data();
  check(d&&qty(d.start)&&qty(d.end)&&d.start<=position&&d.end>=position&&Number.isSafeInteger(d.prefixMicros)&&Number.isSafeInteger(d.unitMicros),'unconfirmed-price-tier');
  const amount=d.prefixMicros+(position-d.start)*d.unitMicros;
  check(Number.isSafeInteger(amount)&&amount>=0,'invalid-finance-amount');
  return {id:t.id,amount};
 }
 async function approve(request,splits){
  await recheck();
  check(request.id===allowedId&&request.lines.length===1&&request.lines[0].balanceId===allowedBalance,'outside-live-trial');
  check(role==='finance'&&request.status==='pending_finance'&&request.lines.length>=1&&request.lines.length<=4&&
        Array.isArray(splits)&&splits.length===request.lines.length,'invalid-finance-request');
  const proofs=await Promise.all(request.lines.map(async (line,i)=>{
   const k=line.balanceId, p=splits[i];
   check(qty(p?.paid)&&qty(p?.bonus)&&p.paid+p.bonus===line.quantity,'finance-split-mismatch');
   const [source,old]=await Promise.all([server('spark_finance_prices',k),server('spark_finance_ledger',k)]);
   check(source?.published&&source.pharmacyId===request.pharmacyId&&source.scale===SCALE,'finance-price-on-hold');
   const beforePaid=old?.paid??0, beforeBonus=old?.bonus??0;
   const paid=beforePaid+p.paid,bonus=beforeBonus+p.bonus;
   check(qty(paid)&&qty(bonus)&&paid<=source.paidCapacity&&bonus<=source.bonusCapacity,'finance-cap-exceeded');
   const [a,b]=await Promise.all([tier(k,beforePaid),tier(k,paid)]);
   check(b.amount>=a.amount,'invalid-finance-amount');
   return {beforePaid,beforeBonus,paid,bonus,k,proof:{balanceId:k,paid:p.paid,bonus:p.bonus,amountMicros:b.amount-a.amount},startTier:a.id,endTier:b.id};
  }));
  const amountMicros=proofs.reduce((sum,p)=>sum+p.proof.amountMicros,0);
  check(Number.isSafeInteger(amountMicros),'finance-total-overflow');
  return runTransaction(db,async tx=>{
   const current=(await tx.get(ref(request.id))).data();
   check(current?.revision===request.revision&&current.status==='pending_finance'&&
       JSON.stringify(current.lines.map(l=>[l.balanceId,l.quantity]))===JSON.stringify(request.lines.map(l=>[l.balanceId,l.quantity])),'stale-finance-request');
   const docs=await Promise.all(proofs.map(p=>tx.get(doc(db,'spark_finance_ledger',p.k))));
   docs.forEach((d,i)=>{const row=d.data(),p=proofs[i];check((row?.paid??0)===p.beforePaid&&(row?.bonus??0)===p.beforeBonus,'stale-finance-ledger');});
   const stamp=serverTimestamp();
   tx.update(ref(request.id),{status:'approved_for_export',revision:request.revision+1,updatedAt:stamp,finance:{lines:proofs.map(p=>p.proof),amountMicros,scale:SCALE}});
   proofs.forEach((p,i)=>tx.set(doc(db,'spark_finance_ledger',p.k),{paid:p.paid,bonus:p.bonus,lastRequest:request.id,lastSlot:i,lastPaid:p.proof.paid,lastBonus:p.proof.bonus,
       lastAmountMicros:p.proof.amountMicros,startTier:p.startTier,endTier:p.endTier,updatedAt:stamp}));
  });
 }
 async function exportWorkbook(request,XLSX){
  check(typeof exportPharmacy==='function'&&['finance','returns_manager'].includes(role),'export-unavailable');
  const fresh=await openRequest(request.id);
  const pharmacy=await exportPharmacy(fresh);
  return approvedExportWorkbook({requestId:fresh.id,request:fresh,pharmacyId:fresh.pharmacyId,pharmacy},XLSX);
 }
 return {role,readPilot:reader,openRequest,submit,move,correct,approve,exportWorkbook,newId:()=>allowedId};
}
