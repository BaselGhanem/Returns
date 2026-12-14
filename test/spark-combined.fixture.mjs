export function sources(ambiguous=false){
 const hash='a'.repeat(64), importId='upload_'+hash, code='001';
 const repKey='rep-scope',supervisorKey='supervisor-scope',repPharmacyKey=repKey+'__'+code;
 const records=[0,1,2,3].flatMap(i=>[0,1].map(j=>({
  saleId:'sale-'+i+'-'+j, pharmacyCode:code,repKey,supervisorKey,repPharmacyKey,
  productName:'Item '+i,batch:'Batch-00'+i,soldQty:j?3:1,bonusQty:0,
  saleDate:j&&!ambiguous?'2022-02-01':'2022-03-01',unitPrice:(i+1)+(j?1:0)
 })));
 const spec={importIds:[importId],pharmacyCodes:[code],repKey,email:'rep@example.test',uid:'rep-uid',maxSourceReads:5};
 const store={readManifest:async id=>({id,status:'completed',hashAlgorithm:'SHA-256',completedAt:1,fileHash:hash,documents:1,completedDocuments:1,records:8}),
  readChunks:async()=>[{id:'chunk-1',sourceUploadId:importId,sourceFileHash:hash,repPharmacyKey,repKey,supervisorKey,pharmacyCode:code,pharmacyName:'صيدلية الاختبار',records}]};
 return {spec,store,repKey,supervisorKey};
}
