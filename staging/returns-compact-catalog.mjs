// Offline planner only: no Firebase import, writes, or permission changes.
import {createHash} from 'node:crypto';
const byId=(a,b)=>a.id<b.id?-1:a.id>b.id?1:0;
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const bytes=x=>Buffer.byteLength(JSON.stringify(x),'utf8');
const allowedId=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const must=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
export function packReturnsCatalog(ready,{maxEntries=64,maxBytes=200_000}={}){
 must(ready?.ready===true&&ready.holds?.length===0&&ready.missingRoles?.length===0,'preflight-not-ready');
 must(integer(maxEntries)&&maxEntries>0&&maxEntries<=64&&integer(maxBytes)&&maxBytes>=512&&maxBytes<=200_000,'invalid-page-limit');
 const {assignments,balances,prices}=ready.plan;
 must(assignments.length===ready.count.pharmacies&&balances.length===ready.count.batches&&prices.length===balances.length,'catalog-count-mismatch');
 const owners=new Map(), books=new Map();
 for(const x of assignments){must(allowedId(x.id)&&!owners.has(x.id)&&x.data?.enabled===true&&x.data.repKey&&x.data.supervisorKey,'invalid-assignment');owners.set(x.id,{route:x.data,stocks:[]});}
 for(const x of prices){must(allowedId(x.id)&&!books.has(x.id)&&x.data?.published===true&&x.data.scale===1_000_000&&Array.isArray(x.tiers),'invalid-price');books.set(x.id,x);}
 const seen=new Set();
 for(const x of balances){
  const owner=owners.get(x.data?.pharmacyId), book=books.get(x.id);
  must(allowedId(x.id)&&!seen.has(x.id)&&owner&&owner.route.repKey===x.data.repKey&&book?.data.pharmacyId===x.data.pharmacyId&&x.data.approved===true,'stock-scope-mismatch');
  must(integer(book.data.paidCapacity)&&integer(book.data.bonusCapacity)&&integer(x.data.totalPurchased)&&x.data.totalPurchased>0&&book.data.paidCapacity+book.data.bonusCapacity===x.data.totalPurchased,'stock-price-quantity-mismatch');
  let prior=0,prefix=0n;
  const tiers=book.tiers.map((t,i)=>{
   const p=t.data;
   must(t.id==='tier-'+i&&integer(p.start)&&integer(p.end)&&p.end>p.start&&p.start===prior&&integer(p.unitMicros)&&integer(p.prefixMicros)&&BigInt(p.prefixMicros)===prefix,'invalid-price-tier');
   prior=p.end;prefix+=BigInt(p.end-p.start)*BigInt(p.unitMicros);
   must(prefix<=BigInt(Number.MAX_SAFE_INTEGER),'price-capacity-overflow');
   return {start:p.start,end:p.end,prefixMicros:p.prefixMicros,unitMicros:p.unitMicros};
  });
  must(prior===book.data.paidCapacity,'stock-price-quantity-mismatch');
  const {totalPurchased,productName,batch}=x.data;
  must(typeof productName==='string'&&productName.trim()&&typeof batch==='string'&&batch.trim(),'missing-stock-label');
  owner.stocks.push({id:x.id, visible:{totalPurchased,productName,batch}, finance:{paidCapacity:book.data.paidCapacity,bonusCapacity:book.data.bonusCapacity,tiers}});seen.add(x.id);
 }
 const stockPages=[],financePages=[];
 for(const [pharmacyId,owner] of [...owners].sort((a,b)=>a[0]<b[0]?-1:1)){
  let stock,finance,page=-1,count=0,sizeS,sizeF;
  const make=()=>{
   page++;count=0;const id=digest([pharmacyId,page]);
   stock={id,data:{schemaVersion:2,pharmacyId,page,repKey:owner.route.repKey,supervisorKey:owner.route.supervisorKey,entries:{}}};
   finance={id,data:{schemaVersion:2,pharmacyId,page,scale:1_000_000,entries:{}}};
   sizeS=bytes(stock.data);sizeF=bytes(finance.data);
  };
  const finish=()=>{
   if(!count)return;
   must(bytes(stock.data)<=maxBytes&&bytes(finance.data)<=maxBytes,'packed-document-oversize');
   stockPages.push(stock);financePages.push(finance);
  };
  make();
  for(const x of owner.stocks.sort(byId)){
   const ds=bytes({[x.id]:x.visible})-1,df=bytes({[x.id]:x.finance})-1;
   if(count&&(count>=maxEntries||sizeS+ds>maxBytes||sizeF+df>maxBytes)){finish();make();}
   must(sizeS+ds<=maxBytes&&sizeF+df<=maxBytes,'single-batch-oversize');
   stock.data.entries[x.id]=x.visible;finance.data.entries[x.id]=x.finance;count++;sizeS+=ds;sizeF+=df;
  }
  finish();
 }
 const entries=stockPages.reduce((n,p)=>n+Object.keys(p.data.entries).length,0);
 must(entries===balances.length&&stockPages.length===financePages.length,'packed-count-mismatch');
 return {schemaVersion:2,count:{pharmacies:owners.size,batches:entries,stockPages:stockPages.length,financePages:financePages.length,documents:owners.size+stockPages.length+financePages.length},stockPages,financePages};
}
