import {test} from 'node:test';import assert from 'node:assert/strict';
import {prepareScopedPilot,prepareOneIntakeSeed} from '../staging/returns-live-setup-plan.mjs';
const hash='a'.repeat(64),file='upload_'+hash,repKey='ajwad',pharmacyCode='001',pharmacyName='Example',supervisorKey='lead';
const spec={pharmacyCode,repKey,email:'rep@example.test',uid:'rep',importIds:[file]};
const row=(saleId,saleDate,unitPrice,soldQty)=>({saleId,saleDate,unitPrice,soldQty,bonusQty:0,pharmacyCode,repKey,supervisorKey,productName:'Item',batch:'007',repPharmacyKey:'ajwad__001'});
const read=(rows)=>({manifest:async id=>({id,fileHash:hash,status:'completed',completedAt:1,hashAlgorithm:'SHA-256',documents:1,completedDocuments:1,records:rows.length}),
page:async (_p,after)=>after?[]:[{id:'chunk1',sourceUploadId:file,sourceFileHash:hash,pharmacyCode,pharmacyName,repKey,repPharmacyKey:'ajwad__001',records:rows}]});
test('seed exactly one imported batch and use the latest sale first',async()=>{
 const plan=await prepareScopedPilot(spec,read([row('1','2026-03-01',2,1),row('2','2026-02-01',1.5,3)]),()=>{});
 const result=await prepareOneIntakeSeed(plan,'item','007','trial_'+'b'.repeat(32));
 assert.equal(result.quantities,4);assert.equal(result.details.batch,'007');assert.equal(result.seed.finance[0].tiers[0].data.unitMicros,2000000);
 assert(!plan.rows[0].data.rowsJson.includes('unitPrice'));
 await assert.rejects(prepareOneIntakeSeed(plan,'item','999','trial_'+'b'.repeat(32)));
});
test('ambiguous prices on the same sale date are held out of the live intake setup',async()=>{
 const plan=await prepareScopedPilot(spec,read([row('1','2026-03-01',2,1),row('2','2026-03-01',1.5,3)]),()=>{});
 await assert.rejects(prepareOneIntakeSeed(plan,'item','007','trial_'+'b'.repeat(32)),/غير محسوم/);
});
