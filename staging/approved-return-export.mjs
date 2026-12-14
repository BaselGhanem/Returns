import * as XLSX from 'xlsx';
const columns=['معرف الطلب','تاريخ المرتجع','المندوب','المشرف','كود الصيدلية','اسم الصيدلية','تاريخ البيع','اسم الصنف','Batch','تاريخ الانتهاء','إجمالي المرتجع','الكمية','البونص','سعر الوحدة','المجموع الفرعي','الحالة'];
const text=v=>String(v??'');
const qty=v=>Number.isSafeInteger(v)&&v>=0;
const dateText=x=>x?.toDate?.().toISOString()?.slice(0,10)||'';
const invalid=()=>{throw Object.assign(new Error('invalid-approved-export'),{code:'invalid-approved-export'});};
function amount(v){
 if(typeof v!=='string'||!/^\d+(?:\.\d+)?$/.test(v))invalid();
 const n=v.replace('.','').replace(/^0+/,'').replace(/0+$/,'');
 return n.length<=15&&Number.isFinite(Number(v))?Number(v):v;
}
function exactSum(values){
 const xs=values.map(v=>{amount(v);return v.split('.');});
 const scale=Math.max(0,...xs.map(x=>(x[1]||'').length));
 return xs.reduce((sum,[a,b=''])=>sum+BigInt(a+b.padEnd(scale,'0')),0n).toString().padStart(scale+1,'0').replace(new RegExp('(\\d{'+scale+'})$'),scale?'.$1':'$1');
}
function canonicalNumber(s){return s.includes('.')?s.replace(/0+$/,'').replace(/\.$/,''):s;}
export function buildApprovedReturnExcel(request,{requestId,pharmacyName,repName,supervisorName}){
 if(!request||request.status!=='approved_for_export'||!Array.isArray(request.finance?.lines)||!request.finance.lines.length)invalid();
 const approval=request.finance, rows=[], amounts=[];
 for(const line of approval.lines){
  if(!qty(line.paid)||!qty(line.bonus)||line.paid+line.bonus!==line.quantity||!Array.isArray(line.allocations)||!line.allocations.length)invalid();
  let paid=0,bonus=0;const lineAmounts=[];
  for(const a of line.allocations){
   if(!qty(a.paid)||!qty(a.bonus)||!a.saleDate||(!a.paid&&!a.bonus))invalid();
   paid+=a.paid;bonus+=a.bonus;amounts.push(a.amount);lineAmounts.push(a.amount);
   rows.push([text(requestId),dateText(request.createdAt),text(repName||request.repKey),text(supervisorName||request.supervisorKey),
    text(request.pharmacyCode),text(pharmacyName),text(a.saleDate),text(line.itemName),text(line.batch),(line.expiryDates||[]).join(' / '),
    a.paid+a.bonus,a.paid,a.bonus,amount(a.unitPrice),amount(a.amount),'جاهز للتصدير']);
  }
  if(paid!==line.paid||bonus!==line.bonus||canonicalNumber(exactSum(lineAmounts))!==canonicalNumber(line.amount))invalid();
 }
 if(canonicalNumber(exactSum(amounts))!==canonicalNumber(approval.total))invalid();
 const wb=XLSX.utils.book_new(),ws=XLSX.utils.aoa_to_sheet([columns,...rows]);
 ws['!cols']=columns.map((_,i)=>({wch:i===0||i===7?34:18}));
 XLSX.utils.book_append_sheet(wb,ws,'Returns');
 const summary=XLSX.utils.aoa_to_sheet([['معرف الطلب','عدد سطور التصدير','صافي القيمة المعتمدة'],[text(requestId),rows.length,amount(approval.total)]]);
 XLSX.utils.book_append_sheet(wb,summary,'Summary');
 return XLSX.write(wb,{type:'buffer',bookType:'xlsx'});
}
