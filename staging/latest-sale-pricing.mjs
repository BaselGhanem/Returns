// Pure pricing calculation for the approved paid/bonus split only.
// Match exactly the pharmacy, product name and batch; no cross-batch substitution.
// Return exact decimal amounts; currency rounding belongs to the financial export.
const clean=x=>String(x??'').trim();
const key=x=>clean(x).toLocaleLowerCase('ar').replace(/\s+/g,' ');
const nonnegative=x=>Number.isSafeInteger(x)&&x>=0;
const fail=(code,detail)=>{throw Object.assign(new Error(code),{code,detail});};
const dateValid=value=>{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const n=new Date(value+'T00:00:00Z');
 return !Number.isNaN(n.getTime())&&n.toISOString().slice(0,10)===value;
};
function decimal(value){
 const result=clean(value).match(/^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i);
 if(!result)fail('invalid-unit-price',value);
 const fraction=result[2]||'', exp=Number(result[3]||0);
 if(!Number.isInteger(exp)||Math.abs(exp)>30||result[1].length+fraction.length>35)fail('invalid-unit-price',value);
 const scale=Math.max(0,fraction.length-exp);
 const n=BigInt(result[1]+fraction)*10n**BigInt(Math.max(0,exp-fraction.length));
 return {n,scale};
}
function display(n,scale){
 const d=n.toString().padStart(scale+1,'0');
 if(!scale)return d;
 const trailing=d.slice(-scale).replace(/0+$/,'');
 return trailing?d.slice(0,-scale)+'.'+trailing:d.slice(0,-scale);
}
const combine=(a,b)=>{
 const s=Math.max(a.scale,b.scale);
 return {n:a.n*10n**BigInt(s-a.scale)+b.n*10n**BigInt(s-b.scale),scale:s};
};

export function priceLatestFirst(sales,{pharmacyCode,itemName,batch,paidQty,bonusQty,used=[]}){
 if(!nonnegative(paidQty)||!nonnegative(bonusQty)||!Number.isSafeInteger(paidQty+bonusQty)||(!paidQty&&!bonusQty))fail('invalid-quantity');
 const selected=sales.filter(r=>clean(r.pharmacyCode)===clean(pharmacyCode)&&key(r.itemName)===key(itemName)&&clean(r.batch)===clean(batch));
 const blocked=new Map(), known=new Set();
 for(const d of used){
  if(!clean(d.saleId)||blocked.has(d.saleId)||!nonnegative(d.paid)||!nonnegative(d.bonus))fail('invalid-reservation');
  blocked.set(d.saleId,d);
 }
 const prepared=selected.map(r=>{
  if(!clean(r.saleId)||known.has(r.saleId)||!dateValid(r.saleDate)||!nonnegative(r.paid)||!nonnegative(r.bonus))fail('invalid-sale-row',r.saleId);
  known.add(r.saleId);
  const consumed=blocked.get(r.saleId)||{paid:0,bonus:0};
  if(consumed.paid>r.paid||consumed.bonus>r.bonus)fail('invalid-reservation',r.saleId);
  return {...r,paid:r.paid-consumed.paid,bonus:r.bonus-consumed.bonus,price:r.paid?decimal(r.unitPrice):{n:0n,scale:0}};
 }).sort((a,b)=>b.saleDate.localeCompare(a.saleDate)||a.saleId.localeCompare(b.saleId));
 if(!prepared.length)fail('batch-not-purchased');
 let pendingPaid=paidQty,pendingBonus=bonusQty, total={n:0n,scale:0};
 const days=Map.groupBy(prepared,x=>x.saleDate), allocations=[];
 for(const [day,list] of days){
  const paidList=list.filter(r=>r.paid>0), dailyPaid=paidList.reduce((sum,r)=>sum+BigInt(r.paid),0n);
  if(pendingPaid>0&&BigInt(pendingPaid)<dailyPaid&&new Set(paidList.map(r=>display(r.price.n,r.price.scale))).size>1){
   fail('same-day-price-order-unavailable',{saleDate:day,prices:paidList.map(r=>display(r.price.n,r.price.scale))});
  }
  for(const r of list){
   const paid=Math.min(pendingPaid,r.paid),bonus=Math.min(pendingBonus,r.bonus);
   if(!paid&&!bonus)continue;
   pendingPaid-=paid;pendingBonus-=bonus;
   const amount={n:r.price.n*BigInt(paid),scale:r.price.scale};
   total=combine(total,amount);
   allocations.push({saleId:r.saleId,saleDate:day,paid,bonus,unitPrice:display(r.price.n,r.price.scale),amount:display(amount.n,amount.scale)});
  }
 }
 if(pendingPaid||pendingBonus)fail('quantity-exceeds-available-split',{missingPaid:pendingPaid,missingBonus:pendingBonus});
 return {allocations,total:display(total.n,total.scale)};
}
