// Prepares only the one linked team; never opens intake or submits a return.
import {applicationDefault,initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {decodeSalesMapping} from '../shared-sales-mapping.mjs';
import {readReturnsCatalogInput,adminReturnsCatalogStore} from '../staging/returns-team-firestore-store.mjs';
import {prepareSparkRollout} from '../staging/spark-rollout-plan.mjs';
import {makeCompactProvision,provisionCatalogPage} from '../staging/returns-team-catalog-provision.mjs';
const need=(ok,msg)=>{if(!ok)throw Error(msg);};
const key=x=>String(x??'').trim().toLocaleLowerCase('ar').replace(/\s+/g,' ');
const args=process.argv.slice(2);
need(args.length===1&&args[0]==='--prepare'&&!process.env.FIRESTORE_EMULATOR_HOST&&!process.env.FIREBASE_AUTH_EMULATOR_HOST,'explicit-production-prepare-required');
const app=initializeApp({projectId:'dad-returns',credential:applicationDefault()});
const db=getFirestore(app), auth=getAuth(app);
const roleOrder=['representative','supervisor'];
const collections={scope:'returns_team_scopes',user:'returns_access',proof:'returns_approval_identities'};
const ref=(k,id)=>db.collection(collections[k]).doc(id);
const mappingRef=db.doc('returns_settings/sales_mapping'), gateRef=db.doc('returns_team_control/current'), legacyRef=db.doc('returns_workflow_control/single_trial');
const isClosed=(gate,legacy)=>gate?.enabled!==true&&(legacy?.enabled!==true||(legacy?.expiresAt?.toMillis?.()??Infinity)<=Date.now());
const [enabled,profiles]=await Promise.all([
 db.collection(collections.scope).where('enabled','==',true).limit(101).get(),
 db.collection(collections.user).where('active','==',true).limit(101).get()
]);
need(enabled.size<=100&&profiles.size<=100,'lookup-budget-exceeded');
const seeds=enabled.docs.map(d=>({...d.data(),id:d.id}));
need(new Set(seeds.map(s=>JSON.stringify([s.role,s.scopeKey]))).size===2,'expected-exactly-one-linked-team');
const scopes=roleOrder.map(role=>{
 const links=seeds.filter(s=>s.role===role);
 need(links.length>0&&links[0].scopeKey&&links.every(s=>s.scopeKey===links[0].scopeKey),'ambiguous-linked-team');
 const scopeKey=links[0].scopeKey;
 const matches=profiles.docs.filter(d=>d.data().role===role&&key(d.data().displayName)===scopeKey);
 need(matches.length===1,'active-account-not-unique-for-'+role);
 const id=matches[0].id;
 need(id===key(id)&&id.includes('@'),'invalid-profile-email');
 return {id,role,scopeKey,sourceId:links.find(s=>s.id===id)?.id??links[0].id};
});
const claim=await Promise.all(scopes.map(async s=>{
 let google;
 try{google=await auth.getUserByEmail(s.id);}catch(e){if(e.code==='auth/user-not-found')throw Error(s.role+'-must-sign-in-with-google-once');throw e;}
 const provider=google.providerData.find(p=>p.providerId==='google.com'&&key(p.email)===s.id);
 need(!google.disabled&&google.emailVerified===true&&key(google.email)===s.id&&provider&&google.uid,s.role+'-has-no-verified-google-login');
 return google.uid;
}));
need(claim[0]!==claim[1],'same-google-identity-for-two-roles');
await db.runTransaction(async tx=>{
 const [m,g,l,...others]=await Promise.all([mappingRef,gateRef,legacyRef,...scopes.flatMap(s=>[...['scope','user','proof'].map(k=>ref(k,s.id)),ref('scope',s.sourceId)])].map(d=>tx.get(d)));
 const gate=g.data();
 need(isClosed(gate,l.data()),'intake-already-open');
 need(!g.exists||gate?.schemaVersion===2,'existing-control-is-not-v2');
 const mapping=decodeSalesMapping(m.data());
 need(mapping.pairs.some(([a,b])=>key(a)===scopes[0].scopeKey&&key(b)===scopes[1].scopeKey),'team-no-longer-matches-approved-directory');
 const additions=[],scopesToCreate=[];
 for(let i=0;i<2;i++){
  const [s,p,v,source]=others.slice(i*4,i*4+4),row=scopes[i];
  const matching=d=>d?.enabled===true&&d.role===row.role&&d.scopeKey===row.scopeKey;
  need(matching(source.data())&&(!s.exists||matching(s.data())),'scope-changed');
  if(!s.exists)scopesToCreate.push(row);
  need(p.data()?.active===true&&p.data()?.role===row.role&&key(p.data()?.displayName)===row.scopeKey,'active-role-or-name-changed');
  need(!v.exists||(v.data()?.uid===claim[i]&&v.data()?.role===row.role),'existing-identity-does-not-match');
  if(!v.exists)additions.push({id:row.id,role:row.role,uid:claim[i]});
 }
 for(const row of scopesToCreate)tx.create(ref('scope',row.id),{role:row.role,scopeKey:row.scopeKey,enabled:true,updatedAt:FieldValue.serverTimestamp()});
 for(const a of additions)tx.create(ref('proof',a.id),{role:a.role,uid:a.uid,confirmedAt:FieldValue.serverTimestamp()});
 if(!g.exists)tx.create(gateRef,{schemaVersion:2,enabled:false,updatedAt:FieldValue.serverTimestamp()});
});
const catalog=await readReturnsCatalogInput(db);
const readiness=prepareSparkRollout(catalog,{coveredOnly:true});
if(!readiness.ready){
 const reasons={};
 for(const h of readiness.holds)reasons[h.reason]=(reasons[h.reason]??0)+1;
 console.log(JSON.stringify({prepared:false,count:readiness.count,missingRoles:readiness.missingRoles,holds:reasons},null,2));
 process.exitCode=2;
}else{
 const plan=makeCompactProvision(readiness,catalog.revisions);
 need(plan.writes.length>0&&plan.writes.length<=9000,'one-team-plan-outside-write-budget');
 const store=adminReturnsCatalogStore(db);
 let after=0,created=0,total=0;
 while(after!==null){
  const out=await provisionCatalogPage(plan,store,{after,limit:80});
  after=out.next;created+=out.created;total+=out.created+out.existing;
 }
 need(total===plan.writes.length,'operator-readback-count-mismatch');
 const control=(await gateRef.get()).data();
 need(control?.schemaVersion===2&&control.enabled===false,'intake-not-closed');
 console.log(JSON.stringify({prepared:true,intakeOpen:false,created,checked:total,pharmacies:readiness.count.pharmacies,batches:readiness.count.batches},null,2));
}
