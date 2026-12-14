import assert from 'node:assert/strict';
import {projectCompletedSales} from '../staging/completed-sales-projection.mjs';
const hash='a'.repeat(64),id='upload_'+hash,m={id,fileHash:hash,status:'completed',records:2,documents:2,completedDocuments:2};
const c=(i,repKey='rep-a')=>{
 const row={saleId:'sale-'+i,repKey,supervisorKey:'sup',pharmacyCode:'0001',repPharmacyKey:repKey+'__0001',productName:'Demo',batch:'007',expiryDate:'2020-01-01',soldQty:3,bonusQty:1};
 return {id:'chunk-'+i,sourceUploadId:id,sourceFileHash:hash,repKey,pharmacyCode:'0001',repPharmacyKey:row.repPharmacyKey,records:[row]};
};
const p=projectCompletedSales([m],[c(1),c(2),{...c(3),sourceUploadId:'unapproved'}]);
assert.equal(p.balances.length,1);assert.equal(p.balances[0].soldQty,6);assert.equal(p.balances[0].bonusQty,2);
assert.equal(p.balances[0].batch,'007');assert.equal(p.assignments[0].repKey,'rep-a');assert.equal(p.processed,2);
assert.throws(()=>projectCompletedSales([m],[c(1)]),{code:'incomplete-snapshot'});
assert.throws(()=>projectCompletedSales([m],[c(1),c(1)]),{code:'invalid-chunk'});
const conflict=projectCompletedSales([m],[c(1),c(2,'rep-b')]);
assert.equal(conflict.assignments.length,0);assert.equal(conflict.conflicts.length,1);
console.log('PASS: completed-only projection, exact totals, no duplicate chunks, retain batch zeros, never guess scope');
