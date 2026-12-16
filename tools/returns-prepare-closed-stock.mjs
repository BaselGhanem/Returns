// Materialize immutable stock for the already approved commercial team, without any login checks or changes.
import {applicationDefault,initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {decodeSalesMapping} from '../shared-sales-mapping.mjs';
import {readReturnsCatalogInput,adminReturnsCatalogStore} from '../staging/returns-team-firestore-store.mjs';
import {prepareClosedStockCatalog} from '../staging/spark-rollout-plan.mjs';
import {makeCompactProvision,provisionCatalogPage} from '../staging/returns-team-catalog-provision.mjs';
const check=(ok,msg)=>{if(!ok)throw Error(msg);};
const norm=x=>String(x??'').trim().toLocaleLowerCase('ar').replace(/\s+/g,' ');
const generic=x=>/^([اأإآ]خرين|[اأإآ]خرى|other|others)$/iu.test(x);
const args=process.argv.slice(2);
check(args.length===1&&args[0]==='--prepare-closed'&&!process.env.FIRESTORE_EMULATOR_HOST,'explicit-production-prepare-required');
const db=getFirestore(initializeApp({projectId:'dad-returns',credential:applicationDefault()}));
const [scope,mapping,gate]=await Promise.all([
 db.collection('returns_team_scopes').where('enabled','==',true).limit(101).get(),
 db.doc('returns_settings/sales_mapping').get(),
 db.doc('returns_team_control/current').get()
]);
check(gate.data()?.enabled!==true,'intake-already-open');
check(scope.size<=100,'scope-read-limit');
const keys=r=>[...new Set(scope.docs.map(d=>d.data()).filter(x=>x.role===r).map(x=>x.scopeKey))];
const reps=keys('representative'),sups=keys('supervisor');
check(reps.length===1&&sups.length===1&&!generic(reps[0])&&!generic(sups[0]),'expected-one-named-team');
const directory=decodeSalesMapping(mapping.data());
const chosen=directory.pairs.find(([rep,sup])=>norm(rep)===reps[0]&&norm(sup)===sups[0]);
check(chosen,'linked-team-not-in-approved-directory');
const catalog=await readReturnsCatalogInput(db);
const clean=prepareClosedStockCatalog(catalog,chosen);
if(!clean.ready){
 const reasons={};for(const h of clean.holds)reasons[h.reason]=(reasons[h.reason]??0)+1;
 console.log(JSON.stringify({prepared:false,count:clean.count,holds:reasons,intakeOpen:false},null,2));process.exitCode=2;
}else{
 const plan=makeCompactProvision(clean,catalog.revisions);
 check(plan.writes.length>0&&plan.writes.length<=9000,'one-team-plan-outside-write-budget');
 const checked=adminReturnsCatalogStore(db,{mappingRevision:directory.revision});
 let after=0,total=0;
 while(after!==null){
  const page=await provisionCatalogPage(plan,checked,{after,limit:80});
  after=page.next;total+=page.created+page.existing;
 }
 check(total===plan.writes.length,'catalog-readback-count-mismatch');
 check((await db.doc('returns_team_control/current').get()).data()?.enabled!==true,'intake-changed-after-preparation');
 console.log(JSON.stringify({prepared:true,accessChanged:false,intakeOpen:false,checked:total,pharmacies:clean.count.pharmacies,batches:clean.count.batches},null,2));
}
