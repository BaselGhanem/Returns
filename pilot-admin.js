import {db,doc,collection,where,query,limit,getDocFromServer,orderBy,documentId,startAfter,runTransaction,serverTimestamp} from './firebase.js';
import {getDocsFromServer} from 'https://www.gstatic.com/firebasejs/10.11.0/firebase-firestore.js';
import {requireReturnsAuth} from './auth.js';
import {createPilotFirestore} from './staging/spark-pilot-firestore.mjs';
import {preparePilot,stagePilot} from './staging/spark-pilot-index.mjs';

const get=id=>document.getElementById(id),status=get('status');
const controls=['scope','prepare','stage','activate','revoke'].map(get);
const imports=get('imports'), pharmacy=get('pharmacy');
const budget=9000, retryReserve=240; // explicit temporary admin scan cap; uploads, reservations and billing unchanged.
const store=createPilotFirestore(db,{doc,collection,where,query,orderBy,documentId,startAfter,limit,getDocsFromServer,getDocFromServer,runTransaction,serverTimestamp});
function boundedPilotReader(source, onProgress, pause = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  const maxPage = 40, maxRetries = 6;
  let fetched = 0, retries = 0;
  return {
    ...source,
    async readChunks(uploadId, after, size) {
      const rows = [];
      let cursor = after;
      while (rows.length < size) {
        const count = Math.min(maxPage, size - rows.length);
        let part;
        for (let attempt = 0; ; attempt++) {
          try {
            part = await source.readChunks(uploadId, cursor, count);
            break;
          } catch (error) {
            const code = String(error?.code || '').split('/').pop();
            if (!['unavailable', 'deadline-exceeded'].includes(code) || attempt >= 2 || retries >= maxRetries) throw error;
            retries++;
            onProgress(fetched, true);
            await pause(600 * 2 ** attempt);
          }
        }
        rows.push(...part);
        fetched += part.length;
        onProgress(fetched, false);
        if (part.length < count) break;
        cursor = part.at(-1).id;
      }
      return rows;
    }
  };
}
let context=null, plan=null, ready=false,running=false,authEpoch=0;
const check=(valid,error)=>{if(!valid)throw new Error(error)};
function dirty(){plan=null;ready=false;get('checks').hidden=true;get('approve').checked=false;}
async function run(fn){
  if(running)return;running=true;
  controls.forEach(el=>el.disabled=true);
  try{check(await requireReturnsAuth(['admin']),'admin-required');await fn();}
  catch(e){status.textContent='ما اكتملت الخطوة: '+(e.code==='permission-denied'?'قواعد التفعيل غير متاحة للحساب او المشروع':e.message);}
  finally{running=false;controls.forEach(el=>el.disabled=false);get('activate').disabled=!ready;}
}
function readSelection(){return Array.from(imports.querySelectorAll('input:checked')).map(el=>el.value);}
function displayBudget(){
 const ids=readSelection(),est=context?.uploads.filter(x=>ids.includes(x.id)).reduce((n,x)=>n+x.documents+2,0)??0;
 get('budget').textContent='القراءات المتوقعة للملفات المختارة: '+est.toLocaleString('en')+' | الحد لهذه التجربة: '+budget.toLocaleString('en');
 return est;
}
get('email').addEventListener('input',()=>{authEpoch++;dirty();context=null;get('pick').hidden=true;});
get('uid').addEventListener('input',()=>{authEpoch++;dirty();context=null;get('pick').hidden=true;});
pharmacy.addEventListener('change',dirty);
imports.addEventListener('change',()=>{dirty();displayBudget();});
get('scope').onclick=()=>run(async()=>{
  const epoch=++authEpoch;
  dirty();context=null;get('pick').hidden=true;get('quota').checked=false;
  const email=get('email').value.trim().toLowerCase(),uid=get('uid').value.trim();
  check(/^[^@\s/]+@[^@\s/]+$/.test(email)&&/^[A-Za-z0-9_-]{1,128}$/.test(uid),'تحقق من البريد ورقم التعريف');
  const user=(await getDocFromServer(doc(db,'returns_access',email))).data();
  check(user?.active===true&&user.role==='representative'&&typeof user.displayName==='string','ما في مندوب فعال بهاد البريد');
  const repKey=user.displayName.trim().toLocaleLowerCase('ar').replace(/\s+/g,' ');
  const [p,u]=await Promise.all([
   getDocsFromServer(query(collection(db,'returns_pharmacies'),where('repKey','==',repKey),limit(30))),
   getDocsFromServer(query(collection(db,'returns_imports'),where('status','==','completed'),limit(9)))
  ]);
  check(epoch===authEpoch,'تغير الحساب خلال التحميل');
  check(u.size>0&&u.size<=8,'حدد دفعات الرفع بشكل يدوي؛ عدد الملفات خارج حد التجربة');
  const pharmacies=new Map();
  for(const d of p.docs){const row=d.data();if(row.repKey===repKey&&typeof row.pharmacyCode==='string'&&row.pharmacyCode&&row.pharmacyName)pharmacies.set(row.pharmacyCode,row.pharmacyName);}
  check(pharmacies.size>0,'ما في صيدليات مفهرسة لهاد المندوب');
  pharmacy.replaceChildren(new Option('اختار صيدلية واحدة',''));
  for(const [code,name] of [...pharmacies].sort((a,b)=>a[1].localeCompare(b[1],'ar')))pharmacy.add(new Option(name+' | '+code,code));
  const uploads=u.docs.map(d=>({id:d.id,...d.data()})).filter(v=>v.status==='completed'&&v.id==='upload_'+v.fileHash&&Number.isSafeInteger(v.documents)&&v.documents>0&&v.completedDocuments===v.documents);
  check(uploads.length===u.size,'في ملف من دون بيانات اعتماد كاملة');
  imports.replaceChildren();
  context={email,uid,repKey,uploads};
  for(const [i,row] of uploads.entries()){
   const label=document.createElement('label'), checkbox=document.createElement('input');
   checkbox.type='checkbox';checkbox.value=row.id;
   const date=row.completedAt?.toDate?.();
   label.append(checkbox,' '+(date?date.toLocaleString('en-GB',{timeZone:'Asia/Amman'}):'ملف '+(i+1))+' | الدفعات '+row.documents+' ');
   imports.append(label,document.createElement('br'));
  }
  displayBudget();get('pick').hidden=false;status.textContent='تم التحقق من حساب المندوب. اختار الصيدلية والملفات بشكل صريح.';
});
get('prepare').onclick=()=>run(async()=>{
  const epoch=authEpoch, active=context;
  dirty();const ids=readSelection(),p=pharmacy.value,est=displayBudget();
  check(active&&p&&ids.length>0&&est>0&&est+retryReserve<=budget&&get('quota').checked,'اختار الصيدلية والملفات وراجع حد القراءات');
  status.textContent='عم نقرأ دفعات المبيعات المعتمدة...';
  const expected = est - ids.length * 2;
  const reader = boundedPilotReader(store, (fetched, retrying) => {
    status.textContent = 'تمت قراءة '+fetched+' من '+expected+' دفعة.'+(retrying?' انقطع الاتصال، عم نعيد آخر دفعة صغيرة.':' ما تم حفظ او تفعيل شي.');
  });
  const target=await preparePilot({...active,importIds:ids,pharmacyCodes:[p],maxSourceReads:budget-retryReserve},reader);
  check(epoch===authEpoch&&p===pharmacy.value&&ids.join('|')===readSelection().join('|'),'تغير نطاق التجربة');
  plan=target;
  const row=plan.rows[0].data;
  get('result').textContent=row.pharmacyName+' | عدد الباتشات: '+JSON.parse(row.rowsJson).length+' | الحساب: '+plan.binding.email;
  get('checks').hidden=false;status.textContent='المعاينة جهزت محليا فقط. ما تم حفظ او تفعيل شي.';
});
get('stage').onclick=()=>run(async()=>{
  check(plan?.rows.length===1,'جهز معاينة صيدلية واحدة اولا');
  const target=plan;const result=await stagePilot(target,store,{maxWrites:5});
  check(plan===target&&result.ready,'التجهيز غير مكتمل');
  ready=true;status.textContent='المعاينة انحفظت. لسه ما تفعّلت.';
});
get('activate').onclick=()=>run(async()=>{
  check(ready&&plan?.rows.length===1&&get('approve').checked,'أكد نطاق الحساب والصيدلية');
  await store.activate(plan,{confirmPilotOnly:true,expectedActiveGeneration:null});
  const live=(await getDocFromServer(doc(db,'returns_pilot_control','active'))).data();
  check(live?.generation===plan.generation,'تعذر التأكد من التفعيل');
  status.textContent='القراءة تفعّلت لهاد الحساب والصيدلية فقط.';
});
get('revoke').onclick=()=>run(async()=>{
  const live=(await getDocFromServer(doc(db,'returns_pilot_control','active'))).data();
  if(!live){status.textContent='ما في معاينة مفعلة.';return;}
  check(confirm('وقف القراءة للتجربة الحالية؟'),'ما تغير شي');
  await store.disable(live.generation);
  check(!(await getDocFromServer(doc(db,'returns_pilot_control','active'))).exists(),'تعذر التأكد من الإيقاف');
  status.textContent='تم ايقاف القراءة. المبيعات والطلبات ما تغيرت.';
});
(async()=>{
  try{
    if(!await requireReturnsAuth(['admin'])){status.textContent='هاي الصفحة بتحتاج تسجيل دخول ادمن.';return;}
    get('tool').hidden=false;get('activate').disabled=true;status.textContent='جاهز لتحديد حساب الاختبار.';
  }catch{status.textContent='تعذر التحقق من الدخول.';}
})();
