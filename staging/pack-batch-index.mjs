import {createHash} from 'node:crypto';
const stableHash=s=>createHash('sha256').update(s).digest('hex');
const size=x=>Buffer.byteLength(JSON.stringify(x),'utf8');
const safeBound=256*1024;
const key=x=>String(x??'').trim().toLocaleLowerCase('ar').replace(/\s+/g,' ');
function fail(message){throw new Error(message);}
function positiveInt(x){return Number.isSafeInteger(x)&&x>=0;}
function groupSorted(records,compare){
 const byPharmacy=new Map();
 for(const x of records){
  if(typeof x.pharmacyCode!=='string'||!x.pharmacyCode)fail('missing-pharmacy');
  const a=byPharmacy.get(x.pharmacyCode)||[];a.push(x);byPharmacy.set(x.pharmacyCode,a);
 }
 for(const a of byPharmacy.values())a.sort(compare);
 return byPharmacy;
}
function pack({rows,generation,pharmacyCode,kind,maxBytes}){
 let chunks=[],keys=new Set(),count=0,estimated=0;
 const base=()=>({id:stableHash(JSON.stringify([generation,pharmacyCode,kind,chunks.length])),generation,pharmacyCode,kind,rows:[]});
 let current=base(),bytes=size(current);
 if(bytes>=maxBytes)fail('max-bytes-too-small');
 for(const row of rows){
  const n=size(row);
  if(bytes+n+(current.rows.length?1:0)>maxBytes){
   if(!current.rows.length)fail('index-line-too-large');
   chunks.push(current);keys.add(current.id);estimated+=bytes;current=base();bytes=size(current);
  }
  if(bytes+n+(current.rows.length?1:0)>maxBytes)fail('index-line-too-large');
  bytes+=n+(current.rows.length?1:0);current.rows.push(row);count++;
 }
 if(current.rows.length){chunks.push(current);keys.add(current.id);estimated+=bytes;}
 if(keys.size!==chunks.length)fail('id-collision');
 return {chunks,count,estimated};
}
// Produces no Firestore reads/writes. Publish in a new generation, and switch the
// trusted active pointer only once every expected document and count is verified.
export function packBatchIndex(projection,{maxBytes=safeBound}={}){
 if(!Number.isInteger(maxBytes)||maxBytes<1024||maxBytes>safeBound)fail('invalid-doc-size-cap');
 const uploads=[...projection.sourceUploads].sort();
 if(!uploads.length||new Set(uploads).size!==uploads.length)fail('invalid-sources');
 const generation=stableHash(JSON.stringify(['returns-index-1',maxBytes,uploads]));
 const dateOrders=(a,b)=>a.productKey.localeCompare(b.productKey)||a.batch.localeCompare(b.batch);
 const balances=groupSorted(projection.balances,dateOrders);
 const prices=groupSorted(projection.priceSources,(a,b)=>key(a.itemName).localeCompare(key(b.itemName))||
    a.batch.localeCompare(b.batch)||b.saleDate.localeCompare(a.saleDate)||a.saleId.localeCompare(b.saleId));
 let repDocs=[],financeDocs=[],directories=[],shardsBytes=0;
 const held=new Set(projection.conflicts.map(x=>x.pharmacyCode));
 const seen=new Set();
 for(const assignment of [...projection.assignments].sort((x,y)=>x.pharmacyCode.localeCompare(y.pharmacyCode))){
  const {pharmacyCode,repKey,supervisorKey}=assignment;
  if(seen.has(pharmacyCode)||held.has(pharmacyCode)||!repKey||!supervisorKey)fail('invalid-assignment');
  seen.add(pharmacyCode);
  const a=balances.get(pharmacyCode)||[], b=prices.get(pharmacyCode)||[];
  const rep=pack({rows:a.map(x=>{
   if(!positiveInt(x.soldQty)||!positiveInt(x.bonusQty)||!positiveInt(x.soldQty+x.bonusQty))fail('invalid-quantity');
   return {productName:x.itemName,productKey:x.productKey,batch:x.batch,totalPurchased:x.soldQty+x.bonusQty,expiryDates:x.expiryDates};
  }),generation,pharmacyCode,kind:'rep',maxBytes});
  const finance=pack({rows:b.map(x=>({saleId:x.saleId,productName:x.itemName,batch:x.batch,saleDate:x.saleDate,
                unitPrice:x.unitPrice,paid:x.paid,bonus:x.bonus})),generation,pharmacyCode,kind:'finance',maxBytes});
  repDocs.push(...rep.chunks);financeDocs.push(...finance.chunks);shardsBytes+=rep.estimated+finance.estimated;
  directories.push({pharmacyCode,repKey,supervisorKey,repChunkIds:rep.chunks.map(x=>x.id),financeChunkIds:finance.chunks.map(x=>x.id)});
 }
 return {generation,expected:{directory:directories.length,rep:repDocs.length,finance:financeDocs.length},
    directories,repDocs,financeDocs,heldPharmacies:[...held].sort(),encodedShardBytes:shardsBytes};
}
