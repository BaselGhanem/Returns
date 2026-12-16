import assert from 'node:assert/strict';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {readReturnsCatalogInput,adminReturnsCatalogStore} from '../staging/returns-team-firestore-store.mjs';
import {prepareSparkRollout} from '../staging/spark-rollout-plan.mjs';
import {makeCompactProvision,provisionCatalogPage} from '../staging/returns-team-catalog-provision.mjs';
if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('emulator-only');
const app=initializeApp({projectId:'demo-returns'});
const db=getFirestore(app);
try{
 const hash='f'.repeat(64),upload='upload_'+hash,roleRows=[['rep','representative','r'],['sup','supervisor','s'],['mgr','returns_manager'],['market','market_manager'],['fin','finance']];
 const write=db.batch();
 for(const [uid,role,scopeKey] of roleRows){
  write.set(db.doc('returns_access/'+uid+'@example.test'),{active:true,role});
  write.set(db.doc('returns_approval_identities/'+uid+'@example.test'),{uid,role});
  if(scopeKey)write.set(db.doc('returns_team_scopes/'+uid+'@example.test'),{enabled:true,role,scopeKey});
 }
 write.set(db.doc('returns_workflow_control/single_trial'),{enabled:true,expiresAt:Timestamp.fromMillis(1000)});
 write.set(db.doc('returns_team_control/current'),{enabled:false,schemaVersion:2});
 write.set(db.doc('returns_imports/'+upload),{status:'completed',fileHash:hash,completedDocuments:1,documents:1,records:1,completedAt:Timestamp.now()});
 const row={saleId:'sale-1',pharmacyCode:'0001',repPharmacyKey:'r__0001',repKey:'r',supervisorKey:'s',productName:'Sample',batch:'007',soldQty:9,bonusQty:2,saleDate:'2026-01-01',unitPrice:1.25};
 write.set(db.doc('returns_sales_chunks/synthetic'),{sourceUploadId:upload,sourceFileHash:hash,pharmacyCode:row.pharmacyCode,pharmacyName:'Sample pharmacy',repPharmacyKey:row.repPharmacyKey,repKey:row.repKey,records:[row]});
 await write.commit();
 const input=await readReturnsCatalogInput(db);
 assert.deepEqual(input.identityHolds,[]);
 const plan=makeCompactProvision(prepareSparkRollout(input),input.revisions);
 const store=adminReturnsCatalogStore(db);
 assert.equal(plan.schemaVersion,2);
 const [a,b]=await Promise.all([provisionCatalogPage(plan,store),provisionCatalogPage(plan,store)]);
 assert.equal(a.created+b.created,3);
 assert.equal(a.existing+b.existing,3);
 assert.equal(Object.values((await db.collection('team_stock_pages').get()).docs[0].data().entries)[0].totalPurchased,11);
 assert.equal((await db.doc('returns_team_control/current').get()).data().enabled,false);
 const anyPage=(await db.collection('team_stock_pages').limit(1).get()).docs[0];
 const nested=anyPage.ref.collection('reservations').doc('synthetic-reservation');
 await nested.set({reserved:1});
 await assert.rejects(provisionCatalogPage(plan,store),/existing-ledger-needs-reconciliation/);
 await nested.delete();
 await db.doc('spark_batch_ledger/legacy').set({reserved:1});
 await assert.rejects(provisionCatalogPage(plan,store),/existing-ledger-needs-reconciliation/);
 console.log('PASS: admin prepares and idempotently creates a catalog from completed uploads, with legacy and team intake closed.');
}finally{await deleteApp(app);}
