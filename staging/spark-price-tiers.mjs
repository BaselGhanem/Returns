// Trusted indexer input only. No monetary coercion or tie-breaking is guessed.
// Operates on one pharmacy/item/batch of completed historical sale rows.
const scale=1000000, maximum=BigInt(Number.MAX_SAFE_INTEGER);
const clean=v=>String(v??'').trim();
const int=v=>Number.isSafeInteger(v)&&v>=0;
const issue=(code,details)=>{throw Object.assign(new Error(code),{code,details});};
const item=v=>clean(v).toLocaleLowerCase('ar').replace(/\s+/g,' ');
function toMicros(value){
 const m=clean(value).match(/^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i);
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

export function buildSparkPriceTiers(rows){
 if(!Array.isArray(rows)||!rows.length)issue('no-price-sources');
 const top=rows[0],pharmacyId=clean(top.pharmacyCode),product=item(top.itemName),batch=clean(top.batch);
 if(!pharmacyId||!product||!batch)issue('invalid-key');
 const ids=new Set(),dayToPrice=new Map(),records=[];
 let paidCapacity=0,bonusCapacity=0;
 for(const x of rows){
  if(clean(x.pharmacyCode)!==pharmacyId||item(x.itemName)!==product||clean(x.batch)!==batch||
     !clean(x.saleId)||ids.has(x.saleId)||!validDate(x.saleDate)||!int(x.paid)||!int(x.bonus))issue('invalid-sale-line',x.saleId);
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
