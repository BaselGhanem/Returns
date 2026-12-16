import {getApp} from 'https://www.gstatic.com/firebasejs/10.11.0/firebase-app.js';
import {getFirestore,collection,query,where,limit,startAfter,getDocs as getDocsFromServer} from 'https://www.gstatic.com/firebasejs/10.11.0/firebase-firestore-lite.js';
import {requireReturnsAuth} from '../auth.js';
const db=getFirestore(getApp('returns-app'));
const clean=v=>typeof v==='string'?v.trim():'';
const itemKey=v=>clean(v).toLocaleLowerCase('ar').replace(/\s+/g,' ');
const whole=v=>Number.isSafeInteger(v)&&v>=0;
const failed=(code, detail)=>{throw Object.assign(new Error(code),{code,detail});};
function keyParts(pharmacyCode,itemName,batch){
    const k=[clean(pharmacyCode),itemKey(itemName),clean(batch)];
    if(k.some(v=>!v||v.length>200))failed('invalid-input');
    return k;
}
const entryId=(pharmacyCode,itemName,batch)=>JSON.stringify(keyParts(pharmacyCode,itemName,batch));
const plus=(a,b)=>{const sum=a+b;if(!whole(sum))failed('invalid-quantity');return sum;};

export function aggregateCompletedPurchases(rows){
    const batches=new Map(), seen=new Set();
    for(const row of rows){
        if(row.importStatus!=='completed')continue;
        if(!clean(row.saleId)||!whole(row.soldQty)||!whole(row.bonusQty))failed('invalid-sale-row');
        if(seen.has(row.saleId))continue;
        seen.add(row.saleId);
        if(!row.soldQty&&!row.bonusQty)continue;
        const [pharmacyCode,productKey,batch]=keyParts(row.pharmacyCode,row.itemName,row.batch);
        const id=entryId(pharmacyCode,productKey,batch);
        const value=batches.get(id)||{id,pharmacyCode,productKey,itemName:clean(row.itemName),batch,soldQty:0,bonusQty:0,expiryDates:new Set()};
        value.soldQty=plus(value.soldQty,row.soldQty);value.bonusQty=plus(value.bonusQty,row.bonusQty);
        if(row.expiryDate)value.expiryDates.add(row.expiryDate);
        batches.set(id,value);
    }
    return [...batches.values()].map(x=>({...x,expiryDates:[...x.expiryDates].sort()}));
}

