// Trusted administrator adapter for the isolated emulator only; intentionally rejects live projects.
const fail=reason=>{throw new Error(reason)};
const sortKeys=x=>Array.isArray(x)?x.map(sortKeys):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sortKeys(x[k])])):x;
const equal=(a,b)=>JSON.stringify(sortKeys(a))===JSON.stringify(sortKeys(b));
export function scopedSeedDocs(plan,ledger,{maxWrites=180}={}){
 if(!Number.isSafeInteger(maxWrites)||maxWrites<1||maxWrites>180||plan.rows.length!==1||ledger.assignments.length!==1)fail('single-pharmacy-pilot-required');
 const pharmacyId=plan.rows[0].id;
 const assignment=ledger.assignments[0];
 if(assignment.id!==pharmacyId||assignment.data.repUid!==plan.binding.uid||assignment.data.pilotGeneration!==plan.generation)fail('invalid-seed-assignment');
 const docs=[];
 // Activation stays disabled until the independent preview and ledger documents agree.
 docs.push({path:['spark_pharmacy_assignments',pharmacyId],data:assignment.data});
 const ids=new Set();
 for(const x of ledger.stock){
   if(ids.has(x.id)||x.data.pharmacyId!==pharmacyId||x.data.repUid!==plan.binding.uid||
      x.data.pilotGeneration!==plan.generation||x.data.approved!==true)fail('invalid-seed-stock');
   ids.add(x.id);docs.push({path:['spark_batch_balances',x.id],data:x.data});
 }
 const seenBooks=new Set();
 for(const x of ledger.finance){
   if(!ids.has(x.id)||seenBooks.has(x.id)||x.data.pharmacyId!==pharmacyId||x.data.published!==true)fail('invalid-seed-finance');
   seenBooks.add(x.id);
   for(const t of x.tiers)docs.push({path:['spark_finance_prices',x.id,'tiers',t.id],data:t.data});
   // Price metadata follows the tiers so incomplete tiers are not advertised by the parent marker.
   docs.push({path:['spark_finance_prices',x.id],data:x.data});
 }
 for(const h of ledger.holds)if(!ids.has(h.id)||seenBooks.has(h.id))fail('invalid-seed-hold');else seenBooks.add(h.id);
 if(!ids.size||seenBooks.size!==ids.size||docs.length+1>maxWrites)fail('seed-budget-exceeded');
 return docs;
}
export async function stageScopedSeed(db,api,plan,ledger,options={}){
 if(db.app.options.projectId!=='demo-returns')fail('emulator-only');
 const docs=scopedSeedDocs(plan,ledger,options), {doc,runTransaction,getDocFromServer,serverTimestamp}=api;
 let created=0;
 for(const [i,x] of docs.entries()){
   if(options.signal?.aborted)return {ready:false,created,verified:i,total:docs.length};
   const path=doc(db,...x.path);
   if(await runTransaction(db,async tx=>{
     const current=await tx.get(path);
     if(current.exists()){
       if(!equal(current.data(),x.data))fail('immutable-seed-conflict');
       return false;
     }
     tx.set(path,x.data);
     return true;
   }))created++;
   options.progress?.({verified:i+1,total:docs.length,created});
 }
 for(const x of docs){
   const d=await getDocFromServer(doc(db,...x.path));
   if(!d.exists()||!equal(d.data(),x.data))fail('immutable-seed-verification-failed');
 }
 const receipt=doc(db,'returns_pilot_seed_receipts',plan.generation);
 const written=await runTransaction(db,async tx=>{
    const previous=await tx.get(receipt);
    if(previous.exists()){
      if(previous.data().total!==docs.length||previous.data().generation!==plan.generation)fail('immutable-receipt-conflict');
      return false;
    }
    tx.set(receipt,{generation:plan.generation,total:docs.length,verifiedAt:serverTimestamp()});
    return true;
 });
 return {ready:true,created:created+(written?1:0),verified:docs.length,total:docs.length};
}
