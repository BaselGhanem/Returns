import fs from 'node:fs';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import * as XLSX from 'xlsx';
import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing';
import * as SDK from 'firebase/firestore';
import {sources} from './spark-combined.fixture.mjs';
import {prepareReservationPilot} from '../staging/spark-pilot-index.mjs';
import {stageScopedSeed} from '../staging/spark-seed-writer.mjs';
import {createPilotFirestore} from '../staging/spark-pilot-firestore.mjs';
import {createSparkWorkbench} from '../staging/spark-workbench.mjs';
import {mountSparkWorkbench} from '../staging/spark-workbench-ui.mjs';
import {readPharmacy} from '../staging/rep-pilot-view.mjs';
const {doc,getDoc,setDoc}=SDK;
const env=await initializeTestEnvironment({projectId:'demo-returns',firestore:{rules:fs.readFileSync('firestore.spark-combined.rules','utf8')}});
const {spec,store,supervisorKey}=sources(),{plan,ledger}=await prepareReservationPilot(spec,store),pharmacyId=plan.rows[0].id;
const sessions=[], workspaces=[];
const auth=(uid,email)=>env.authenticatedContext(uid,{email,email_verified:true,firebase:{sign_in_provider:'google.com'}}).firestore();
const nextId='ui-four-lines-001';
let downloaded;
function mount(user,role){
 const dom=new JSDOM('<!doctype html><html lang=ar dir=rtl><main id=app></main></html>');
 const page=dom.window.document, root=page.querySelector('#app');
 const api=createSparkWorkbench({db:user.db,sdk:SDK,uid:user.uid,role,idFactory:()=>nextId,
  exportPharmacy:async request=>{assert.equal(request.pharmacyId,pharmacyId);return readPharmacy(plan.rows[0].data);}});
 const ui=mountSparkWorkbench(root,api,{XLSX,download(book,name){downloaded={book,name};}});
 const find=(id)=>{const n=page.getElementById(id);assert.ok(n,'missing control '+id);return n};
 const click=async(id)=>{
  const control=find(id);assert.equal(control.disabled,false);
  control.click();
  const until=Date.now()+12000;
  while(root.querySelector('[role=status]').textContent==='عم نعالج الطلب...'){
    if(Date.now()>until)throw new Error('UI action timed out: '+id);
    await new Promise(resolve=>setTimeout(resolve,8));
  }
  return root.querySelector('[role=status]').textContent;
 };
 const set=(id,value)=>{find(id).value=String(value);};
 workspaces.push([ui,dom]);
 return {page,root,find,click,set,open:async()=>{set('pilotRequestId',nextId);assert.match(await click('openPilotRequest'),/تم تحميل الطلب/);}};
}
async function makeUser(uid,email,role,scopeKey){
 await env.withSecurityRulesDisabled(async c=>setDoc(doc(c.firestore(),'returns_access',email),{active:true,role,boundUid:uid,...(scopeKey?{scopeKey}:{})}));
 const user={uid,email,db:auth(uid,email)};sessions.push(user);
 return user;
}
try{
 await env.clearFirestore();
 const rep=await makeUser(spec.uid,spec.email,'representative',spec.repKey);
 const wrong=await makeUser('wrong','wrong@example.test','representative',spec.repKey);
 const manager=await makeUser('manager','manager@example.test','returns_manager');
 const supervisor=await makeUser('supervisor','supervisor@example.test','supervisor',supervisorKey);
 const market=await makeUser('market','market@example.test','market_manager');
 const finance=await makeUser('finance','finance@example.test','finance');
 const admin=await makeUser('admin','admin@example.test','admin');
 await env.withSecurityRulesDisabled(async c=>{
  const db=c.firestore();
  await setDoc(doc(db,'returns_pilot_generations',plan.generation),{...plan.binding,sealed:true,importIds:plan.importIds,pharmacyIds:[pharmacyId]});
  await setDoc(doc(db,'returns_pilot_generations',plan.generation,'pharmacies',pharmacyId),plan.rows[0].data);
 });
 assert.equal((await stageScopedSeed(admin.db,SDK,plan,ledger)).ready,true);
 await createPilotFirestore(admin.db,SDK).activate(plan,{confirmPilotOnly:true,expectedActiveGeneration:null});
 const outsider=mount(wrong,'representative');
 assert.match(await outsider.click('loadPharmacies'),/ما قدرنا نكمل/);assert.equal(outsider.page.getElementById('submitReturnPilot'),null);
 const r=mount(rep,'representative'),m=mount(manager,'returns_manager'),s=mount(supervisor,'supervisor'),k=mount(market,'market_manager'),f=mount(finance,'finance');
 assert.match(await r.click('loadPharmacies'),/صيدلية الاختبار/);
 for(let i=0;i<4;i++){r.set('batch-'+i,i);r.set('quantity-'+i,3);}
 r.set('batch-3',0);assert.match(await r.click('submitReturnPilot'),/الباتش موجود/);
 r.set('batch-3',3);r.set('quantity-3',5);assert.match(await r.click('submitReturnPilot'),/الكمية المتبقية/);
 r.set('quantity-3',3);assert.match(await r.click('submitReturnPilot'),/تم إرسال الطلب/);
 await m.open();
 assert.match(await m.click('move-returned_to_rep'),/اكتب سبب الارجاع/);
 m.set('pilotReturnReason','راجع الكمية');assert.match(await m.click('move-returned_to_rep'),/معاد للمندوب/);
 await r.open();r.set('adjust-0',2);assert.match(await r.click('correctPilot'),/تم حفظ التصحيح/);
 assert.match(r.root.textContent,/سطر 1 \| كمية 2/);
 await m.open();assert.match(await m.click('move-pending_supervisor'),/بانتظار المشرف/);
 await s.open();assert.match(await s.click('move-pending_market_manager'),/بانتظار مدير السوق/);
 await k.open();assert.match(await k.click('move-pending_finance'),/بانتظار المالية/);
 await f.open();f.set('bonus-0',1);assert.match(await f.click('approvePilotFinance'),/لازم يطابق/);
 f.set('bonus-0',0);assert.match(await f.click('approvePilotFinance'),/تم اعتماد المالية/);
 const approved=(await getDoc(doc(finance.db,'spark_return_requests',nextId))).data();
 assert.equal(approved.status,'approved_for_export');assert.equal(approved.finance.amountMicros,36000000);
 await assertFails(getDoc(doc(rep.db,'spark_return_requests',nextId)));
 assert.match(await f.click('exportPilotExcel'),/تم تنزيل الملف/);
 assert.equal(downloaded.name,'Returns-Pilot-'+nextId+'.xlsx');
 const wb=XLSX.read(XLSX.write(downloaded.book,{type:'buffer',bookType:'xlsx'}),{type:'buffer'});
 const rows=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
 assert.equal(rows.length,4);assert.equal(rows[0]['كود الصيدلية'],'001');assert.equal(rows.reduce((n,x)=>n+x['القيمة بالدينار'],0),36);
 assert.equal((await getDoc(doc(finance.db,'spark_return_requests',nextId))).data().status,'approved_for_export');
 console.log('PASS: actual DOM controls and Firestore emulator drove four-line submit, correction, role approvals, and XLSX export');
}finally{for(const [ui,dom] of workspaces){ui.close();dom.window.close();}await env.cleanup();}