const rowText=v=>typeof v==='string'?v.trim():'';
const int=n=>Number.isSafeInteger(n)&&n>=0;
const fail=(code,context)=>{throw Object.assign(new Error(code),{code,context});};
// Supply a complete, authorized snapshot; no network access or writes here.
export function projectCompletedSales(imports,chunks){
 const ok=new Map();
 for(const x of imports){
  if(x?.status!=='completed')continue;
  if(!/^[a-f0-9]{64}$/.test(x.fileHash)||x.id!=='upload_'+x.fileHash||ok.has(x.id)||!int(x.documents)||!int(x.records)||!x.documents||x.completedDocuments!==x.documents||x.records<x.documents)fail('invalid-manifest',x.id);
  ok.set(x.id,{x,seen:new Set(),records:0});
 }
 const rows=[], priceSources=[], sales=new Set(), owners=new Map();
 for(const c of chunks){
  const z=ok.get(c?.sourceUploadId);if(!z)continue;
  if(!rowText(c.id)||z.seen.has(c.id)||c.sourceFileHash!==z.x.fileHash||!Array.isArray(c.records)||!c.records.length||c.records.length>160)fail('invalid-chunk',c.id);
  z.seen.add(c.id);
  for(const r of c.records){
   const {saleId,pharmacyCode,repKey,supervisorKey}=r;
   if(!rowText(saleId)||sales.has(saleId)||!rowText(pharmacyCode)||!rowText(repKey)||!rowText(supervisorKey)||r.repPharmacyKey!==c.repPharmacyKey||repKey!==c.repKey||pharmacyCode!==c.pharmacyCode||!rowText(r.productName)||!rowText(r.batch)||!int(r.soldQty)||!int(r.bonusQty)||!int(r.soldQty+r.bonusQty)||(!r.soldQty&&!r.bonusQty))fail('invalid-sale-row',saleId);
   sales.add(saleId);
   const group=owners.get(pharmacyCode)||new Map();
   group.set(JSON.stringify([repKey,supervisorKey]),{repKey,supervisorKey});owners.set(pharmacyCode,group);
   rows.push({importStatus:'completed',saleId,pharmacyCode,itemName:r.productName,batch:r.batch,expiryDate:r.expiryDate||'',soldQty:r.soldQty,bonusQty:r.bonusQty});
   priceSources.push({saleId,pharmacyCode,itemName:r.productName,batch:r.batch,saleDate:r.saleDate,unitPrice:r.unitPrice,paid:r.soldQty,bonus:r.bonusQty});
   z.records++;
  }
 }
 for(const [id,z] of ok)if(z.seen.size!==z.x.documents||z.records!==z.x.records)fail('incomplete-snapshot',id);
 const assignments=[],conflicts=[];
 for(const [pharmacyCode,group] of owners){
  if(group.size===1)assignments.push({pharmacyCode,...group.values().next().value});
  else conflicts.push({pharmacyCode,assignments:[...group.values()]});
 }
 return {processed:rows.length,sourceUploads:[...ok.keys()],balances:aggregateCompletedPurchases(rows),priceSources,assignments,conflicts};
}
// Trusted indexer input only. No monetary coercion or tie-breaking is guessed.
// Operates on one pharmacy/item/batch of completed historical sale rows.
const scale=1000000, maximum=BigInt(Number.MAX_SAFE_INTEGER);
const priceClean=v=>String(v??'').trim();
const priceInt=v=>Number.isSafeInteger(v)&&v>=0;
const issue=(code,details)=>{throw Object.assign(new Error(code),{code,details});};
const item=v=>priceClean(v).toLocaleLowerCase('ar').replace(/\s+/g,' ');
function toMicros(value){
 const m=priceClean(value).match(/^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i);
 if(!m)issue('invalid-unit-price',value);
 const decimals=m[2]||'',exponent=Number(m[3]||0), power=6+exponent-decimals.length;
 if(!Number.isInteger(exponent)||Math.abs(power)>40||m[1].length+decimals.length>35)issue('unsupported-unit-price',value);
 const raw=BigInt(m[1]+decimals),divisor=power<0?10n**BigInt(-power):1n;
 if(raw%divisor!==0n)issue('precision-review-required',value);
 const result=power<0?raw/divisor:raw*10n**BigInt(power);
 if(result>maximum)issue('unsupported-unit-price',value);
 return Number(result);
}
function add(a,b){
 const n=BigInt(a)+BigInt(b);if(n>maximum)issue('capacity-overflow');return Number(n);
}
const validDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;

function buildSparkPriceTiers(rows){
 if(!Array.isArray(rows)||!rows.length)issue('no-price-sources');
 const top=rows[0],pharmacyId=priceClean(top.pharmacyCode),product=item(top.itemName),batch=priceClean(top.batch);
 if(!pharmacyId||!product||!batch)issue('invalid-key');
 const ids=new Set(),dayToPrice=new Map(),records=[];
 let paidCapacity=0,bonusCapacity=0;
 for(const x of rows){
  if(priceClean(x.pharmacyCode)!==pharmacyId||item(x.itemName)!==product||priceClean(x.batch)!==batch||
     !priceClean(x.saleId)||ids.has(x.saleId)||!validDate(x.saleDate)||!priceInt(x.paid)||!priceInt(x.bonus))issue('invalid-sale-line',x.saleId);
  ids.add(x.saleId);bonusCapacity=add(bonusCapacity,x.bonus);
  if(!x.paid)continue;
  const unitMicros=toMicros(x.unitPrice);
  if(dayToPrice.has(x.saleDate)&&dayToPrice.get(x.saleDate)!==unitMicros)issue('same-day-price-review-required',x.saleDate);
  dayToPrice.set(x.saleDate,unitMicros);
  records.push({saleId:x.saleId,saleDate:x.saleDate,paid:x.paid,unitMicros});
 }
 records.sort((a,b)=>b.saleDate.localeCompare(a.saleDate)||a.saleId.localeCompare(b.saleId));
 let prefix=0;
 const tiers=records.map((x,i)=>{
  const end=add(paidCapacity,x.paid);
  const tier={id:'tier-'+i,start:paidCapacity,end,prefixMicros:prefix,unitMicros:x.unitMicros,saleDate:x.saleDate};
  const next=BigInt(prefix)+BigInt(x.paid)*BigInt(x.unitMicros);if(next>maximum)issue('price-total-overflow');
  paidCapacity=end;prefix=Number(next);
  return tier;
 });
 return {pharmacyId,product,batch,scale,paidCapacity,bonusCapacity,tiers};
}

