import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initializeTestEnvironment, assertFails } from '@firebase/rules-unit-testing';
import * as F from 'firebase/firestore';
import * as XLSX from 'xlsx';
const env=await initializeTestEnvironment({projectId:'demo-returns',firestore:{rules:fs.readFileSync('firestore.admin-import.rules','utf8')}});
const nodeMap=new Map();
const element=id=>{if(!nodeMap.has(id))nodeMap.set(id,{value:'',innerHTML:'',textContent:'',disabled:false,style:{},classList:{add(){},remove(){}},setAttribute(){},replaceChildren(){this.innerHTML='';}});return nodeMap.get(id);};
function auth(uid,email){return env.authenticatedContext(uid,{email,email_verified:true,firebase:{sign_in_provider:'google.com'}}).firestore();}
const real = file => ({name:'synthetic-returns.xlsx',size:file.length,arrayBuffer:async()=>file.buffer.slice(file.byteOffset,file.byteOffset+file.byteLength)});
const cols=['تاريخ البيع','اسم المندوب','كود الصيدلية','اسم الصيدلية','اسم الصنف','Batch','تاريخ الانتهاء','الكمية المباعة','البونص','سعر الوحدة'];
function makeRows(rows,header=cols){const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([header,...rows]),'Sales');XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['اسم المندوب','اسم المشرف'],['Rep A','Supervisor A']]),'Supervisors'); XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['اسم الصنف','كود الصنف'],['Demo product','SKU1']]),'Products');return real(XLSX.write(book,{type:'buffer',bookType:'xlsx'}));}
try {
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async c=>{
   const db=c.firestore();
   await F.setDoc(F.doc(db,'returns_access','admin@example.test'),{role:'admin',active:true,owner:true});
   await F.setDoc(F.doc(db,'returns_access','rep@example.test'),{role:'representative',active:true,owner:false});
 });
 const db=auth('admin','admin@example.test'),rep=auth('rep','rep@example.test');
 const bindings=({...F,db,XLSX,TextEncoder,crypto,window:{scrollTo(){}},document:{getElementById:element,addEventListener(){}},location:{search:''},URLSearchParams,console});
 const source=fs.readFileSync('app.js','utf8').replace(/^import .*;\r?\n/gm,'');
 const run = new Function(...Object.keys(bindings),source+"\nreturn {parseSales,commitSales,isoDate};")(...Object.values(bindings));
 const rec=(i,q=10)=>[i%3===0?'01-09-2026':i%3===1?'2026/09/01':new Date('2026-09-01T00:00:00Z'),'Rep A',i===161?'PH2':'PH1','Demo pharmacy','Demo product','B1','2027-12-31',q,0,5.25];
 await run.parseSales(makeRows(Array.from({length:162},(_,i)=>rec(i))));
 assert.equal(element('commitSales').disabled,false);
 await run.commitSales();
 assert.equal(run.isoDate('31-02-2026'),'');
 const legacy=rec(0);legacy.splice(1,0,'000123');const legacyCols=[...cols];legacyCols.splice(1,0,'رقم الفاتورة');
 await run.parseSales(makeRows([legacy],legacyCols));assert.equal(element('commitSales').disabled,false);
 const chunks=await F.getDocs(F.collection(db,'returns_sales_chunks'));
 assert.deepEqual(chunks.docs.map(d=>d.data().records.length).sort((a,b)=>a-b),[1,1,160]);
 assert.ok(chunks.docs.every(d=>d.data().records.every(record=>record.saleDate==='2026-09-01'&&record.productCode==='SKU1'&&record.supervisorName==='Supervisor A')));
 const rows=chunks.docs.flatMap(d=>d.data().records);assert.equal(new Set(rows.map(r=>r.saleId)).size,162);assert.ok(rows.every(r=>r.invoiceNumber===''));
 const imp=await F.getDocs(F.collection(db,'returns_imports'));
 assert.equal(imp.size,1);assert.equal(imp.docs[0].data().status,'completed');
 const p=await F.getDocs(F.collection(db,'returns_pharmacies'));assert.equal(p.size,2);
 console.log('PASS: 162 Excel sales saved as three private chunks, two directory docs and one completed upload');
 await assertFails(F.getDocs(F.collection(rep,'returns_sales_chunks')));
 await assertFails(F.getDocs(F.collection(rep,'returns_imports')));
 await assertFails(F.setDoc(F.doc(rep,'returns_pharmacies','not-admin'),{repPharmacyKey:'test',updatedAt:F.serverTimestamp()}));
 await assertFails(F.getDocs(F.collection(db,'returns_requests')));
 await assertFails(F.deleteDoc(F.doc(db,'returns_sales_chunks',chunks.docs[0].id)));
 console.log('PASS: staff cannot view upload/sales or write directory; returns and chunk deletion stay closed');
 await run.parseSales(makeRows([rec(200,'bad')]));
 assert.equal(element('commitSales').disabled,true);
 console.log('PASS: malformed quantity disables approval');
}finally{await env.cleanup();}
