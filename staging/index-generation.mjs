// Trusted emulator worker only; never writes live dad-returns.
import {createHash} from 'node:crypto';
import {doc,getDoc,runTransaction,serverTimestamp} from 'firebase/firestore';
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const activePath=['stage_indexes','active'];
const BLOCK=120;
function error(code){throw Object.assign(new Error(code),{code});}
function onlyEmulator(db){
 if(db.app.options.projectId!=='demo-returns'||!process.env.FIRESTORE_EMULATOR_HOST)error('emulator-only');
}
function buildUnits(p){
 if(!/^[a-f0-9]{64}$/.test(p.generation)||!p.repDocs.length)error('invalid-generation');
 const safeDirectories=p.directories.flatMap(x=>[
  ['rep_directory',digest(x.pharmacyCode),{pharmacyCode:x.pharmacyCode,repKey:x.repKey,supervisorKey:x.supervisorKey,chunkIds:x.repChunkIds}],
  ['finance_directory',digest(x.pharmacyCode),{pharmacyCode:x.pharmacyCode,chunkIds:x.financeChunkIds}]
 ]);
 const units=[...safeDirectories,...p.repDocs.map(x=>['rep_chunks',x.id,x]),...p.financeDocs.map(x=>['finance_chunks',x.id,x])];
 if(new Set(units.map(u=>u[0]+'/'+u[1])).size!==units.length)error('duplicate-index-document');
 if(p.expected.directory!==p.directories.length||p.expected.rep!==p.repDocs.length||p.expected.finance!==p.financeDocs.length)error('count-mismatch');
 const parts=[];
 for(let i=0;i<units.length;i+=BLOCK){
  const data=units.slice(i,i+BLOCK);parts.push({id:String(parts.length),data,hash:digest(data)});
 }
 return parts;
}
const generationRef=(db,g)=>doc(db,'stage_index_generations',g);
const markerRef=(db,g,part)=>doc(db,'stage_index_generations',g,'markers',part.id);
export async function writeIndexParts(db,packed,{maxParts=Infinity}={}){
 onlyEmulator(db);
 const {generation}=packed,parts=buildUnits(packed);
 let processed=0,written=0;
 for(const part of parts){
  const marker=markerRef(db,generation,part),existing=(await getDoc(marker)).data();
  if(existing){
   if(existing.hash!==part.hash||existing.count!==part.data.length)error('generation-content-conflict');
   processed++;continue;
  }
  if(written>=maxParts)break;
  const created=await runTransaction(db,async tx=>{
   const latest=(await tx.get(marker)).data();
   if(latest){
    if(latest.hash!==part.hash||latest.count!==part.data.length)error('generation-content-conflict');
    return false;
   }
   for(const [kind,id,value] of part.data)tx.set(doc(db,'stage_index_generations',generation,kind,id),value);
   tx.set(marker,{hash:part.hash,count:part.data.length,committedAt:serverTimestamp()});
   return true;
  });
  processed++;if(created)written++;
 }
 return {processed,written,total:parts.length};
}
export async function activateIndexGeneration(db,packed,{expectedActive=null}={}){
 onlyEmulator(db);
 const {generation,expected}=packed,parts=buildUnits(packed),activeRef=doc(db,...activePath);
 return runTransaction(db,async tx=>{
  const old=(await tx.get(activeRef)).data()?.generation??null;
  if(old===generation)return {generation,replayed:true};
  if(old!==expectedActive)error('active-generation-changed');
  for(const part of parts){
   const marker=(await tx.get(markerRef(db,generation,part))).data();
   if(!marker||marker.hash!==part.hash||marker.count!==part.data.length)error('generation-incomplete');
  }
  tx.set(generationRef(db,generation),{expected,parts:parts.length,activatedAt:serverTimestamp()});
  tx.set(activeRef,{generation,previousGeneration:old,activatedAt:serverTimestamp()});
  return {generation,replayed:false};
 });
}
