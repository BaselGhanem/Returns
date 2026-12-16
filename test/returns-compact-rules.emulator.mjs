import fs from 'node:fs';
import assert from 'node:assert/strict';
import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing';
import {doc,getDoc,setDoc} from 'firebase/firestore';
import {submitSparkReturn, moveSparkReturn,correctSparkReturn,rejectSparkReturn} from '../staging/spark-long-client.mjs';
import {listSparkBatches,loadSparkAvailability} from '../staging/spark-representative-workspace.mjs';
import {actOnSparkRequest,readSparkInbox} from '../staging/spark-role-workspace.mjs';
const test=await initializeTestEnvironment({projectId:'demo-returns',firestore:{rules:fs.readFileSync('firestore.returns-compact.candidate.rules','utf8')}});
const actors=[
 ['rep','representative','rep-1'],['other','representative','rep-2'],['mgr','returns_manager',''],
 ['sup','supervisor','sup-1'],['other-sup','supervisor','sup-2'],['market','market_manager',''],['fin','finance','']
];
const actor=id=>{const [boundUid,role,scopeKey]=actors.find(x=>x[0]===id);return {boundUid,role,scopeKey,active:true};};
const db=id=>test.authenticatedContext(id,{email:id+'@example.test',email_verified:true,firebase:{sign_in_provider:'google.com'}}).firestore();
const rep=db('rep'),fin=db('fin'),mgr=db('mgr'),sup=db('sup'),market=db('market');
const ids=['a','b','c','d'],pg='catalog',otherPg='other-catalog',stock='team_stock_pages',prices='team_finance_pages';
const rows=(page,quantity=1)=>ids.map(balanceId=>({balanceId,catalogPage:page,quantity}));
const one=(balanceId,catalogPage,quantity=1)=>[{balanceId,catalogPage,quantity}];
const pick=async (id,req)=>{const out=await readSparkInbox(db(id),actor(id));const row=out.find(x=>x.id===req);assert.ok(row);return row;};
try {
 await test.clearFirestore();
 await test.withSecurityRulesDisabled(async c=>{
  const db=c.firestore(), put=(data,...path)=>setDoc(doc(db,...path),data);
  await put({enabled:true,schemaVersion:2},'returns_team_control','current');
  for(const [id,role,scopeKey] of actors){
   await put({displayName:id,active:true,role,owner:false},'returns_access',id+'@example.test');
   await put({role,uid:id},'returns_approval_identities',id+'@example.test');
   if(scopeKey)await put({role,scopeKey,enabled:true},'returns_team_scopes',id+'@example.test');
  }
  const amounts=Object.fromEntries(ids.map(k=>[k,{totalPurchased:5,productName:'Sample '+k,batch:'0007'}]));
  const pricing=Object.fromEntries(ids.map(k=>[k,{paidCapacity:4,bonusCapacity:1,tiers:[{start:0,end:2,prefixMicros:0,unitMicros:1500000},{start:2,end:4,prefixMicros:3000000,unitMicros:1000000}]}]));
  await put({schemaVersion:2,pharmacyId:'p1',repKey:'rep-1',supervisorKey:'sup-1',page:0,entries:amounts},stock,pg);
  await put({schemaVersion:2,pharmacyId:'p1',scale:1000000,page:0,entries:pricing},prices,pg);
  await put({schemaVersion:2,pharmacyId:'p2',repKey:'rep-2',supervisorKey:'sup-2',page:0,entries:amounts},stock,otherPg);
  await put({enabled:true,repKey:'rep-1',supervisorKey:'sup-1',pharmacyName:'Example One',pharmacyCode:'0001'},'team_pharmacy_assignments','p1');
 });
 const listing=await listSparkBatches(rep,actor('rep'),'p1');assert.equal(listing.rows.length,4);
 assert.equal(listing.rows[0].catalogPage,pg);
 await assertFails(getDoc(doc(rep,stock,otherPg)));
 await assertFails(getDoc(doc(rep,prices,pg)));
 await assertFails(listSparkBatches(rep,{...actor('rep'),scopeKey:'rep-2'},'p2'));
 await assert.rejects(submitSparkReturn(rep,'rep',{requestId:'wrong',pharmacyId:'p1',lines:one('a',otherPg)}));
 assert.equal((await loadSparkAvailability(rep,actor('rep'),'a',pg)).available,5);
 await submitSparkReturn(rep,'rep',{requestId:'full',pharmacyId:'p1',lines:rows(pg,3)});
 await actOnSparkRequest(mgr,actor('mgr'),await pick('mgr','full'),{action:'approve'});
 assert.ok(!(await readSparkInbox(db('other-sup'),actor('other-sup'))).some(x=>x.id==='full'));
 await actOnSparkRequest(sup,actor('sup'),await pick('sup','full'),{action:'approve'});
 await actOnSparkRequest(market,actor('market'),await pick('market','full'),{action:'approve'});
 const approved=await actOnSparkRequest(fin,actor('fin'),await pick('fin','full'),{action:'approve',splits:ids.map(()=>({paid:3,bonus:0}))});
 assert.equal(approved.amountMicros,16000000);
 const races=await Promise.allSettled(['rush1','rush2'].map(requestId=>submitSparkReturn(rep,'rep',{requestId,pharmacyId:'p1',lines:one('a',pg,2)})));
 assert.equal(races.filter(r=>r.status==='fulfilled').length,1);
 const winner=races[0].status==='fulfilled'?'rush1':'rush2';
 assert.equal((await loadSparkAvailability(rep,actor('rep'),'a',pg)).available,0);
 await moveSparkReturn(mgr,winner,{revision:0,status:'returned_to_rep',reason:'review'});
 await correctSparkReturn(rep,winner,{revision:1,quantities:[1]});
 assert.equal((await loadSparkAvailability(rep,actor('rep'),'a',pg)).available,1);
 await rejectSparkReturn(mgr,winner,{revision:2,reason:'not eligible'});
 assert.equal((await loadSparkAvailability(rep,actor('rep'),'a',pg)).available,2);
 await assert.rejects(rejectSparkReturn(mgr,winner,{revision:2,reason:'repeat'}));
 await submitSparkReturn(rep,'rep',{requestId:'bulk-correction',pharmacyId:'p1',lines:rows(pg,1)});
 await moveSparkReturn(mgr,'bulk-correction',{revision:0,status:'returned_to_rep',reason:'review all'});
 await correctSparkReturn(rep,'bulk-correction',{revision:1,quantities:[2,2,2,2]});
 assert.equal((await loadSparkAvailability(rep,actor('rep'),'d',pg)).available,0);
 await rejectSparkReturn(mgr,'bulk-correction',{revision:2,reason:'close'});
 assert.equal((await loadSparkAvailability(rep,actor('rep'),'d',pg)).available,2);
 await submitSparkReturn(rep,'rep',{requestId:'second-finance',pharmacyId:'p1',lines:rows(pg,2)});
 await actOnSparkRequest(mgr,actor('mgr'),await pick('mgr','second-finance'),{action:'approve'});
 await actOnSparkRequest(sup,actor('sup'),await pick('sup','second-finance'),{action:'approve'});
 await actOnSparkRequest(market,actor('market'),await pick('market','second-finance'),{action:'approve'});
 const finish=await actOnSparkRequest(fin,actor('fin'),await pick('fin','second-finance'),{action:'approve',splits:ids.map(()=>({paid:1,bonus:1}))});
 assert.equal(finish.amountMicros,4000000);
 await test.withSecurityRulesDisabled(c=>setDoc(doc(c.firestore(),'returns_team_control','current'),{enabled:false,schemaVersion:2}));
 await assertFails(getDoc(doc(rep,stock,pg)));
 await assertFails(getDoc(doc(fin,prices,pg)));
 console.log('PASS: compact four-line workflow, finance price tiers, scope and pricing isolation, concurrent cap, correction, release, closed gate.');
} finally {await test.clearFirestore(); await test.cleanup();}
