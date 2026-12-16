// Emulator only. Filter, paginate and get live availability using scoped reads.
import {collection,doc,documentId,getDocFromServer,getDocsFromServer,limit,orderBy,query,startAfter,where} from 'firebase/firestore';
const okId=x=>typeof x==='string'&&/^[-_a-zA-Z0-9]{1,120}$/.test(x);
const guard=(value,reason)=>{if(!value)throw Object.assign(Error(reason),{code:reason});};
function scoped(db,profile,pageSize){
 guard(['demo-returns','dad-returns'].includes(db?.app?.options?.projectId),'emulator-only');
 guard(profile?.active===true&&profile.role==='representative'&&okId(profile.boundUid)&&typeof profile.scopeKey==='string'&&profile.scopeKey.trim().length>0,'unauthorized');
 guard(Number.isSafeInteger(pageSize)&&pageSize>0&&pageSize<=75,'invalid-page-size');
 return profile.scopeKey;
}
async function page(db,name,filters,pageSize,after){
 guard(after==null||okId(after),'invalid-page-token');
 const filtersWithSort=[...filters,orderBy(documentId()),...(after?[startAfter(after)]:[]),limit(pageSize)];
 const result=await getDocsFromServer(query(collection(db,name),...filtersWithSort));
 return {rows:result.docs.map(d=>({...d.data(),id:d.id})),after:result.size===pageSize?result.docs.at(-1).id:null};
}
export async function listSparkPharmacies(db,profile,{pageSize=40,after=null}={}){
 const scope=scoped(db,profile,pageSize);
 return page(db,'team_pharmacy_assignments',[where('repKey','==',scope),where('enabled','==',true)],pageSize,after);
}
export async function listSparkBatches(db,profile,pharmacyId,{pageSize=40,after=null}={}){
 const scope=scoped(db,profile,pageSize);
 guard(okId(pharmacyId),'invalid-pharmacy');
 return page(db,'team_batch_balances',[where('pharmacyId','==',pharmacyId),where('repKey','==',scope),where('approved','==',true)],pageSize,after);
}
export async function loadSparkAvailability(db,profile,balanceId){
 scoped(db,profile,1);guard(okId(balanceId),'invalid-batch');
 const [stock,ledger]=await Promise.all([
  getDocFromServer(doc(db,'team_batch_balances',balanceId)),
  getDocFromServer(doc(db,'team_batch_ledger',balanceId))
 ]);
 const total=stock.data()?.totalPurchased, held=ledger.data()?.reserved??0;
 guard(Number.isSafeInteger(total)&&Number.isSafeInteger(held)&&held>=0&&total>=held,'invalid-ledger');
 return {total,held,available:total-held};
}


export async function listSparkCorrections(db,profile,{pageSize=40,after=null}={}){
 const scope=scoped(db,profile,pageSize);
 return page(db,'team_return_requests',[where('repUid','==',profile.boundUid),where('repKey','==',scope),where('status','==','returned_to_rep')],pageSize,after);
}
