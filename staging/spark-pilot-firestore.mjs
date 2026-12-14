// Pass Firebase modular APIs from the existing app; no Firebase project is initialized here.
export function createPilotFirestore(db,f){
 const {doc,collection,where,query,orderBy,documentId,startAfter,limit,getDocsFromServer,getDocFromServer,runTransaction,serverTimestamp}=f;
 const gen=id=>doc(db,'returns_pilot_generations',id);
 const part=(id,child)=>doc(db,'returns_pilot_generations',id,'pharmacies',child);
 const control=doc(db,'returns_pilot_control','active');
 const plain=x=>x.exists()?{...x.data(),id:x.id}:null;
 const equal=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>a[k]===b[k]);
 const meta=plan=>({email:plan.binding.email,uid:plan.binding.uid,repKey:plan.binding.repKey,importIds:plan.importIds,pharmacyIds:plan.rows.map(r=>r.id)});
 const sameMeta=(a,b)=>a.email===b.email&&a.uid===b.uid&&a.repKey===b.repKey&&JSON.stringify(a.importIds)===JSON.stringify(b.importIds)&&JSON.stringify(a.pharmacyIds)===JSON.stringify(b.pharmacyIds);
 const pharmacies=plan=>plan.rows.every(r=>r.data.pharmacyName&&r.data.pharmacyCode);
 return {
   async readManifest(id){return plain(await getDocFromServer(doc(db,'returns_imports',id)));},
   async readChunks(uploadId,after,size){
     const constraints=[where('sourceUploadId','==',uploadId),orderBy(documentId())];
     if(after)constraints.push(startAfter(after));
     constraints.push(limit(size));
     return (await getDocsFromServer(query(collection(db,'returns_sales_chunks'),...constraints))).docs.map(plain);
   },
   async initialize(plan){
     if(!pharmacies(plan))throw new Error('invalid-pilot-plan');
     return runTransaction(db,async tx=>{
       const ref=gen(plan.generation), old=await tx.get(ref), m=meta(plan);
       if(old.exists()){
         if(!sameMeta(m,old.data()))throw new Error('pilot-manifest-conflict');
         return false;
       }
       tx.set(ref,{...m,sealed:false,createdAt:serverTimestamp()});
       return true;
     });
   },
   async putImmutable(id,row){
     return runTransaction(db,async tx=>{
       const ref=part(id,row.id), old=await tx.get(ref);
       if(old.exists()){
         if(!equal(row.data,old.data()))throw new Error('pilot-pharmacy-conflict');
         return false;
       }
       tx.set(ref,row.data);
       return true;
     });
   },
   async seal(plan){
     for(const row of plan.rows){
       const verified=await getDocFromServer(part(plan.generation,row.id));
       if(!verified.exists()||!equal(verified.data(),row.data))throw new Error('pilot-pharmacy-verification-failed');
     }
     return runTransaction(db,async tx=>{
       const ref=gen(plan.generation), old=await tx.get(ref);
       if(!old.exists()||!sameMeta(meta(plan),old.data()))throw new Error('pilot-manifest-conflict');
       if(old.data().sealed)return false;
       tx.update(ref,{sealed:true,sealedAt:serverTimestamp()});
       return true;
     });
   },
   async activate(plan,{confirmPilotOnly,expectedActiveGeneration}={}){
     if(confirmPilotOnly!==true||!(expectedActiveGeneration===null||typeof expectedActiveGeneration==='string'))throw new Error('explicit-pilot-activation-required');
     return runTransaction(db,async tx=>{
       const target=await tx.get(gen(plan.generation)), old=await tx.get(control);
       if(!target.exists()||!target.data().sealed||!sameMeta(meta(plan),target.data()))throw new Error('pilot-not-sealed');
       if((old.exists()?old.data().generation:null)!==expectedActiveGeneration)throw new Error('pilot-pointer-conflict');
       tx.set(control,{generation:plan.generation,pharmacyIds:plan.rows.map(r=>r.id),updatedAt:serverTimestamp()});
     });
   },
   async disable(expectedActiveGeneration){
     return runTransaction(db,async tx=>{
       const old=await tx.get(control);
       if(!old.exists()||old.data().generation!==expectedActiveGeneration)throw new Error('pilot-pointer-conflict');
       tx.delete(control);
     });
   }
 };
}
