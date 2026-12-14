import {balanceId} from './spark-reservation-seed.mjs';
const SCALE=1000000;
const assert=(ok,error)=>{if(!ok)throw new Error(error)};
const quantity=(x)=>Number.isSafeInteger(x)&&x>=0;
export async function approvedExportRows({requestId,request,pharmacyId,pharmacy}){
 const finance=request?.finance, lines=request?.lines;
 assert(typeof requestId==='string'&&requestId.length>0&&request?.pharmacyId===pharmacyId&&request?.status==='approved_for_export'&&
   Array.isArray(lines)&&lines.length>=1&&lines.length<=4&&Array.isArray(finance?.lines)&&lines.length===finance.lines.length&&finance.scale===SCALE,
   'request-not-ready-for-export');
 const keys=new Map();
 for(const row of pharmacy.rows)keys.set(await balanceId(pharmacy.code,row.productKey,row.batch),row);
 let total=0;
 const seen=new Set();
 const rows=lines.map((line,i)=>{
   const p=finance.lines[i],item=keys.get(line.balanceId);
   assert(item&&!seen.has(line.balanceId)&&p?.balanceId===line.balanceId&&quantity(line.quantity)&&
     quantity(p.paid)&&quantity(p.bonus)&&quantity(p.amountMicros)&&p.paid+p.bonus===line.quantity,'export-proof-mismatch');
   seen.add(line.balanceId);total+=p.amountMicros;
   assert(Number.isSafeInteger(total),'export-total-overflow');
   return {'رقم الطلب':requestId,'كود الصيدلية':pharmacy.code,'اسم الصيدلية':pharmacy.name,
     'الصنف':item.productName,'Batch':item.batch,'الكمية':p.paid,'البونص':p.bonus,'اجمالي المرتجع':line.quantity,
     'القيمة بالدينار':p.amountMicros/SCALE};
 });
 assert(total===finance.amountMicros,'export-total-mismatch');
 return rows;
}
export async function approvedExportWorkbook(input,XLSX){
 const rows=await approvedExportRows(input);
 const sheet=XLSX.utils.json_to_sheet(rows), book=XLSX.utils.book_new();
 const range=XLSX.utils.decode_range(sheet['!ref']);
 sheet['!autofilter']={ref:sheet['!ref']};
 sheet['!cols']=[{wch:25},{wch:18},{wch:32},{wch:32},{wch:18},{wch:10},{wch:10},{wch:16},{wch:19}];
 for(let r=1;r<=range.e.r;r++)sheet[XLSX.utils.encode_cell({r,c:8})].z='0.000###';
 XLSX.utils.book_append_sheet(book,sheet,'المرتجعات');
 return book;
}
