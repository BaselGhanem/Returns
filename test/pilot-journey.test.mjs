import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {launchPilot} from '../staging/pilot/server.mjs';
const p=await launchPilot();
let cookie='';
async function go(path,body){
 const r=await fetch(p.url+path,{method:body?'POST':'GET',headers:{cookie,...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
 if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];
 return {status:r.status,data:(r.headers.get('content-type')||'').includes('json')?await r.json():await r.text()};
}
async function login(id){assert.equal((await go('/api/fixture-session',{id})).status,200);}
async function review(status,revision){const r=await go('/api/returns/pilot-demo/review',{action:'approve',revision});assert.equal(r.status,200);assert.equal(r.data.status,status);}
try{
 assert.match((await go('/')).data,/طلب مرتجع جديد/);
 assert.equal((await go('/pilot.css')).status,200);
 assert.match((await go('/pilot.js')).data,/هاد الباتش موجود/);
 assert.equal((await go('/api/returns')).status,401);
 await login('rep-a');
 const c=(await go('/api/catalog')).data;
 assert.deepEqual(c.pharmacies.map(x=>x.code),['001']);
 assert.ok(c.batches.some(x=>x.batch==='B-001' && x.expiryDates.includes('2025-06-30')));
 const x={itemName:'صنف تجريبي',batch:'B-001',quantity:6}, y={itemName:'صنف تجريبي',batch:'B-002',quantity:2};
 const invalid=await go('/api/returns',{requestId:'dupe',pharmacyCode:'001',lines:[x,x]});
 assert.equal(invalid.data.error,'batch-already-in-request');
 const foreign=await go('/api/returns',{requestId:'off-scope',pharmacyCode:'002',lines:[x]});
 assert.equal(foreign.status,403);
 const good=await go('/api/returns',{requestId:'pilot-demo',pharmacyCode:'001',lines:[x,y]});
 assert.equal(good.status,200);assert.equal(good.data.lines.length,2);
 await login('finance');assert.equal((await go('/api/returns')).data.length,0);
 const skip=await go('/api/returns/pilot-demo/review',{action:'approve',revision:0});
 assert.equal(skip.status,403);
 await login('returns');await review('pending_supervisor',0);
 await login('lead-b');assert.equal((await go('/api/returns')).data.length,0);
 await login('lead-a');await review('pending_market_manager',1);
 await login('market');await review('pending_finance',2);
 await login('finance');
 const line=(await go('/api/returns')).data[0].lines.findIndex(v=>v.batch==='B-001');
 assert.ok(line>=0);
 const quote=await go('/api/returns/pilot-demo/quote',{line,paid:6,bonus:0});
 assert.equal(quote.status,200);assert.equal(quote.data.total,'24.1');
 assert.deepEqual(quote.data.allocations.map(v=>v.paid),[5,1]);
 const current=(await go('/api/returns')).data[0];
 const posted=await go('/api/returns/pilot-demo/review',{action:'approve',revision:3,splits:current.lines.map(v=>({paid:v.quantity,bonus:0}))});
 assert.equal(posted.status,200);assert.equal(posted.data.status,'approved_for_export');assert.equal(posted.data.total,'32.1');
 const noExport=await fetch(p.url+'/api/returns/pilot-demo/export',{headers:{cookie}});assert.equal(noExport.status,403);
 await login('returns');
 const doc=await fetch(p.url+'/api/returns/pilot-demo/export',{headers:{cookie}});assert.equal(doc.status,200);
 const book=XLSX.read(await doc.arrayBuffer());
 const sheet=XLSX.utils.sheet_to_json(book.Sheets.Returns,{header:1});
 assert.equal(sheet.length,4);assert.ok(sheet.slice(1).every(row=>row[4]==='001'));
 assert.equal(XLSX.utils.sheet_to_json(book.Sheets.Summary,{header:1})[1][2],32.1);
 assert.equal((await go('/api/returns')).data[0].status,'approved_for_export');
 console.log('PASS: interface assets, account scope, duplicate alert, two batches, five-role journey, latest-first finance quote and final approval.');
}finally{await p.close();}
