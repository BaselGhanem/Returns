// Only approved, rule-verified financial snapshots can be exported. No writes.
export const FINANCE_HEADERS=Object.freeze(['رقم الطلب','كود الصيدلية','اسم الصيدلية','الصنف','Batch','الكمية','البونص','اجمالي المرتجع','القيمة بالدينار']);
const qty=n=>Number.isSafeInteger(n)&&n>=0;
const text=x=>typeof x==='string'&&x.trim().length>0&&x.length<=200;
const needs=(x,why)=>{if(!x)throw Object.assign(new Error(why),{code:why});};
export function financeExportRows(request){
 const {id,pharmacyCode,pharmacyName,lines,finance,status}=request??{};
 needs(text(id)&&text(pharmacyCode)&&text(pharmacyName)&&status==='approved_for_export'&&Array.isArray(lines)&&lines.length>=1&&lines.length<=4&&finance?.scale===1_000_000&&Array.isArray(finance.lines)&&finance.lines.length===lines.length,'request-not-ready-for-export');
 let total=0;const used=new Set();
 const rows=lines.map((line,i)=>{
  const p=finance.lines[i];
  needs(text(line?.balanceId)&&text(line.productName)&&text(line.batch)&&!used.has(line.balanceId)&&p?.balanceId===line.balanceId&&qty(line.quantity)&&line.quantity>0&&qty(p.paid)&&qty(p.bonus)&&qty(p.amountMicros)&&p.paid+p.bonus===line.quantity,'export-proof-mismatch');
  used.add(line.balanceId);total+=p.amountMicros;needs(qty(total),'export-total-overflow');
  return [id,pharmacyCode,pharmacyName,line.productName,line.batch,p.paid,p.bonus,line.quantity,p.amountMicros/1_000_000];
 });
 needs(total===finance.amountMicros,'export-total-mismatch');
 return rows;
}
export function financeExportWorkbook(request,XLSX){
 const rows=financeExportRows(request),book=XLSX.utils.book_new(),sheet=XLSX.utils.aoa_to_sheet([FINANCE_HEADERS,...rows]);
 sheet['!autofilter']={ref:sheet['!ref']};sheet['!cols']=[25,18,32,32,18,10,10,16,19].map(wch=>({wch}));
 for(let i=1;i<=rows.length;i++)sheet[XLSX.utils.encode_cell({r:i,c:8})].z='0.000###';
 XLSX.utils.book_append_sheet(book,sheet,'المرتجعات');return book;
}
