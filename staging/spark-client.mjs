// Emulator candidate; use a Firestore Web SDK client authenticated as the user.
// Rules authorize writes independently. No browser-supplied role or price is trusted.
import { doc, runTransaction, serverTimestamp, updateDoc } from 'firebase/firestore';
const retry=(c)=>{throw Object.assign(new Error(c),{code:c});};
const idOk=x=>typeof x==='string'&&/^[-_a-zA-Z0-9]{1,120}$/.test(x);
export async function submitSparkReturn(db,uid,{requestId,pharmacyId,lines}){
 if(db.app.options.projectId!=='demo-returns')retry('emulator-only');
 if(!idOk(requestId)||!idOk(pharmacyId)||!Array.isArray(lines)||lines.length<1||lines.length>3||lines.some(x=>!idOk(x.balanceId)||!Number.isSafeInteger(x.quantity)||x.quantity<1||x.quantity>1000000000))retry('invalid-input');
 if(new Set(lines.map(x=>x.balanceId)).size!==lines.length)retry('batch-already-in-request');
 return runTransaction(db,async tx=>{
   const pharmacy=(await tx.get(doc(db,'spark_pharmacy_assignments',pharmacyId))).data();
   if(!pharmacy||!pharmacy.enabled)retry('pharmacy-not-eligible');
   const writes=[];
   for(const [slot,l] of lines.entries()){
     const stock=(await tx.get(doc(db,'spark_batch_balances',l.balanceId))).data();
     if(!stock||!stock.approved||stock.pharmacyId!==pharmacyId)retry('batch-not-purchased');
     const ref=doc(db,'spark_batch_ledger',l.balanceId), before=(await tx.get(ref)).data()?.reserved??0;
     if(l.quantity>stock.totalPurchased-before)retry('quantity-exceeds-remaining');
     writes.push({ref,body:{reserved:before+l.quantity,lastRequest:requestId,lastSlot:slot,lastQuantity:l.quantity,updatedAt:serverTimestamp()}});
   }
   tx.set(doc(db,'spark_return_requests',requestId),{pharmacyId,repUid:uid,repKey:pharmacy.repKey,supervisorKey:pharmacy.supervisorKey,
      lines:lines.map(l=>({balanceId:l.balanceId,quantity:l.quantity})),status:'pending_returns_manager',revision:0,reason:'',createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
   for(const w of writes)tx.set(w.ref,w.body);
 });
}
export async function moveSparkReturn(db,requestId,{revision,status,reason=''}){
 if(db.app.options.projectId!=='demo-returns')retry('emulator-only');
 return updateDoc(doc(db,'spark_return_requests',requestId),{revision:revision+1,status,reason,updatedAt:serverTimestamp()});
}
