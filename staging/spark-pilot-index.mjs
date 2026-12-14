import {projectReservationSeed} from './spark-reservation-seed.mjs';

export const PILOT_LIMITS = Object.freeze({imports:8, pharmacies:25, sourceReads:12000, page:200, bytes:180000});
const manifestID = /^upload_[0-9a-f]{64}$/;
const safeID = /^[A-Za-z0-9_-]{1,128}$/;
const byteSize = x => new TextEncoder().encode(JSON.stringify(x)).length;
const invariant = (v, msg) => {if (!v) throw new Error(msg);};
const trimmed = x => typeof x === 'string' && x.length <= 200 && x.trim() === x && !!x;
const unique = xs => [...new Set(xs)].length === xs.length;
const digest = async x => [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(x))))].map(x => x.toString(16).padStart(2,'0')).join('');

function checkSpec({importIds,pharmacyCodes,repKey,email,uid,maxSourceReads}){
  invariant(Array.isArray(importIds)&&importIds.length>0&&importIds.length<=PILOT_LIMITS.imports&&unique(importIds)&&importIds.every(x=>typeof x==='string'&&manifestID.test(x)),'approved-imports-required');
  invariant(Array.isArray(pharmacyCodes)&&pharmacyCodes.length>0&&pharmacyCodes.length<=PILOT_LIMITS.pharmacies&&unique(pharmacyCodes)&&pharmacyCodes.every(trimmed),'approved-pharmacies-required');
  invariant(trimmed(repKey)&&trimmed(email)&&email===email.toLowerCase()&&email.includes('@')&&!email.includes('/')&&typeof uid==='string'&&safeID.test(uid),'verified-google-pilot-binding-required');
  invariant(Number.isSafeInteger(maxSourceReads)&&maxSourceReads>0&&maxSourceReads<=PILOT_LIMITS.sourceReads,'source-read-budget-required');
}

// Mirrors the importer metadata and validates source completeness without retaining a price projection.
function projectCompletedSales(manifests,chunks){
 const states=new Map(manifests.map(m=>[m.id,{m,docs:new Set(),rows:0}]));
 const seenSales=new Set(), owner=new Map(), balances=new Map();
 let processed=0;
 for(const chunk of chunks){
   const s=states.get(chunk.sourceUploadId);
   invariant(s&&chunk.sourceFileHash===s.m.fileHash&&trimmed(chunk.id)&&!s.docs.has(chunk.id)&&Array.isArray(chunk.records)&&chunk.records.length>0&&chunk.records.length<=160,'invalid-source-chunk');
   s.docs.add(chunk.id);
   for(const row of chunk.records){
     const {saleId,pharmacyCode,repKey,supervisorKey,productName,batch,soldQty,bonusQty}=row;
     invariant([saleId,pharmacyCode,repKey,supervisorKey,productName,batch].every(trimmed)&&!seenSales.has(saleId)&&row.repPharmacyKey===chunk.repPharmacyKey&&repKey===chunk.repKey&&pharmacyCode===chunk.pharmacyCode,'invalid-or-duplicate-source-row');
     invariant([soldQty,bonusQty,soldQty+bonusQty].every(n=>Number.isSafeInteger(n)&&n>=0)&&soldQty+bonusQty>0,'invalid-source-quantity');
     seenSales.add(saleId);
     const existing=owner.get(pharmacyCode);
     if(!existing)owner.set(pharmacyCode,{repKey,supervisorKey});
     else if(existing.repKey!==repKey||existing.supervisorKey!==supervisorKey)existing.conflict=true;
     const productKey=productName.toLocaleLowerCase('ar').replace(/\s+/g,' ');
     const key=JSON.stringify([pharmacyCode,productKey,batch]);
     const b=balances.get(key)||{pharmacyCode,productKey,itemName:productName,batch,soldQty:0,bonusQty:0};
     b.soldQty+=soldQty;
     b.bonusQty+=bonusQty;
     invariant(Number.isSafeInteger(b.soldQty+b.bonusQty),'source-quantity-overflow');
     balances.set(key,b);
     s.rows++;
     processed++;
   }
 }
 for(const {m,docs,rows} of states.values())invariant(docs.size===m.documents&&rows===m.records,'incomplete-source-snapshot');
 return {processed,balances:[...balances.values()],assignments:[...owner.entries()].filter(([,d])=>!d.conflict).map(([pharmacyCode,d])=>({pharmacyCode,...d}))};
}

