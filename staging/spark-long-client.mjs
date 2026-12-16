// Emulator candidate; use a Firestore Web SDK client authenticated as the user.
// Rules authorize writes independently. No browser-supplied role or price is trusted.
import { doc, runTransaction, serverTimestamp, updateDoc, increment } from 'firebase/firestore';
const retry=(c)=>{throw Object.assign(new Error(c),{code:c});};
const idOk=x=>typeof x==='string'&&/^[-_a-zA-Z0-9]{1,120}$/.test(x);
function stockRef(db,line){
 return line.catalogPage ? doc(db,'team_stock_pages',line.catalogPage) : doc(db,'team_batch_balances',line.balanceId);
}
function stockData(raw,line){
 if(!line.catalogPage)return raw;
 const item=raw?.entries?.[line.balanceId];
 return raw?.schemaVersion===2&&item?{...item,approved:true,pharmacyId:raw.pharmacyId,repKey:raw.repKey}:null;
}
function reservationRef(db,line){
 return line.catalogPage?doc(db,'team_stock_pages',line.catalogPage,'reservations',line.balanceId):doc(db,'team_batch_ledger',line.balanceId);
}
export async function submitSparkReturn(db,uid,{requestId,pharmacyId,lines,returnType='good',note=''}){
 if(!['demo-returns','dad-returns'].includes(db.app.options.projectId))retry('emulator-only');
 if(!idOk(requestId)||!idOk(pharmacyId)||!Array.isArray(lines)||lines.length<1||lines.length>4||lines.some(x=>!idOk(x.balanceId)||(x.catalogPage!==undefined&&!idOk(x.catalogPage))||!Number.isSafeInteger(x.quantity)||x.quantity<1||x.quantity>1000000000))retry('invalid-input');
 if(!['good','expired'].includes(returnType)||typeof note!=='string'||note.trim().length>500)retry('invalid-input');
 if(new Set(lines.map(x=>x.balanceId)).size!==lines.length)retry('batch-already-in-request');
 return runTransaction(db,async tx=>{
   const pharmacy=(await tx.get(doc(db,'team_pharmacy_assignments',pharmacyId))).data();
   if(!pharmacy||!pharmacy.enabled)retry('pharmacy-not-eligible');
   const writes=[],verifiedLines=[];
   for(const [slot,l] of lines.entries()){
     const stock=stockData((await tx.get(stockRef(db,l))).data(),l);
     if(!stock||!stock.approved||stock.pharmacyId!==pharmacyId)retry('batch-not-purchased');
     verifiedLines.push({balanceId:l.balanceId,quantity:l.quantity,productName:stock.productName,batch:stock.batch,...(l.catalogPage?{catalogPage:l.catalogPage}:{})});
     const ref=reservationRef(db,l), before=(await tx.get(ref)).data()?.reserved??0;
     if(l.quantity>stock.totalPurchased-before)retry('quantity-exceeds-remaining');
     writes.push({ref,body:{reserved:before+l.quantity,lastRequest:requestId,lastSlot:slot,lastQuantity:l.quantity,updatedAt:serverTimestamp()}});
   }
   tx.set(doc(db,'team_return_requests',requestId),{pharmacyId,repUid:uid,repKey:pharmacy.repKey,supervisorKey:pharmacy.supervisorKey,
      pharmacyName:pharmacy.pharmacyName,pharmacyCode:pharmacy.pharmacyCode,returnType,note:note.trim(),lines:verifiedLines,status:'pending_returns_manager',revision:0,reason:'',createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
   for(const w of writes)tx.set(w.ref,w.body);
 });
}
export async function moveSparkReturn(db,requestId,{revision,status,reason=''}){
 if(!['demo-returns','dad-returns'].includes(db.app.options.projectId))retry('emulator-only');
 return updateDoc(doc(db,'team_return_requests',requestId),{revision:revision+1,status,reason,updatedAt:serverTimestamp()});
}

export async function correctSparkReturn(db,requestId,{revision,quantities}){
 if(!['demo-returns','dad-returns'].includes(db.app.options.projectId))retry('emulator-only');
 if(!idOk(requestId)||!Number.isSafeInteger(revision)||!Array.isArray(quantities)||quantities.length<1||quantities.length>4||
     quantities.some(x=>!Number.isSafeInteger(x)||x<1||x>1000000000))retry('invalid-input');
 return runTransaction(db,async tx=>{
   const ref=doc(db,'team_return_requests',requestId), old=(await tx.get(ref)).data();
   if(!old||old.status!=='returned_to_rep'||old.revision!==revision||old.lines.length!==quantities.length)retry('stale-correction');
   const pharmacy=(await tx.get(doc(db,'team_pharmacy_assignments',old.pharmacyId))).data();
   if(!pharmacy?.enabled||pharmacy.repKey!==old.repKey||pharmacy.supervisorKey!==old.supervisorKey)retry('pharmacy-not-eligible');
   const lines=old.lines.map((line,slot)=>({...line,quantity:quantities[slot]}));
   const writes=[];
   for(const [slot,line] of lines.entries()){
     const previous=old.lines[slot].quantity;
     if(previous===line.quantity)continue;
     const stock=stockData((await tx.get(stockRef(db,line))).data(),line);
     const ledgerRef=reservationRef(db,line), ledger=(await tx.get(ledgerRef)).data();
     if(!stock?.approved||stock.pharmacyId!==old.pharmacyId||!ledger||ledger.reserved<previous)retry('batch-not-eligible');
     const reserved=ledger.reserved-previous+line.quantity;
     if(reserved>stock.totalPurchased)retry('quantity-exceeds-remaining');
     writes.push([ledgerRef,{reserved,lastRequest:requestId,lastSlot:slot,lastQuantity:line.quantity,lastRevision:revision+1,updatedAt:serverTimestamp()}]);
   }
   for(const [ref,data] of writes)tx.set(ref,data);
   tx.update(ref,{lines,status:'pending_returns_manager',revision:revision+1,reason:'',updatedAt:serverTimestamp()});
 });
}


export async function rejectSparkReturn(db,requestId,{revision,reason}){
 if(!['demo-returns','dad-returns'].includes(db.app.options.projectId))retry('emulator-only');
 const note=typeof reason==='string'?reason.trim():'';
 if(!idOk(requestId)||!Number.isSafeInteger(revision)||revision<0||!note||note.length>500)retry('invalid-input');
 return runTransaction(db,async tx=>{
   const ref=doc(db,'team_return_requests',requestId),old=(await tx.get(ref)).data();
   if(!old||old.revision!==revision||!['pending_returns_manager','returned_to_returns_manager'].includes(old.status))retry('stale-rejection');
   for(const [slot,line] of old.lines.entries()){
     tx.update(reservationRef(db,line),{reserved:increment(-line.quantity),lastRequest:requestId,lastSlot:slot,
       lastQuantity:line.quantity,lastRevision:revision+1,updatedAt:serverTimestamp(),released:true});
   }
   tx.update(ref,{status:'rejected',revision:revision+1,reason:note,updatedAt:serverTimestamp()});
 });
}
