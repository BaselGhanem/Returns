import {enhanceCombobox} from '../returns-combobox.mjs';
import {auth,db,doc,getDocFromServer,collection,query,where,limit,orderBy,runTransaction,serverTimestamp,updateDoc} from '../firebase.js';
import {getDocsFromServer} from 'https://www.gstatic.com/firebasejs/10.11.0/firebase-firestore.js';
import {requireReturnsAuth,logoutReturns} from '../auth.js';
import {launchSingleTrial} from './returns-live-guard.mjs';
import {createReturnsLiveWorkbench,allowedMoves} from './returns-live-workbench.mjs';
import {balanceId} from './spark-reservation-seed.mjs';
const requiredRole=document.body.dataset.expectedRole||'';
const loginUrl=new URL('../login.html',import.meta.url).href;
const panel=document.getElementById('trialControls'), status=document.getElementById('trialStatus'), who=document.getElementById('trialIdentity');
const element=(tag,text)=>{const x=document.createElement(tag);if(text)x.textContent=text;return x;};
const read=async (...path)=>{const snap=await getDocFromServer(doc(db,...path));return snap.exists()?snap.data():null;};
const stages={pending_returns_manager:'عند رئيس قسم الطلبيات',pending_supervisor:'عند المشرف',pending_market_manager:'عند مدير السوق',pending_finance:'عند المالية',approved_for_export:'معتمد للمعاينة والتصدير التجريبي',returned_to_rep:'مرجع للمندوب',returned_to_returns_manager:'مرجع لرئيس قسم الطلبيات'};
const moves={pending_supervisor:'أرسل للمشرف',pending_market_manager:'أرسل لمدير السوق',pending_finance:'أرسل للمالية',returned_to_rep:'ارجع للمندوب',returned_to_returns_manager:'ارجع لرئيس قسم الطلبيات'};
const explain=e=>({
 'trial-closed-or-account-changed':'التجربة مقفلة لهالحساب أو انتهى وقتها.',
 'trial-account-required':'ادخل بحساب Google المختار للاختبار.',
 'approval-role-mismatch':'هالصفحة مخصصة لدور تاني. ارجع لصفحة الدخول بحساب الدور المطلوب.',
 'missing-request':'بعد ما في طلب متاح لهالدور.',
 'finance-cap-exceeded':'تقسيم المدفوع والبونص بيتجاوز الكمية المتاحة لكل نوع.',
 'finance-price-on-hold':'السعر التاريخي غير محسوم. ما تم اعتماد الطلب.',
 'permission-denied':'الخادم لم يسمح بالعملية أو إن الطلب مش عند دورك.',
 'quantity-exceeds-remaining':'الكمية أكبر من المتاح لهالباتش.',
 'stale-finance-request':'الطلب تغير. ارجع حدثه قبل الاعتماد.',
 'outside-live-trial':'الطلب خارج نطاق التجربة.',
 'return-reason-required':'اكتب سبب الإرجاع.',
 'finance-split-mismatch':'مجموع الكمية والبونص لازم يطابق كمية الطلب.'
}[e.code||e.message]||'ما اكتملت الخطوة. تحقق من حالة الطلب قبل إعادة المحاولة.');
let epoch=0, busy=false,current=null;
document.getElementById('trialExit').onclick=async()=>{++epoch;panel.replaceChildren();try{await logoutReturns();location.replace(loginUrl);}catch{status.textContent='تعذر تسجيل الخروج.';}};
const button=(text,fn,target)=>{const b=element('button',text);b.type='button';b.onclick=async()=>{
 if(busy)return;busy=true;const k=epoch;Array.from(panel.querySelectorAll('button')).forEach(x=>x.disabled=true);
 try{await fn();}catch(e){if(k===epoch)status.textContent=explain(e);}finally{busy=false;if(k===epoch)Array.from(panel.querySelectorAll('button')).forEach(x=>x.disabled=false);}
};target.append(b);return b;};
const field=(label,type,value)=>{const wrap=element('label',label), v=element(type==='textarea'?'textarea':'input');if(type!=='textarea')v.type=type;if(type==='number'){v.min='0';v.step='1';v.max='1000000000';}if(type==='textarea')v.maxLength=500;if(value!==undefined)v.value=value;wrap.append(v);panel.append(wrap);return v;};
async function boot(){
 const k=++epoch;panel.replaceChildren();who.textContent='ما في جلسة اختبار فعالة.';
 try{
  const actor=await requireReturnsAuth([]);if(!actor)throw Object.assign(new Error(),{code:'trial-account-required'});
  if(requiredRole&&actor.role!==requiredRole)throw Object.assign(new Error(),{code:'approval-role-mismatch'});
  const session=await launchSingleTrial({readActor:()=>requireReturnsAuth([]), currentUid:()=>auth.currentUser?.uid, readGate:id=>read('returns_workflow_control',id)});
  if(k!==epoch)return;
  const b=session.binding,{role,requestId}=b;
  if(requiredRole&&role!==requiredRole)throw Object.assign(new Error(),{code:'approval-role-mismatch'});
  const sdk={doc,collection,query,where,limit,orderBy,getDocFromServer,getDocsFromServer,runTransaction,serverTimestamp,updateDoc};
  const work=createReturnsLiveWorkbench({db,sdk,session,exportPharmacy:async request=>{
    const d=await read('returns_workflow_exports',request.id);
    if(!d||d.pharmacyId!==b.pharmacyId||d.balanceId!==b.balanceId)throw Error('outside-live-trial');
    return {code:d.pharmacyCode,name:d.pharmacyName,rows:[{productName:d.productName,productKey:d.productKey,batch:d.batch}]};
  }});
  who.textContent=actor.displayName;
  const renderRequest=async row=>{
   if(k!==epoch)return;current=row;panel.replaceChildren();
   status.textContent=stages[row.status]||'حالة غير متوقعة';
   panel.append(element('p','رقم التجربة: '+requestId),element('p','نوع المرتجع: '+(row.returnType==='expired'?'منتهي الصلاحية':'بضاعة جيدة')+' | الكمية: '+row.lines[0].quantity));
   if(row.note)panel.append(element('p','ملاحظة المندوب: '+row.note));
   if(row.reason)panel.append(element('p','سبب الارجاع: '+row.reason));
   button('تحديث الحالة',load,panel);
   if(requiredRole){
    try{
     const item=await read('returns_workflow_exports',requestId);
     if(k!==epoch||current!==row)return;
     if(item?.pharmacyId!==b.pharmacyId||item?.balanceId!==b.balanceId)throw Error('approval-details-unavailable');
     panel.append(element('p',item.pharmacyName+' | '+item.productName+' | باتش '+item.batch));
    }catch(e){
     if(k!==epoch||current!==row)return;
     status.textContent='ما قدرنا نتحقق من تفاصيل الباتش. الاعتماد مقفول لهالطلب. حدّث الحالة بعد تفعيل القواعد.';
     return;
    }
   }
   if(role==='representative'&&row.status==='returned_to_rep'){
    const qty=field('الكمية المعدلة','number',row.lines[0].quantity);
    button('إعادة إرسال بعد التصحيح',async()=>{await work.correct(current,[qty.valueAsNumber]);await load();},panel);
   }
   const actions=allowedMoves(role,row.status);
   if(actions.length){const reason=field('سبب الإرجاع (عند الإرجاع)','textarea');
    for(const next of actions)button(moves[next],async()=>{await work.move(current,next,reason.value);panel.replaceChildren();status.textContent=(next.startsWith('returned_')?'تم ارجاع الطلب.':'تم ارسال الطلب للدور التالي.')+' رقم التجربة: '+requestId;button('تحديث الحالة',load,panel);},panel);
   }
   if(role==='finance'&&row.status==='pending_finance'){
    const paid=field('الكمية المدفوعة','number',row.lines[0].quantity), bonus=field('البونص','number',0);
    button('اعتماد مالي تجريبي',async()=>{await work.approve(current,[{paid:paid.valueAsNumber,bonus:bonus.valueAsNumber}]);await load();},panel);
   }
   if(['returns_manager','finance'].includes(role)&&row.status==='approved_for_export')button('تنزيل Excel تجريبي',async()=>{
    if(!window.XLSX)throw Error('excel-unavailable');
    const book=await work.exportWorkbook(current,window.XLSX);
    window.XLSX.writeFile(book,'RETURNS-TRIAL-NOT-FOR-BILLING.xlsx');
   },panel);
  };
  async function load(){const r=await work.openRequest(requestId);await renderRequest(r);}
  if(role==='representative'){
   const pharmacy=await work.readPilot(b.pharmacyId);
   let matched=null;
   for(const row of pharmacy.rows){if(await balanceId(pharmacy.code,row.productKey,row.batch)===b.balanceId){matched=row;break;}}
   if(k!==epoch)return;
   if(!matched)throw Error('outside-live-trial');
   status.textContent='مسموح بتجربة طلب واحد على باتش واحد.';
   panel.append(element('p',pharmacy.name+' | '+matched.productName+' | '+matched.batch));
   const qty=field('كمية المرتجع','number',1);qty.min='1';const note=field('ملاحظة اختيارية','textarea');
   const wrap=element('label','نوع المرتجع'), type=element('select');
   type.add(new Option('بضاعة جيدة','good'));type.add(new Option('منتهي الصلاحية','expired'));wrap.append(type);panel.append(wrap);enhanceCombobox(type,{label:'نوع المرتجع',placeholder:'ابحث عن نوع المرتجع...'});
   button('حجز وإرسال الطلب التجريبي',async()=>{
    await work.submit({requestId,pharmacyId:b.pharmacyId,returnType:type.value,note:note.value.trim(),selection:[{productKey:matched.productKey,batch:matched.batch,quantity:qty.valueAsNumber}]});
    status.textContent='تم تسجيل طلب الاختبار وحجز كميته. بيضل بانتظار رئيس قسم الطلبيات لحين ربط حسابه. رقم التجربة: '+requestId;
    panel.replaceChildren();button('تحديث الحالة',load,panel);
   },panel);
   button('عرض طلب الاختبار الموجود',load,panel);
  }else{
   status.textContent='دورك: '+actor.displayName+' | افتح الطلب لما يوصلك.';
   button('فتح طلب الاختبار',load,panel);
   if(requiredRole){
    try{await load();}catch(e){
     if(k===epoch)status.textContent=['missing-request','permission-denied'].includes(e.code||e.message)
      ?'ما في طلب متاح لهالدور هلأ.':explain(e);
    }
   }
  }
 }catch(e){if(k===epoch){panel.replaceChildren();status.textContent=requiredRole&&['permission-denied','trial-closed-or-account-changed'].includes(e.code)?'سلسلة الموافقات بعد ما تفعّلت لهالحساب.':explain(e);}}
}
auth.onAuthStateChanged(()=>{boot();});
addEventListener('pagehide',()=>{++epoch;panel.replaceChildren();});
addEventListener('pageshow',event=>{if(event.persisted)boot();});