async function preparePilotInternal(spec,store,{progress=()=>{},signal}={},withReservation=false){
  checkSpec(spec);
  const importIds=[...spec.importIds].sort(), pharmacyCodes=[...spec.pharmacyCodes].sort();
  const checkCancellation=()=>{if(signal?.aborted)throw new Error('pilot-paused');};
  const manifests=[];
  let expected=0;
  for(const id of importIds){
    checkCancellation();
    const d=await store.readManifest(id);
    invariant(d?.id===id&&d.status==='completed'&&d.hashAlgorithm==='SHA-256'&&d.completedAt&&d.fileHash===id.slice(7)&&Number.isSafeInteger(d.documents)&&d.documents>0&&d.documents===d.completedDocuments&&Number.isSafeInteger(d.records)&&d.records>=d.documents,'unapproved-or-incomplete-import');
    expected+=d.documents;
    invariant(expected+2*importIds.length<=spec.maxSourceReads,'source-read-budget-exceeded');
    manifests.push(d);
  }
  const chunks=[];
  let fetched=0;
  for(const d of manifests){
    let after=null;
    for(let i=0;i<d.documents;){
      checkCancellation();
      const count=Math.min(PILOT_LIMITS.page,d.documents-i);
      const page=await store.readChunks(d.id,after,count+(i+count===d.documents?1:0));
      invariant(page.length===count&&page.every(c=>c.sourceUploadId===d.id),'unexpected-source-page');
      chunks.push(...page);
      i+=page.length;
      fetched+=page.length;
      after=page.at(-1).id;
      progress({stage:'reading-approved-imports',fetched,expected});
    }
  }
  checkCancellation();
  const full=projectCompletedSales(manifests,chunks);
  const approved=new Set(pharmacyCodes);
  const assigned=new Map(full.assignments.map(x=>[x.pharmacyCode,x]));
  invariant(pharmacyCodes.every(code=>assigned.get(code)?.repKey===spec.repKey),'unassigned-or-ambiguous-pilot-pharmacy');
  const names=new Map();
  for(const c of chunks)if(approved.has(c.pharmacyCode)){
    invariant(trimmed(c.pharmacyName),'missing-pilot-pharmacy-name');
    invariant(!names.has(c.pharmacyCode)||names.get(c.pharmacyCode)===c.pharmacyName,'ambiguous-pilot-pharmacy-name');
    names.set(c.pharmacyCode,c.pharmacyName);
  }
  const byPharmacy=new Map(pharmacyCodes.map(key=>[key,[]]));
  for(const r of full.balances)if(approved.has(r.pharmacyCode)){
    const total=r.soldQty+r.bonusQty;
    invariant(Number.isSafeInteger(total)&&total>0,'invalid-purchased-quantity');
    byPharmacy.get(r.pharmacyCode).push({productName:r.itemName,productKey:r.productKey,batch:r.batch,totalPurchased:total});
  }
  const binding={uid:spec.uid,email:spec.email,repKey:spec.repKey};
  const rows=[];
  for(const pharmacyCode of pharmacyCodes){
    const batches=byPharmacy.get(pharmacyCode).sort((a,b)=>JSON.stringify([a.productKey,a.batch]).localeCompare(JSON.stringify([b.productKey,b.batch])));
    invariant(batches.length>0,'missing-pilot-pharmacy-batches');
    const id=await digest(pharmacyCode);
    const data={pharmacyCode,pharmacyName:names.get(pharmacyCode),rowsJson:JSON.stringify(batches)};
    invariant(byteSize(data)<=PILOT_LIMITS.bytes,'pilot-pharmacy-too-large');
    rows.push(Object.freeze({id,data:Object.freeze(data)}));
  }
  const generation=await digest({schema:1,binding,importIds,rows});
  const plan=Object.freeze({generation,binding:Object.freeze(binding),importIds:Object.freeze(importIds),rows:Object.freeze(rows),expectedReads:expected+2*importIds.length,processed:full.processed});
  if(!withReservation)return plan;
  checkCancellation();
  const scopedRows=chunks.filter(c=>approved.has(c.pharmacyCode)).flatMap(c=>c.records);
  const scopes=new Map(pharmacyCodes.map(code=>[code,assigned.get(code).supervisorKey]));
  const ledger=await projectReservationSeed(plan,scopedRows,scopes);
  return {plan,ledger};

}

export function preparePilot(spec,store,options){return preparePilotInternal(spec,store,options);}
export function prepareReservationPilot(spec,store,options){return preparePilotInternal(spec,store,options,true);}

// The trusted admin can resume by supplying the same immutable prepared plan.
// Do not activate on the same call: review the metadata and explicitly enable separately.
export async function stagePilot(plan,store,{maxWrites=30,signal,progress=()=>{}}={}){
 invariant(Number.isSafeInteger(maxWrites)&&maxWrites>0&&maxWrites<=30,'write-budget-required');
 let remaining=maxWrites, written=0;
 const consume=()=>{remaining--;written++;};
 const stopped=()=>!remaining||signal?.aborted;
 if(stopped())return {ready:false,written};
 if(await store.initialize(plan))consume();
 let checked=0;
 for(const row of plan.rows){
   if(stopped())return {ready:false,written,checked,total:plan.rows.length};
   if(await store.putImmutable(plan.generation,row))consume();
   checked++;
   progress({stage:'staging-price-free-pharmacies',checked,total:plan.rows.length});
 }
 if(stopped())return {ready:false,written,checked,total:plan.rows.length};
 if(await store.seal(plan))consume();
 return {ready:true,written,checked,total:plan.rows.length};
}