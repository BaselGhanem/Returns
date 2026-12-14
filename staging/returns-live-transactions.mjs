// Production single-request candidate; server rules still deny until explicitly enabled. use a Firestore Web SDK client authenticated as the user.
// Rules authorize writes independently. No browser-supplied role or price is trusted.
export function createLiveTransactions({db,sdk,recheck}) {
 const {doc,runTransaction,serverTimestamp,updateDoc}=sdk;
const retry=(c)=>{throw Object.assign(new Error(c),{code:c});};
const idOk=x=>typeof x==='string'&&/^[-_a-zA-Z0-9]{1,120}$/.test(x);
async function submitSparkReturn(db,uid,{requestId,pharmacyId,lines,returnType,note=''}){
 const gate=await recheck();
 if(db.app.options.projectId!=='dad-returns'||requestId!==gate.requestId)retry('outside-live-trial');
 if(gate.role!=='representative'||pharmacyId!==gate.pharmacyId||uid!==gate.uid||!['good','expired'].includes(returnType)||typeof note!=='string'||note.length>500||!idOk(requestId)||!idOk(pharmacyId)||!Array.isArray(lines)||lines.length!==1||lines[0]?.balanceId!==gate.balanceId||lines.some(x=>!idOk(x.balanceId)||!Number.isSafeInteger(x.quantity)||x.quantity<1||x.quantity>1000000000))retry('invalid-input');
 if(new Set(lines.map(x=>x.balanceId)).size!==lines.length)retry('batch-already-in-request');
 return runTransaction(db,async tx=>{
   const pharmacy=(await tx.get(doc(db,'spark_pharmacy_assignments',pharmacyId))).data();
   if(!pharmacy||!pharmacy.enabled||pharmacy.pilotGeneration!==gate.generation)retry('pharmacy-not-eligible');
   const writes=[];
   for(const [slot,l] of lines.entries()){
     const stock=(await tx.get(doc(db,'spark_batch_balances',l.balanceId))).data();
     if(!stock||!stock.approved||stock.pharmacyId!==pharmacyId)retry('batch-not-purchased');
     const ref=doc(db,'spark_batch_ledger',l.balanceId), before=(await tx.get(ref)).data()?.reserved??0;
     if(l.quantity>stock.totalPurchased-before)retry('quantity-exceeds-remaining');
     writes.push({ref,body:{reserved:before+l.quantity,lastRequest:requestId,lastSlot:slot,lastQuantity:l.quantity,updatedAt:serverTimestamp()}});
   }
   tx.set(doc(db,'spark_return_requests',requestId),{pharmacyId,repUid:uid,repKey:pharmacy.repKey,supervisorKey:pharmacy.supervisorKey,
      lines:lines.map(l=>({balanceId:l.balanceId,quantity:l.quantity})),status:'pending_returns_manager',revision:0,reason:'',returnType,note,createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
   for(const w of writes)tx.set(w.ref,w.body);
 });
}
async function moveSparkReturn(db,requestId,{revision,status,reason=''}){
 const gate=await recheck();
 if(db.app.options.projectId!=='dad-returns'||requestId!==gate.requestId)retry('outside-live-trial');
 return updateDoc(doc(db,'spark_return_requests',requestId),{revision:revision+1,status,reason,updatedAt:serverTimestamp()});
}

async function correctSparkReturn(db,requestId,{revision,quantities}){
 const gate=await recheck();
 if(db.app.options.projectId!=='dad-returns'||requestId!==gate.requestId)retry('outside-live-trial');
 if(!idOk(requestId)||!Number.isSafeInteger(revision)||!Array.isArray(quantities)||quantities.length<1||quantities.length>4||
     quantities.some(x=>!Number.isSafeInteger(x)||x<1||x>1000000000))retry('invalid-input');
 return runTransaction(db,async tx=>{
   const ref=doc(db,'spark_return_requests',requestId), old=(await tx.get(ref)).data();
   if(!old||old.status!=='returned_to_rep'||old.revision!==revision||old.lines.length!==quantities.length)retry('stale-correction');
   const pharmacy=(await tx.get(doc(db,'spark_pharmacy_assignments',old.pharmacyId))).data();
   if(!pharmacy?.enabled||pharmacy.repKey!==old.repKey||pharmacy.supervisorKey!==old.supervisorKey)retry('pharmacy-not-eligible');
   const lines=old.lines.map((line,slot)=>({...line,quantity:quantities[slot]}));
   const writes=[];
   for(const [slot,line] of lines.entries()){
     const previous=old.lines[slot].quantity;
     if(previous===line.quantity)continue;
     const stock=(await tx.get(doc(db,'spark_batch_balances',line.balanceId))).data();
     const ledgerRef=doc(db,'spark_batch_ledger',line.balanceId), ledger=(await tx.get(ledgerRef)).data();
     if(!stock?.approved||stock.pharmacyId!==old.pharmacyId||!ledger||ledger.reserved<previous)retry('batch-not-eligible');
     const reserved=ledger.reserved-previous+line.quantity;
     if(reserved>stock.totalPurchased)retry('quantity-exceeds-remaining');
     writes.push([ledgerRef,{reserved,lastRequest:requestId,lastSlot:slot,lastQuantity:line.quantity,lastRevision:revision+1,updatedAt:serverTimestamp()}]);
   }
   for(const [ref,data] of writes)tx.set(ref,data);
   tx.update(ref,{lines,status:'pending_returns_manager',revision:revision+1,reason:'',updatedAt:serverTimestamp()});
 });
}
return Object.freeze({submitSparkReturn,moveSparkReturn,correctSparkReturn});
}
