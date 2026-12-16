// Staging only. These are queue selectors and transactional operations, not authorization.
import {collection,doc,getDocs,limit,orderBy,query,runTransaction,serverTimestamp,where} from 'firebase/firestore';
import {moveSparkReturn,rejectSparkReturn} from './spark-long-client.mjs';
const Request='team_return_requests', Ledger='team_finance_ledger', Prices='team_finance_prices';
const checkDb=db=>{if(!['demo-returns','dad-returns'].includes(db?.app?.options?.projectId))throw Error('emulator-only');};
const check=(ok,why)=>{if(!ok)throw Object.assign(Error(why),{code:why});};
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const idOk=x=>typeof x==='string'&&/^[-_a-zA-Z0-9]{1,120}$/.test(x);
const route=Object.freeze({
 returns_manager:{pending_returns_manager:'pending_supervisor',returned_to_returns_manager:'pending_supervisor'},
 supervisor:{pending_supervisor:'pending_market_manager'},
 market_manager:{pending_market_manager:'pending_finance'},
 finance:{pending_finance:'approved_for_export'}
});
export async function readSparkInbox(db,profile,{pageSize=25}={}){
 checkDb(db);
 check(profile?.active===true&&idOk(profile.boundUid)&&route[profile.role],'inactive-or-unsupported-role');
 check(Number.isSafeInteger(pageSize)&&pageSize>0&&pageSize<=75,'invalid-page-size');
 const role=profile.role, statuses=Object.keys(route[role]);
 const base=[where('status','in',statuses)];
 if(role==='supervisor'){
  check(typeof profile.scopeKey==='string'&&profile.scopeKey.trim()===profile.scopeKey&&profile.scopeKey.length>0,'missing-supervisor-scope');
  base.push(where('supervisorKey','==',profile.scopeKey));
 }
 const results=await getDocs(query(collection(db,Request),...base,limit(pageSize)));
 return results.docs.map(x=>({...x.data(),id:x.id}));
}
export async function readSparkApprovedFinance(db,profile,{pageSize=25}={}){
 checkDb(db);
 check(profile?.role==='finance'&&profile.active===true&&idOk(profile.boundUid),'unauthorized-export');
 check(Number.isSafeInteger(pageSize)&&pageSize>0&&pageSize<=75,'invalid-page-size');
 const results=await getDocs(query(collection(db,Request),where('status','==','approved_for_export'),limit(pageSize)));
 return results.docs.map(x=>({...x.data(),id:x.id}));
}
export async function actOnSparkRequest(db,profile,request,{action,reason='',splits}={}){
 checkDb(db);
 check(profile?.active===true&&request&&idOk(request.id)&&integer(request.revision),'invalid-action');
 const next=route[profile.role]?.[request.status],note=typeof reason==='string'?reason.trim():'';
 check(next&&note.length<=500,'unauthorized-transition');
 if(profile.role==='supervisor')check(request.supervisorKey===profile.scopeKey,'unauthorized-transition');
 if(action==='reject'&&profile.role==='returns_manager')return rejectSparkReturn(db,request.id,{revision:request.revision,reason:note});
 if(action==='return'){
  check(note.length>0,'reason-required');
  return moveSparkReturn(db,request.id,{revision:request.revision,status:profile.role==='returns_manager'?'returned_to_rep':'returned_to_returns_manager',reason:note});
 }
 check(action==='approve','invalid-action');
 if(profile.role==='finance')return approveSparkFinance(db,request.id,request.revision,splits);
 return moveSparkReturn(db,request.id,{revision:request.revision,status:next});
}
async function findTier(db,balanceId,position){
 if(position===0)return {id:'',prefix:0};
 const t=await getDocs(query(collection(db,Prices,balanceId,'tiers'),where('start','<',position),orderBy('start','desc'),limit(1)));
 const d=t.docs[0]?.data();
 check(d&&integer(d.start)&&integer(d.end)&&integer(d.prefixMicros)&&integer(d.unitMicros)&&position<=d.end,'missing-verified-tier');
 const prefix=d.prefixMicros+(position-d.start)*d.unitMicros;
 check(integer(prefix),'price-overflow');
 return {id:t.docs[0].id,prefix};
}
function findCompactTier(tiers,position){
 if(position===0)return {id:0,prefix:0};
 check(Array.isArray(tiers)&&tiers.length>0,'missing-verified-tier');
 const id=tiers.findIndex(t=>integer(t.start)&&integer(t.end)&&t.start<position&&position<=t.end);
 const d=tiers[id];
 check(d&&integer(d.prefixMicros)&&integer(d.unitMicros),'missing-verified-tier');
 const prefix=d.prefixMicros+(position-d.start)*d.unitMicros;
 check(integer(prefix),'price-overflow');
 return {id,prefix};
}
async function approveSparkFinance(db,requestId,revision,splits){
 check(Array.isArray(splits),'invalid-split');
 return runTransaction(db,async tx=>{
  const ref=doc(db,Request,requestId),r=(await tx.get(ref)).data();
  check(r&&r.status==='pending_finance'&&revision===r.revision,'stale-request');
  check(r.lines?.length===splits.length&&splits.length>0&&splits.length<=4,'invalid-split');
  let total=0;const writes=[],proofs=[];
  for(const [lastSlot,line] of r.lines.entries()){
   const {balanceId,catalogPage}=line,{paid:lastPaid,bonus:lastBonus}=splits[lastSlot]||{};
   check(idOk(balanceId)&&(!catalogPage||idOk(catalogPage))&&integer(lastPaid)&&integer(lastBonus)&&lastPaid+lastBonus===line.quantity,'invalid-split');
   const fRef=catalogPage?doc(db,'team_finance_pages',catalogPage,'charges',balanceId):doc(db,Ledger,balanceId);
   const raw=(await tx.get(catalogPage?doc(db,'team_finance_pages',catalogPage):doc(db,Prices,balanceId))).data();
   const p=catalogPage?(raw?.schemaVersion===2&&raw.entries?.[balanceId]?{...raw.entries[balanceId],pharmacyId:raw.pharmacyId,scale:raw.scale,published:true}:null):raw;
   const before=(await tx.get(fRef)).data()||{paid:0,bonus:0};
   check(p?.published===true&&p.scale===1000000&&p.pharmacyId===r.pharmacyId&&integer(before.paid)&&integer(before.bonus),'missing-verified-prices');
   const paid=before.paid+lastPaid,bonus=before.bonus+lastBonus;
   check(integer(paid)&&integer(bonus)&&paid<=p.paidCapacity&&bonus<=p.bonusCapacity,'split-exceeds-remaining');
   const [start,end]=catalogPage?[findCompactTier(p.tiers,before.paid),findCompactTier(p.tiers,paid)]:await Promise.all([findTier(db,balanceId,before.paid),findTier(db,balanceId,paid)]);
   const amountMicros=end.prefix-start.prefix;
   check(integer(amountMicros)&&integer(total+amountMicros),'price-overflow');
   total+=amountMicros;
   proofs.push({balanceId,paid:lastPaid,bonus:lastBonus,amountMicros});
   writes.push([fRef,{paid,bonus,lastRequest:requestId,lastSlot,lastPaid,lastBonus,lastAmountMicros:amountMicros,startTier:start.id,endTier:end.id,updatedAt:serverTimestamp()}]);
  }
  for(const [path,body] of writes)tx.set(path,body);
  tx.update(ref,{status:'approved_for_export',revision:revision+1,updatedAt:serverTimestamp(),finance:{lines:proofs,amountMicros:total,scale:1000000}});
  return {amountMicros:total};
 });
}
