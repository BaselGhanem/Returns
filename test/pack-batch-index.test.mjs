import assert from 'node:assert/strict';
import {packBatchIndex} from '../staging/pack-batch-index.mjs';
const balance=(i,pharmacyCode='001')=>({pharmacyCode,itemName:'صنف تجريبي '+i,productKey:'item-'+i,batch:'000'+i,soldQty:8,bonusQty:2,expiryDates:['2020-01-01']});
const price=(i,pharmacyCode='001')=>({pharmacyCode,saleId:'sale-'+i,itemName:'صنف تجريبي '+i,batch:'000'+i,saleDate:'2022-01-01',unitPrice:2.15,paid:8,bonus:2});
const rows=Array.from({length:3500},(_,i)=>i);
const p={sourceUploads:['upload_second','upload_first'],
 assignments:[{pharmacyCode:'001',repKey:'rep',supervisorKey:'lead'}],conflicts:[{pharmacyCode:'002'}],
 balances:[...rows.map(i=>balance(i)),balance(0,'002')],priceSources:[...rows.map(i=>price(i)),price(0,'002')]};
const got=packBatchIndex(p,{maxBytes:16*1024});
assert.ok(got.repDocs.length>1);assert.ok(got.financeDocs.length>1);
assert.equal(got.repDocs.flatMap(x=>x.rows).length,3500);assert.equal(got.financeDocs.flatMap(x=>x.rows).length,3500);
assert.ok(got.repDocs.every(x=>x.pharmacyCode==='001'&&Buffer.byteLength(JSON.stringify(x),'utf8')<=16*1024));
assert.ok(got.financeDocs.every(x=>x.pharmacyCode==='001'&&Buffer.byteLength(JSON.stringify(x),'utf8')<=16*1024));
assert.ok(got.repDocs.flatMap(x=>x.rows).every(x=>x.totalPurchased===10&&!('unitPrice' in x)));
assert.ok(got.financeDocs.flatMap(x=>x.rows).every(x=>x.unitPrice===2.15));
assert.deepEqual(got.heldPharmacies,['002']);
assert.deepEqual(packBatchIndex({...p,sourceUploads:[...p.sourceUploads].reverse(),balances:[...p.balances].reverse(),priceSources:[...p.priceSources].reverse()},{maxBytes:16*1024}),got);
assert.notEqual(packBatchIndex(p,{maxBytes:16*1024}).generation,packBatchIndex(p,{maxBytes:32*1024}).generation);
console.log('PASS: stable generation, safe document sizes, prices kept out of rep files, ownership conflicts withheld.');
