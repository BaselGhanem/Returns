import {enhanceCombobox} from './returns-combobox.mjs';
import {db,doc,collection,where,query,limit,getDocFromServer,orderBy,documentId,startAfter,runTransaction,serverTimestamp} from './firebase.js';
import {getDocsFromServer} from 'https://www.gstatic.com/firebasejs/10.11.0/firebase-firestore.js';
import {requireReturnsAuth} from './auth.js';
import {createPilotFirestore} from './staging/spark-pilot-firestore.mjs';
import {stagePilot} from './staging/spark-pilot-index.mjs';

const get=id=>document.getElementById(id),status=get('status');
const controls=['scope','prepare','stage','activate','revoke'].map(get);
const imports=get('imports'), pharmacy=get('pharmacy');
enhanceCombobox(pharmacy,{placeholder:'اكتب اسم الصيدلية أو كودها...'});
const budget=850; // explicit temporary admin scan cap; uploads, reservations and billing unchanged.
const store=createPilotFirestore(db,{doc,collection,where,query,orderBy,documentId,startAfter,limit,getDocsFromServer,getDocFromServer,runTransaction,serverTimestamp});
async function prepareScopedPilot(spec, read, progress, digest = async value =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value))))].map(x=>x.toString(16).padStart(2,'0')).join('')) {
  const {email,uid,repKey,pharmacyCode}=spec;
  const importIds=[...spec.importIds].sort();
  const limit=601, pageSize=40, selected=new Map(), saleIds=new Set(), balances=new Map();
  let fetched=0, matched=0, cursor=null, pharmacyName=null, supervisorKey=null;
  const key=x=>typeof x==='string'&&x.length<=200&&x.trim()===x&&x.length>0;
  const assert=(condition,message)=>{if(!condition)throw new Error(message);};
  assert(key(repKey)&&key(pharmacyCode)&&key(email)&&key(uid)&&importIds.length>0&&new Set(importIds).size===importIds.length,'نطاق الاختبار غير صالح');
  for(const id of importIds){
    const m=await read.manifest(id);
    assert(m?.id===id&&m.status==='completed'&&m.hashAlgorithm==='SHA-256'&&m.completedAt&&id==='upload_'+m.fileHash&&
      Number.isSafeInteger(m.documents)&&m.documents>0&&m.documents===m.completedDocuments&&Number.isSafeInteger(m.records)&&m.records>=m.documents,
      'بيانات اعتماد احد الملفات مش مكتملة');
    selected.set(id,{manifest:m,docs:0,rows:0});
  }
  const visited=new Set();
  while(fetched<limit){
    const count=Math.min(pageSize,limit-fetched);
    const part=await read.page(pharmacyCode,cursor,count,fetched);
    assert(Array.isArray(part)&&part.length<=count,'نتيجة قراءة غير متوقعة');
    if(!part.length)break;
    fetched+=part.length;
    assert(fetched<limit,'الصيدلية تجاوزت سقف 600 مستند. اختار صيدلية ثانية للفحص.');
    for(const chunk of part){
      assert(key(chunk.id)&&!visited.has(chunk.id)&&chunk.pharmacyCode===pharmacyCode,'تكرار او اختلاف في دفعات الصيدلية');
      visited.add(chunk.id);
      const s=selected.get(chunk.sourceUploadId);
      if(!s)continue;
      assert(chunk.sourceFileHash===s.manifest.fileHash&&chunk.repKey===repKey&&key(chunk.pharmacyName)&&
        Array.isArray(chunk.records)&&chunk.records.length>0&&chunk.records.length<=160,'ربط الصيدلية بالمندوب او ملف الرفع مختلف');
      assert(pharmacyName===null||pharmacyName===chunk.pharmacyName,'اسم الصيدلية مختلف بين الملفات');
      pharmacyName=chunk.pharmacyName;
      s.docs++;
      matched++;
      for(const row of chunk.records){
        const {saleId,productName,batch,soldQty,bonusQty}=row;
        assert([saleId,productName,batch,row.supervisorKey].every(key)&&!saleIds.has(saleId)&&row.pharmacyCode===pharmacyCode&&
          row.repKey===repKey&&row.repPharmacyKey===chunk.repPharmacyKey,'بيانات صنف ناقصة او مكررة');
        assert(supervisorKey===null||supervisorKey===row.supervisorKey,'مشرف الصيدلية مختلف بين الملفات');
        supervisorKey=row.supervisorKey;
        assert([soldQty,bonusQty,soldQty+bonusQty].every(n=>Number.isSafeInteger(n)&&n>=0)&&soldQty+bonusQty>0,'كمية بيع غير صالحة');
        saleIds.add(saleId);
        s.rows++;
        const productKey=productName.toLocaleLowerCase('ar').replace(/\s+/g,' ');
        const k=JSON.stringify([productKey,batch]);
        const line=balances.get(k)||{productName,productKey,batch,totalPurchased:0};
        line.totalPurchased+=soldQty+bonusQty;
        assert(Number.isSafeInteger(line.totalPurchased),'كمية الباتش خارج النطاق');
        balances.set(k,line);
      }
    }
    progress(fetched,matched);
    cursor=part.at(-1).id;
    if(part.length<count)break;
  }
  assert([...selected.values()].every(s=>s.docs<=s.manifest.documents&&s.rows<=s.manifest.records),'دفعات الصيدلية ما بتطابق سجلات الرفع');
  const batches=[...balances.entries()].sort((a,b)=>a[0].localeCompare(b[0])).map(x=>x[1]);
  assert(batches.length>0,'ما في باتشات لهاي الصيدلية بالملفات المختارة');
  const binding={uid,email,repKey};
  const data={pharmacyCode,pharmacyName,rowsJson:JSON.stringify(batches)};
  assert(new TextEncoder().encode(JSON.stringify(data)).length<=180000,'معاينة الصيدلية اكبر من الحد');
  const rows=[{id:await digest(pharmacyCode),data}];
  return {generation:await digest({schema:1,binding,importIds,rows}),binding,importIds,rows,expectedReads:limit+importIds.length,processed:saleIds.size};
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
 const ids=readSelection(),est=ids.length?601+240+ids.length:0;
 get('budget').textContent='سقف الفحص للصيدلية المختارة شامل إعادة المحاولة: '+est.toLocaleString('en')+' قراءة';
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
  check(active&&p&&ids.length>0&&est>0&&est<=budget&&get('quota').checked,'اختار الصيدلية والملفات وراجع حد القراءات');
  status.textContent='عم نقرأ دفعات الصيدلية فقط...';
  const reader = {
    manifest: id => store.readManifest(id),
    page: async (code, after, size, fetched) => {
      const fields = [where('pharmacyCode','==',code),orderBy(documentId())];
      if(after)fields.push(startAfter(after));
      fields.push(limit(size));
      for(let attempt=0;;attempt++){
        try{
          return (await getDocsFromServer(query(collection(db,'returns_sales_chunks'),...fields))).docs.map(d=>({...d.data(),id:d.id}));
        }catch(error){
          if(!['unavailable','deadline-exceeded'].includes(String(error?.code||'').split('/').pop())||attempt>=2||retries>=6)throw error;
          retries++;
          status.textContent='قرأنا '+fetched+' مستند للصيدلية. عم نعيد آخر دفعة بعد انقطاع الاتصال.';
          await new Promise(resolve=>setTimeout(resolve,600*2**attempt));
        }
      }
    }
  };
  let retries=0;
  const target=await prepareScopedPilot({...active,importIds:ids,pharmacyCode:p},reader,(fetched,matched)=>{
    status.textContent='قرأنا '+fetched+' مستند للصيدلية. '+matched+' منها بالملفات المعتمدة.';
  });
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