const manifestLimit=100, chunkLimit=12000, sampleLimit=1000;
const by=id=>document.getElementById(id);
const chunksRef=collection(db,'returns_sales_chunks');
const completeRef=query(collection(db,'returns_imports'),where('status','==','completed'),limit(manifestLimit+1));
const toData=d=>({...d.data(),id:d.id});
const signature=rows=>JSON.stringify(rows.map(x=>[x.id,x.documents,x.records,x.completedAt?.toMillis?.()]).sort((a,b)=>a[0].localeCompare(b[0])));
const failures={
  'no-sample':'ما لقيت سجلات باسم أجود في الدفعات المكتملة ضمن نطاق الفحص المحدد.',
  'empty-sources':'ما في دفعات مكتملة للفحص.',
  'source-budget':'القراءة الكاملة بتتجاوز سقف الفحص. ما تم سحب تفاصيل المبيعات.',
  'incomplete-snapshot':'عدد سجلات المبيعات أو أجزاء الرفع لا يطابق الدفعات المكتملة.',
  'changed-during-read':'في دفعة تغيرت أثناء الفحص. شغّل الفحص بعد ما يخلص الرفع.',
  'invalid-manifest':'في دفعة مكتملة فيها بيانات غير متطابقة مع إيصال الرفع.',
  'invalid-chunk':'في جزء مبيعات غير مطابق لدفعة الرفع المسجلة.',
  'invalid-sale-row':'في سطر مبيعات ناقص، مكرر، أو فيه كمية غير صالحة.',
  'unavailable':'انقطع الاتصال بفايربيس أثناء قراءة أجزاء المبيعات.',
  'deadline-exceeded':'انتهت مهلة قراءة جزء من المبيعات.',
  'resource-exhausted':'فايربيس أوقف القراءة بسبب حد الخدمة.',
  'failed-precondition':'فايربيس رفض استعلام المبيعات بسبب إعداد ناقص.',
  'permission-denied':'صلاحية قراءة المبيعات من الخادم غير متاحة لهالحساب.'
};
function balancesReport(source){
 const k=(pharmacy,name,batch)=>JSON.stringify([pharmacy,itemKey(name),batch.trim()]);
 const prices=new Map(), held={};
 for(const row of source.priceSources){
   const key=k(row.pharmacyCode,row.itemName,row.batch), list=prices.get(key)||[];
   list.push(row);prices.set(key,list);
 }
 let sellable=0,bonus=0,passed=0;
 const pharmacies=new Set();
 for(const b of source.balances){
   pharmacies.add(b.pharmacyCode);
   const paidTotal=sellable+b.soldQty, bonusTotal=bonus+b.bonusQty;
   if(!Number.isSafeInteger(paidTotal)||!Number.isSafeInteger(bonusTotal))throw Error('invalid-quantity');
   sellable=paidTotal;bonus=bonusTotal;
   try{
     const tier=buildSparkPriceTiers(prices.get(k(b.pharmacyCode,b.productKey,b.batch)));
     if(tier.paidCapacity!==b.soldQty||tier.bonusCapacity!==b.bonusQty)throw Object.assign(Error(),{code:'quantity-mismatch'});
     passed++;
   }catch(e){const code=e.code||'price-review-required';held[code]=(held[code]||0)+1;}
 }
 return {pharmacies:pharmacies.size,batches:source.balances.length,passed,sellable,bonus,conflicts:source.conflicts.length,held};
}
function fact(label,value){
 const row=document.createElement('div'), term=document.createElement('dt'), result=document.createElement('dd');
 term.textContent=label;result.textContent=typeof value==='number'?value.toLocaleString('en-US'):value;
 row.append(term,result);by('balanceFacts').append(row);
}
async function run(){
 const button=by('runBalance'),status=by('balanceStatus');
 button.disabled=true;by('balanceFacts').replaceChildren();
 try{
  const access=await requireReturnsAuth(['admin']);if(!access)throw Error('permission-denied');
  status.textContent='عم نقرأ الدفعات المكتملة...';
  const manifests=(await getDocsFromServer(completeRef)).docs.map(toData);
  if(!manifests.length)throw Error('empty-sources');
  const validReceipts=manifests.every(x=>Number.isSafeInteger(x.documents)&&x.documents>0&&Number.isSafeInteger(x.records)&&x.records>0);
  const budget=validReceipts?manifests.reduce((n,x)=>n+x.documents,0):Infinity;
  const sample=!validReceipts||manifests.length>manifestLimit||budget>chunkLimit;
  if(manifests.length>manifestLimit)throw Error('source-budget');
  fact('الدفعات المكتملة',manifests.length);
  if(validReceipts){
    fact('السجلات المسجلة في إيصالات الرفع',manifests.reduce((n,x)=>n+x.records,0));
    fact('أجزاء المبيعات المسجلة',budget);
  }
  const chunks=[];
  let sources=manifests, caption='كل الدفعات المكتملة';
  if(sample){
    status.textContent='الفحص الكامل فوق الحد أو إيصالاته ناقصة. عم نفحص نطاق المندوب أجود فقط.';
    const sampleRows=(await getDocsFromServer(query(chunksRef,where('repKey','in',['أجود التلهوني','اجود التلهوني']),limit(sampleLimit+1)))).docs.map(toData);
    if(sampleRows.length>sampleLimit)throw Error('source-budget');
    const eligible=new Set(manifests.map(m=>m.id));
    chunks.push(...sampleRows.filter(c=>eligible.has(c.sourceUploadId)));
    sources=manifests.flatMap(m=>{
      const subset=chunks.filter(c=>c.sourceUploadId===m.id);
      return subset.length?[{...m,documents:subset.length,completedDocuments:subset.length,records:subset.reduce((n,c)=>n+(Array.isArray(c.records)?c.records.length:0),0)}]:[];
    });
    if(!sources.length)throw Error('no-sample');
    caption='أجود التلهوني فقط (مش كل الصيدليات)';
  }else{
    for(const [index,m] of manifests.entries()){
      const filter=where('sourceUploadId','==',m.id), pageSize=120;
      let cursor,lastId,read=0;
      do {
        status.textContent='عم نفحص دفعة '+(index+1)+' من '+manifests.length+' · '+read+' من '+m.documents+' جزء';
        const constraints=[filter,...(cursor?[startAfter(cursor)]:[]),limit(Math.min(pageSize,m.documents+1-read))];
        const docs=(await getDocsFromServer(query(chunksRef,...constraints))).docs;
        const tail=docs.at(-1);
        if(tail?.id && tail.id===lastId)throw Error('incomplete-snapshot');
        read+=docs.length;
        if(read>m.documents)throw Error('incomplete-snapshot');
        for(const doc of docs)chunks.push(toData(doc));
        if(!tail)break;
        cursor=tail;lastId=tail.id;
      }while(read<=m.documents);
      if(read!==m.documents)throw Error('incomplete-snapshot');
    }
  }
  const later=(await getDocsFromServer(completeRef)).docs.map(toData);
  if(signature(manifests)!==signature(later))throw Error('changed-during-read');
  fact('نطاق الفحص',caption);
  const source=projectCompletedSales(sources,chunks), report=balancesReport(source);
  fact('سجلات المبيعات المفحوصة',source.processed);
  fact('الصيدليات',report.pharmacies);fact('أرصدة صيدلية / صنف / باتش',report.batches);
  fact('الوحدات المباعة قبل أي حجوزات',report.sellable);fact('وحدات البونص',report.bonus);
  fact('أرصدة اجتازت مطابقة الكمية والسعر',report.passed);
  fact('أرصدة بحاجة مراجعة',report.batches-report.passed);
  fact('صيدليات مرتبطة بأكثر من مندوب أو مشرف',report.conflicts);
  const labels={'same-day-price-review-required':'أرصدة بأكثر من سعر في اليوم نفسه','invalid-sale-line':'أرصدة فيها تاريخ أو سطر بيع غير صالح','invalid-unit-price':'أرصدة بسعر غير صالح','precision-review-required':'أرصدة بحاجة مراجعة دقة السعر','quantity-mismatch':'أرصدة فيها فرق كمية'};
  for(const [code,count] of Object.entries(report.held))fact(labels[code]||'أرصدة تحتاج مراجعة سعرية إضافية',count);
  status.textContent=(sample?'خلص فحص نطاق أجود، مش كل الصيدليات.':'خلص فحص كل المبيعات المرفوعة.')+' هيدا مش فحص للحجوزات الحالية، وما تم تعديل أي شي.';
 }catch(e){status.textContent=failures[e.code]||failures[e.message]||('ما قدرنا نكمل فحص البيانات من الخادم.'+(/^[a-z][a-z-]{2,35}$/.test(e.code||'')?' ('+e.code+')':''));}
 finally{button.disabled=false;}
}
by('runBalance').onclick=run;
try{
 const access=await requireReturnsAuth(['admin']);
 by('balanceStatus').textContent=access?'الفحص ما بيكتب بالداتا. بيقرأ الدفعات المكتملة فقط.':'افتح الصفحة بحساب مدير نظام المرتجعات.';
 by('runBalance').hidden=!access;
}catch{by('balanceStatus').textContent='ما قدرنا نتحقق من صلاحية حساب مدير النظام.';}
