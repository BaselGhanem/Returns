import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
try{
 const page=await browser.newPage({acceptDownloads:true,viewport:{width:1200,height:850}});
 const errors=[], external=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('request',r=>{if(!r.url().startsWith('http://127.0.0.1:'))external.push(r.url());});
 await page.goto('http://127.0.0.1:8187/');
 const wait=async(pattern)=>page.waitForFunction(x=>new RegExp(x).test(document.querySelector('[role=status]')?.textContent??''),pattern,{timeout:12000});
 const btn=id=>page.locator('#'+id);
 const role=async id=>btn('demoRole').selectOption(id);
 const open=async id=>{await btn('pilotRequestId').evaluate((input,value)=>{input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));},id);await btn('openPilotRequest').click();await wait('تم تحميل الطلب');};
 await btn('loadPharmacies').click();await wait('صيدلية الاختبار');
 for(let i=0;i<4;i++){await btn('batch-'+i).selectOption(String(i));await btn('quantity-'+i).evaluate(input=>{input.value='2';input.dispatchEvent(new Event('input',{bubbles:true}));});assert.equal(await btn('quantity-'+i).inputValue(),'2');}
 await btn('submitReturnPilot').click();await wait('تم إرسال الطلب');
 const id=await btn('pilotRequestId').inputValue();
 await role('returns_manager');await open(id);
 await btn('move-pending_supervisor').click();await wait('بانتظار المشرف');
 await role('supervisor');await open(id);
 await btn('move-pending_market_manager').click();await wait('بانتظار مدير السوق');
 await role('market_manager');await open(id);
 await btn('move-pending_finance').click();await wait('بانتظار المالية');
 await role('finance');await open(id);
 await btn('approvePilotFinance').click();await wait('تم اعتماد المالية');
 const pending=page.waitForEvent('download');
 await btn('exportPilotExcel').click();
 const actual=await pending;
 assert.equal(actual.suggestedFilename(),'Returns-Pilot-'+id+'.xlsx');
 assert.equal(await actual.failure(),null);
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 if(process.env.RETURNS_DEMO_SCREENSHOT){await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:process.env.RETURNS_DEMO_SCREENSHOT,fullPage:true});}
 console.log('PASS: real Chromium used loopback only and downloaded workbook from synthetic approvals');
}finally{await browser.close();}
