import {auth,db,doc,collection,query,where,limit,orderBy,documentId,startAfter,getDocFromServer,runTransaction,serverTimestamp,Timestamp} from '../firebase.js';
import {getDocsFromServer} from 'https://www.gstatic.com/firebasejs/10.11.0/firebase-firestore.js';
import {requireReturnsAuth} from '../auth.js';
import {enhanceCombobox} from '../returns-combobox.mjs';
import {createPilotFirestore} from './spark-pilot-firestore.mjs';
import {stagePilot} from './spark-pilot-index.mjs';
import {balanceId} from './spark-reservation-seed.mjs';
import {readPharmacy} from './rep-pilot-view.mjs';
import {prepareScopedPilot,prepareOneIntakeSeed} from './returns-live-setup-plan.mjs';
const by=id=>document.getElementById(id), status=by('setupStatus'), batchPick=by('setupBatch');
const ui=ids=>ids.map(by);
const commands=ui(['readReturnsStock','saveStock','openIntake']);
const store=createPilotFirestore(db,{doc,collection,where,query,orderBy,documentId,startAfter,limit,getDocsFromServer,getDocFromServer,runTransaction,serverTimestamp});
const gateRef=doc(db,'returns_workflow_control','single_trial');
const POINTER=doc(db,'returns_pilot_control','active');
const assert=(v,m)=>{if(!v)throw Error(m);};
const same=(a,b)=>{if(Object.is(a,b))return true;if(!a||!b||typeof a!=='object'||typeof b!=='object')return false;const keys=Object.keys(a);return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&same(a[k],b[k]));};
let busy=false, plan=null, choice=null, ready=false, original=null, selectedRows=[], adminUid=null;
enhanceCombobox(batchPick,{placeholder:'ابحث باسم الصنف أو الباتش...'});
function clearChoice(){choice=null;ready=false;by('seedConfirm').checked=false;by('openConfirm').checked=false;by('seedControls').hidden=true;by('activateControls').hidden=true;}
async function requireAdmin(){
 const actor=await requireReturnsAuth(['admin']);
 assert(actor&&actor.uid===adminUid&&auth.currentUser?.uid===adminUid,'جلسة الأدمن تغيرت.');
}
async function run(work){
 if(busy)return;busy=true;commands.forEach(x=>x.disabled=true);batchPick.disabled=true;
 try{await requireAdmin();await work();}
 catch(e){status.textContent='ما اكتملت الخطوة: '+(e.code==='permission-denied'?'قواعد تجهيز الطلب المحدود غير منشورة أو الحساب غير مخول.':e.message);}
 finally{busy=false;commands.forEach(x=>x.disabled=false);batchPick.disabled=false;}
}
async function server(ref){const v=await getDocFromServer(ref);return v.exists()?v.data():null;}
async function completed(){
 const snap=await getDocsFromServer(query(collection(db,'returns_imports'),where('status','==','completed'),limit(9)));
 assert(snap.size>=1&&snap.size<=8,'عدد ملفات الرفع المعتمدة خارج حد التجربة.');
 return snap.docs.map(d=>d.id).sort();
}
async function checkLatest(){
 const ids=await completed();assert(ids.join('|')===plan.importIds.join('|'),'تم اعتماد ملف مبيعات جديد بعد الفحص. اعد تجهيز الصيدلية قبل التفعيل.');
}
by('readReturnsStock').onclick=()=>run(async()=>{
 clearChoice();plan=null;selectedRows=[];by('setupBatchField').hidden=true;
 original=await server(POINTER);
 assert(original?.pharmacyIds?.length===1,'جهز معاينة قراءة لصيدلية واحدة قبل بدء الاختبار.');
 const scope=await server(doc(db,'returns_pilot_generations',original.generation));
 assert(scope?.sealed&&scope.uid&&scope.email&&scope.repKey,'بيانات المندوب المعتمد ناقصة.');
 const existing=await server(doc(db,'returns_pilot_generations',original.generation,'pharmacies',original.pharmacyIds[0]));
 const pharmacy=readPharmacy(existing);
 const importIds=await completed();
 const reader={
  manifest:id=>store.readManifest(id),
  page:async(code,after,cap,fetched)=>{
   const parts=[where('pharmacyCode','==',code),orderBy(documentId())];
   if(after)parts.push(startAfter(after));parts.push(limit(cap));
   for(let retry=0;;retry++){
    try{const docs=(await getDocsFromServer(query(collection(db,'returns_sales_chunks'),...parts))).docs;
      return docs.map(d=>({...d.data(),id:d.id}));}
    catch(e){if(!['unavailable','deadline-exceeded'].includes(e.code)||retry>=1)throw e;status.textContent='انقطع الاتصال بعد '+fetched+' مستند. عم نعيد نفس الدفعة مرة واحدة.';await new Promise(r=>setTimeout(r,700));}
   }
  }
 };
 status.textContent='عم نقرأ الصيدلية من كل الملفات المعتمدة...';
 plan=await prepareScopedPilot({uid:scope.uid,email:scope.email,repKey:scope.repKey,pharmacyCode:pharmacy.code,importIds},reader,(read,matched)=>{
  status.textContent='تم فحص '+read+' مستند لهاي الصيدلية؛ '+matched+' منها ضمن الرفع المعتمد.';
 });
 await requireAdmin();assert((await server(POINTER))?.generation===original.generation,'معاينة الصيدلية تغيرت خلال الفحص.');
 selectedRows=JSON.parse(plan.rows[0].data.rowsJson);
 batchPick.replaceChildren(new Option('اختار الصنف والباتش',''));
 selectedRows.forEach((v,i)=>batchPick.add(new Option(v.productName+' | '+v.batch+' | مبيع '+v.totalPurchased,String(i))));
 by('setupBatchField').hidden=false;
 status.textContent='تم ربط '+selectedRows.length+' باتش مع كل الملفات المكتملة ('+plan.importIds.length+'). ما تم حفظ أو فتح أي طلب.';
});
batchPick.addEventListener('change',()=>run(async()=>{
 const index=batchPick.value;clearChoice();
 if(index===''||!plan)return;
 const row=selectedRows[Number(index)];
 assert(row,'اختار باتش موجود.');
 const k=await balanceId(plan.rows[0].data.pharmacyCode,row.productKey,row.batch);
 const requestId='trial_'+k.slice(0,32);
 choice=await prepareOneIntakeSeed(plan,row.productKey,row.batch,requestId);
 by('seedSummary').textContent=choice.details.pharmacyName+' | '+row.productName+' | '+row.batch+' | الكمية التاريخية '+choice.quantities;
 by('seedControls').hidden=false;status.textContent='رصيد الباتش والسعر التاريخي تحققوا من المصدر. ما انحفظ شي.';
}));
async function sameOrCreate(ref,data,clockKey=''){
 return runTransaction(db,async tx=>{
  const old=await tx.get(ref);
  if(old.exists()){
   const actual={...old.data()};if(clockKey)delete actual[clockKey];
   assert(same(actual,data),'في تجهيز مختلف محفوظ مسبقا. ما استبدلناه.');
   return;
  }
  tx.set(ref,clockKey?{...data,[clockKey]:serverTimestamp()}:data);
 });
}
by('saveStock').onclick=()=>run(async()=>{
 assert(plan&&choice&&by('seedConfirm').checked,'راجع الصيدلية والباتش وأكد نطاق التجربة.');
 await checkLatest();
 assert(!await server(gateRef),'في نافذة اختبار مسجلة مسبقا. ما فتحنا نافذة ثانية.');
 const state=await server(POINTER);
 assert([original.generation,plan.generation].includes(state?.generation),'المعاينة المعتمدة تغيرت.');
 if(state.generation!==plan.generation){
  const gen=await stagePilot(plan,store,{maxWrites:5});assert(gen.ready,'معاينة الدفعات الجديدة ما انحفظت.');
  await store.activate(plan,{confirmPilotOnly:true,expectedActiveGeneration:state.generation});
  assert((await server(POINTER))?.generation===plan.generation,'تعذر التأكد من فهرس الرفع الحالي.');
 }
 const row=choice.seed.assignments[0], stock=choice.seed.stock[0], price=choice.seed.finance[0];
 const tasks=[
  [doc(db,'spark_pharmacy_assignments',row.id),row.data,''],
  [doc(db,'spark_batch_balances',stock.id),stock.data,''],
  [doc(db,'spark_finance_prices',price.id),price.data,''],
  ...price.tiers.map(x=>[doc(db,'spark_finance_prices',price.id,'tiers',x.id),x.data,'']),
  [doc(db,'returns_workflow_exports',choice.requestId),choice.details,'createdAt']
 ];
 for(const [ref,data,clock] of tasks){await requireAdmin();await sameOrCreate(ref,data,clock);}
 await sameOrCreate(doc(db,'returns_pilot_seed_receipts',plan.generation),{generation:plan.generation,total:tasks.length},'verifiedAt');
 ready=true;by('activateControls').hidden=false;status.textContent='تم تجهيز الرصيد فقط. ما انفتح الإدخال وما انعمل طلب.';
});
by('openIntake').onclick=()=>run(async()=>{
 assert(plan&&choice&&ready&&by('openConfirm').checked,'أكد فتح طلب واحد فقط بعد تجهيز الرصيد.');
 await checkLatest();await requireAdmin();
 const payload={enabled:true,expiresAt:Timestamp.fromMillis(Date.now()+60*60*1000),updatedAt:serverTimestamp(),requestId:choice.requestId,generation:plan.generation,pharmacyId:choice.details.pharmacyId,balanceId:choice.details.balanceId,actors:{representative:plan.binding.uid}};
 await runTransaction(db,async tx=>{const previous=await tx.get(gateRef);assert(!previous.exists(),'في تجربة مسجلة؛ ما تم استبدالها.');tx.set(gateRef,payload);});
 const check=await server(gateRef);assert(check?.enabled&&check.requestId===choice.requestId&&check.actors.representative===plan.binding.uid,'تعذر التأكد من تفعيل الإدخال.');
 ready=false;by('activateControls').hidden=true;status.textContent='اتفعل إدخال طلب واحد للمندوب لمدة ساعة. ما تم إرسال أي مرتجع بعد.';
});
const actor=await requireReturnsAuth(['admin']);
if(actor){adminUid=actor.uid;by('setupControls').hidden=false;status.textContent='جاهز لقراءة الصيدلية المخصصة للمندوب.';}
else status.textContent='صفحة التجهيز تحتاج الدخول بحساب أدمن.';
