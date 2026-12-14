import test from 'node:test';
import assert from 'node:assert/strict';
import {preparePilot,stagePilot} from '../staging/spark-pilot-index.mjs';

function fixture(){
 const hash='a'.repeat(64), id='upload_'+hash, other='upload_'+'b'.repeat(64);
 const common={pharmacyCode:'P1',repKey:'R1',supervisorKey:'S1',repPharmacyKey:'R1_P1',productName:'Synthetic sample', batch:'B1',soldQty:4,bonusQty:2,unitPrice:998,invoiceNumber:'sensitive'};
 const chunk={id:'C1',repPharmacyKey:'R1_P1',pharmacyCode:'P1',pharmacyName:'Synthetic Pharmacy',repKey:'R1',sourceUploadId:id,sourceFileHash:hash,records:[{...common,saleId:'1'},{...common,saleId:'2'}]};
 const manifests=new Map([[id,{id,fileHash:hash,hashAlgorithm:'SHA-256',status:'completed',completedAt:1,documents:1,completedDocuments:1,records:2}],[other,{id:other,status:'paused'}]]);
 const calls=[],chunks=[chunk],saved=new Map();
 let initialized=false,sealed=false;
 const store={
  readManifest:async key=>{calls.push(['manifest',key]);return manifests.get(key);},
  readChunks:async (key,after,n)=>{calls.push(['chunk',key,after,n]);return chunks.filter(c=>c.sourceUploadId===key&&(!after||c.id>after)).slice(0,n);},
  initialize:async()=>{const was=initialized;initialized=true;return !was;},
  putImmutable:async (_,r)=>{const was=saved.has(r.id);saved.set(r.id,r);return !was;},
  seal:async()=>{const was=sealed;sealed=true;return !was;}
 };
 const spec={importIds:[id],pharmacyCodes:['P1'],repKey:'R1',email:'pilot@example.test',uid:'pilot-uid',maxSourceReads:3};
 return {spec,calls,store,other,chunks,manifests,saved};
}

test('approved uploads only, exact totals, source counts, no price fields',async()=>{
 const {spec,store,calls}=fixture();
 const p=await preparePilot(spec,store);
 assert.equal(p.expectedReads,3);
 assert.equal(p.processed,2);
 assert.deepEqual(JSON.parse(p.rows[0].data.rowsJson),[{productName:'Synthetic sample',productKey:'synthetic sample',batch:'B1',totalPurchased:12}]);
 assert.deepEqual(calls.map(x=>x[1]),[spec.importIds[0],spec.importIds[0]]);
 assert.ok(!/unitPrice|invoiceNumber|998/.test(JSON.stringify(p.rows)));
 assert.equal(p.generation,(await preparePilot(spec,store)).generation);
});

test('paused import, wrong scope, insufficient budget, drift, surplus chunks rejected',async()=>{
 const {spec,store,other,chunks,manifests}=fixture();
 await assert.rejects(preparePilot({...spec,importIds:[other]},store),/unapproved/);
 await assert.rejects(preparePilot({...spec,repKey:'other'},store),/unassigned/);
 await assert.rejects(preparePilot({...spec,maxSourceReads:2},store),/budget/);
 const m=manifests.get(spec.importIds[0]);
 m.records++;
 await assert.rejects(preparePilot(spec,store),/incomplete-source-snapshot/);
 m.records--;
 chunks.push({...chunks[0],id:'C2'});
 await assert.rejects(preparePilot(spec,store),/unexpected-source-page/);
});

test('conflicting owners never become visible',async()=>{
 const {spec,store,chunks,manifests}=fixture();
 const m=manifests.get(spec.importIds[0]);
 m.documents=2;m.completedDocuments=2;m.records=3;
 chunks.push({...chunks[0],id:'C2',repKey:'another',records:[{...chunks[0].records[0],repKey:'another',saleId:'new'}]});
 await assert.rejects(preparePilot({...spec,maxSourceReads:4},store),/unassigned-or-ambiguous/);
});

test('pause/resume without duplicate writes and verify seal only after documents',async()=>{
 const {spec,store,saved}=fixture();
 const p=await preparePilot(spec,store);
 assert.deepEqual(await stagePilot(p,store,{maxWrites:1}),{ready:false,written:1,checked:0,total:1});
 assert.equal(saved.size,0);
 assert.deepEqual(await stagePilot(p,store,{maxWrites:2}),{ready:true,written:2,checked:1,total:1});
 assert.deepEqual(await stagePilot(p,store,{maxWrites:2}),{ready:true,written:0,checked:1,total:1});
});