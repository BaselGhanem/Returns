#!/usr/bin/env node
// This command never opens intake. Without --apply it only produces redacted readiness counts.
import {applicationDefault,initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {readReturnsCatalogInput,adminReturnsCatalogStore} from '../staging/returns-team-firestore-store.mjs';
import {prepareSparkRollout} from '../staging/spark-rollout-plan.mjs';
import {makeCompactProvision,provisionCatalogPage} from '../staging/returns-team-catalog-provision.mjs';
const args=process.argv.slice(2), project=args.find(x=>x.startsWith('--project='))?.slice(10);
const coveredOnly=args.includes('--covered-only');
const apply=args.find(x=>x.startsWith('--apply='))?.slice(8),after=Number(args.find(x=>x.startsWith('--after='))?.slice(8)||0);
const pages=Number(args.find(x=>x.startsWith('--pages='))?.slice(8)??1);
const allowed=args.every(x=>/^--project=(dad-returns|demo-returns)$/.test(x)||/^--apply=[a-f0-9]{64}$/.test(x)||/^--after=\d+$/.test(x)||/^--pages=\d+$/.test(x)||x==='--covered-only');
if(args.filter(x=>x==='--covered-only').length>1||args.filter(x=>x.startsWith('--apply=')).length>1||args.filter(x=>x.startsWith('--project=')).length!==1||args.filter(x=>x.startsWith('--after=')).length>1||args.filter(x=>x.startsWith('--pages=')).length>1||!Number.isSafeInteger(pages)||pages<1||pages>90||!allowed||!['dad-returns','demo-returns'].includes(project)||Boolean(process.env.FIRESTORE_EMULATOR_HOST)!==(project==='demo-returns')||(!apply&&args.some(x=>x.startsWith('--after=')||x.startsWith('--pages='))))throw Error('invalid-target-or-arguments');
const db=getFirestore(initializeApp(project==='demo-returns'?{projectId:project}:{projectId:project,credential:applicationDefault()}));
const catalog=await readReturnsCatalogInput(db), ready=prepareSparkRollout(catalog,{coveredOnly});
const holdCounts={};
for(const problem of [...ready.holds,...(coveredOnly?[]:catalog.identityHolds)]){const k=problem.reason;holdCounts[k]=(holdCounts[k]||0)+1;}
const report={scope:project,coverage:coveredOnly?'confirmed-teams-only':'all-teams',ready:ready.ready&&(coveredOnly||catalog.identityHolds.length===0),count:ready.count,missingRoles:ready.missingRoles,holds:holdCounts,excludedPharmacies:ready.excluded.length,excludedUnconfirmedProfiles:coveredOnly?catalog.identityHolds.length:0};
if(!report.ready){console.log(JSON.stringify(report,null,2));process.exitCode=2;}
else{
 const plan=makeCompactProvision(ready,catalog.revisions);
 if(apply){
  if(project==='dad-returns'&&plan.count.documents>18000)throw Error('compact-plan-exceeds-reserved-spark-write-budget');
  if(apply!==plan.revision)throw Error('approved-plan-revision-changed');
  const store=adminReturnsCatalogStore(db);
  let next=after,created=0,existing=0,done=0;
  for(;done<pages&&next!==null;done++){
   const progress=await provisionCatalogPage(plan,store,{after:next});
   created+=progress.created;existing+=progress.existing;next=progress.next;
   console.error(JSON.stringify({completedPage:done+1,next,created,existing}));
  }
  report.page={pages:done,created,existing,next,total:plan.writes.length,revision:plan.revision};
 }
 console.log(JSON.stringify({...report,planRevision:plan.revision,catalogDocuments:plan.count.documents},null,2));
}
