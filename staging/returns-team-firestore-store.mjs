// Trusted admin adapter. Accepts a Firestore Admin SDK database, not a browser session.
const collections=['spark_batch_ledger','spark_finance_ledger','team_batch_ledger','team_finance_ledger'];
const data=s=>s.exists?s.data():null;
const guard=(ok,why)=>{if(!ok)throw Object.assign(Error(why),{code:why});};
const stamp=v=>typeof v?.toMillis==='function'?v.toMillis():null;
const source=(d)=>({id:d.id,documents:d.data().documents,records:d.data().records,completedAtMs:stamp(d.data().completedAt)});
const receipt=(x)=>JSON.stringify([x.id,x.documents,x.records,x.completedAtMs]);
const stable=(rows)=>rows.map(receipt).sort().join('|');
const importsQuery=db=>db.collection('returns_imports').where('status','==','completed');
const pilotClosed=d=>!d||d.enabled!==true||(stamp(d.expiresAt)!==null&&stamp(d.expiresAt)<=Date.now());
export async function readReturnsCatalogInput(db,{maxChunks=12000}={}){
 guard(Number.isSafeInteger(maxChunks)&&maxChunks>0&&maxChunks<=12000,'invalid-source-budget');
 const [complete,profileDocs,proofDocs,scopeDocs,teamSwitch,pilot]=await Promise.all([
  importsQuery(db).get(),db.collection('returns_access').get(),db.collection('returns_approval_identities').get(),
  db.collection('returns_team_scopes').get(),db.doc('returns_team_control/current').get(),db.doc('returns_workflow_control/single_trial').get()
 ]);
 guard(data(teamSwitch)?.enabled!==true&&pilotClosed(data(pilot)),'intake-must-be-closed');
 const manifests=complete.docs.map(d=>({id:d.id,...d.data()}));
 const expected=manifests.reduce((n,m)=>{
  guard(Number.isSafeInteger(m.documents)&&m.documents>0,'invalid-source-revision');
  return n+m.documents;
 },0);
 guard(expected>0&&expected<=maxChunks,'source-read-budget-exceeded');
 const revisions=complete.docs.map(source);
 guard(revisions.every(v=>Number.isSafeInteger(v.completedAtMs)&&v.completedAtMs>0),'missing-completion-receipt');
 const chunks=[];
 for(const importDoc of manifests){
  const q=db.collection('returns_sales_chunks').where('sourceUploadId','==',importDoc.id).limit(importDoc.documents+1);
  const snapshot=await q.get();
  guard(snapshot.size===importDoc.documents,'incomplete-source-snapshot');
  chunks.push(...snapshot.docs.map(d=>({id:d.id,...d.data()})));
 }
 const latest=await importsQuery(db).get();
 guard(stable(revisions)===stable(latest.docs.map(source)),'sales-changed-during-read');
 const proofs=new Map(proofDocs.docs.map(d=>[d.id,d.data()])),scopes=new Map(scopeDocs.docs.map(d=>[d.id,d.data()]));
 const roles=[],identityHolds=[];
 for(const row of profileDocs.docs){
  const p=row.data(),v=proofs.get(row.id),s=scopes.get(row.id);
  if(!['representative','supervisor','returns_manager','market_manager','finance'].includes(p.role)||p.active!==true)continue;
  if(v?.role!==p.role||typeof v.uid!=='string'||!v.uid){identityHolds.push({role:p.role,reason:'unverified-google-account'});continue;}
  if(['representative','supervisor'].includes(p.role)&&(s?.role!==p.role||s.enabled!==true||!s.scopeKey)){identityHolds.push({role:p.role,reason:'missing-approved-scope'});continue;}
  roles.push({role:p.role,boundUid:v.uid,scopeKey:s?.scopeKey||'',active:true});
 }
 return {imports:manifests,chunks,roles,revisions,identityHolds};
}
export function adminReturnsCatalogStore(db,{mappingRevision=null}={}){
 return {transaction:run=>db.runTransaction(async tx=>run({
  readPreconditions:async sourceRevisions=>{
   const mapping=mappingRevision===null?null:await tx.get(db.doc('returns_settings/sales_mapping'));
   const [gate,pilot,imports,...counts]=await Promise.all([
    tx.get(db.doc('returns_team_control/current')),tx.get(db.doc('returns_workflow_control/single_trial')),
    tx.get(importsQuery(db)),...collections.map(k=>tx.get(db.collection(k).limit(1))),
    tx.get(db.collectionGroup('reservations').limit(1)),tx.get(db.collectionGroup('charges').limit(1))
   ]);
   return {teamGateClosed:data(gate)?.enabled!==true&&pilotClosed(data(pilot)),sourcesUnchanged:(mappingRevision===null||mapping?.data()?.revision===mappingRevision)&&stable(sourceRevisions)===stable(imports.docs.map(source)),
    legacyReservations:counts[0].size,legacyFinanceEntries:counts[1].size,teamReservations:counts[2].size+counts[4].size,teamFinanceEntries:counts[3].size+counts[5].size};
  },
  readCatalog:async path=>data(await tx.get(db.doc(path.join('/')))),
  createExclusive:(path,row)=>tx.create(db.doc(path.join('/')),row)
 }))};
}
