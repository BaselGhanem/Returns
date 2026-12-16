import {auth,db,doc,getDocFromServer,runTransaction,Timestamp,serverTimestamp} from '../firebase.js';
import {requireReturnsAuth,listUserConfigs} from '../auth.js';
import {APPROVAL_ROLES,planApprovalBinding} from './returns-approval-plan.mjs';
const by=id=>document.getElementById(id);
const status=by('approvalSessionStatus'), fields=by('approvalSessionFields'), facts=by('approvalSessionFacts'),
 confirm=by('approvalConfirm'), apply=by('applyApprovalSession'), hint=by('approvalSessionHint');
const experience=doc(db,'returns_workflow_control','single_trial');
const read=async ref=>{const s=await getDocFromServer(ref);return s.exists()?s.data():null;};
const text=(tag,val)=>{const el=document.createElement(tag);el.textContent=val;return el;};
let current=null,busy=false,adminUid=null;
async function admin(){const who=await requireReturnsAuth(['admin']);if(!who||(adminUid&&who.uid!==adminUid))throw Error('افتح الصفحة بحساب ادمن المرتجعات.');return who;}
function fact(name,value){const block=text('div','');block.append(text('dt',name),text('dd',value));facts.append(block);}
function selected(){return Object.fromEntries(APPROVAL_ROLES.map(([role])=>[role,by('bind-'+role)?.value||'']));}
function update(){
 const choices=selected();apply.disabled=busy||!current||!confirm.checked||Object.values(choices).some(x=>!x);
}
async function refresh(){
 if(busy)return;busy=true;current=null;update();confirm.checked=false;facts.replaceChildren();fields.replaceChildren();by('approvalSessionControls').hidden=true;
 try{
  adminUid=(await admin()).uid;by('refreshApprovalSession').hidden=false;
  const gate=await read(experience);if(!gate){status.textContent='ما في اي تجربة مسجلة. جهز طلب الاختبار من صفحة التجهيز.';return;}
  const until=gate.expiresAt?.toMillis?.();
  if(!/^trial_[a-f0-9]{32}$/.test(gate.requestId)||!Number.isFinite(until))throw Error('بيانات تجربة المرتجعات غير مكتملة.');
  fact('حالة نافذة الاختبار',!gate.enabled?'مقفلة':until>Date.now()?'فعالة':'انتهت');
  fact('تنتهي',new Date(until).toLocaleString('ar-JO',{timeZone:'Asia/Amman'}));
  fact('حسابات الموافقة المربوطة',APPROVAL_ROLES.filter(([r])=>Boolean(gate.actors?.[r])).length+' من ٤');
  let claim;
  try{claim=await read(doc(db,'spark_return_requests',gate.requestId));fact('المرتجع السابق',claim?'موجود في النظام':'ما في طلب مسجل لهاي التجربة');}
  catch(e){if(e.code!=='permission-denied')throw e;fact('المرتجع السابق','القواعد الحالية لا تسمح بفحصه من الادارة');}
  const [scope,list]=await Promise.all([read(doc(db,'spark_pharmacy_assignments',gate.pharmacyId)),listUserConfigs()]);
  const candidates=list.filter(row=>row.active&&APPROVAL_ROLES.some(([role])=>role===row.role));
  const proofs=new Map();let blocked=false;
  for(const item of candidates){
   try{const proof=await read(doc(db,'returns_approval_identities',item.email));if(proof?.role===item.role)proofs.set(item.email,proof);}
   catch(e){if(e.code!=='permission-denied')throw e;blocked=true;break;}
  }
  if(blocked){status.textContent='الربط الجديد بانتظار نشر قواعد الموافقات المحدثة من الادمن. ما تغير شي.';return;}
  if(!gate.enabled){status.textContent='التجربة موقوفة من الادمن. ما منعيد فتح جلسة موقوفة.';return;}
  if(!scope?.enabled||scope.pilotGeneration!==gate.generation){status.textContent='الصيدلية الحالية ما بتطابق نطاق التجربة. ما تم اي تغيير.';return;}
  const expectedSupervisor = typeof scope.supervisorKey === 'string' ? scope.supervisorKey : '';
  fact('اسم المشرف المطلوب للصيدلية',expectedSupervisor || 'غير محدد');
  for (const item of candidates.filter(item=>item.role==='supervisor')) {
   const sameName=item.displayName.trim().toLocaleLowerCase('ar').replace(/\s+/g,' ')===expectedSupervisor;
   const proof=proofs.get(item.email);
   const matchedActor=!gate.actors?.supervisor||gate.actors.supervisor===proof?.uid;
   const label=sameName?'يطابق اسم المشرف المطلوب':'لا يطابق اسم المشرف المطلوب';
   fact('المشرف: '+item.displayName,(proof?'مؤكد من Google':'لا يوجد تأكيد Google لهذا الحساب')+' · '+label+(matchedActor?'':' · الحساب مختلف عن الحساب المربوط سابقا'));
  }
  for(const [role,label] of APPROVAL_ROLES){
   const field=text('div','');field.className='field';
   const name=text('label',label), select=text('select','');select.id='bind-'+role;name.htmlFor=select.id;
   select.append(new Option('اختار حساب مؤكد',''));
   const list=candidates.filter(x=>x.role===role&&(role!=='supervisor'||x.displayName.trim().toLocaleLowerCase('ar').replace(/\s+/g,' ')===scope.supervisorKey));
   for(const option of list){
    const proof=proofs.get(option.email);if(!proof)continue;
    if(gate.actors?.[role]&&gate.actors[role]!==proof.uid)continue;
    select.append(new Option(option.displayName,option.email));
   }
   if(select.options.length===2)select.selectedIndex=1;
   const extra=text('small',select.options.length===1?'الحساب بحاجة يعمل تاكيد من صفحته.':'الحساب مؤكد من Google.');
   field.append(name,select,extra);fields.append(field);select.addEventListener('change',update);
  }
  current=gate;by('approvalSessionControls').hidden=false;
  hint.textContent=until<=Date.now()?'النافذة انتهت. الربط ممكن يرجع يفتح نفس الطلب ساعة واحدة فقط، بعد تأكيدك.':'النافذة فعالة. الربط ما بيمدد وقتها.';
  status.textContent='راجع حالة الطلب والحسابات قبل الربط. ما انعمل أي تعديل.';
 }catch(e){status.textContent=e.code==='permission-denied'?'صفحة الربط غير متاحة لهالحساب حسب قواعد Firebase الحالية.':e.message;}
 finally{busy=false;update();}
}
confirm.addEventListener('change',update);
apply.onclick=async()=>{
 if(busy||!current||!confirm.checked)return;
 const choices=selected();if(Object.values(choices).some(x=>!x))return;
 busy=true;update();
 try{
  const approver=(await admin()).uid;
  const result=await runTransaction(db,async tx=>{
   if(auth.currentUser?.uid!==approver)throw Error('جلسة الادمن تغيرت.');
   const gate=(await tx.get(experience)).data();
   if(gate?.requestId!==current.requestId||gate?.generation!==current.generation)throw Error('نطاق التجربة تغير. حدث الصفحة قبل الربط.');
   const scope=(await tx.get(doc(db,'spark_pharmacy_assignments',gate.pharmacyId))).data();
   const generation=(await tx.get(doc(db,'returns_pilot_control','active'))).data()?.generation;
   const profiles={},proofs={};
   for(const [role] of APPROVAL_ROLES){
    profiles[role]=(await tx.get(doc(db,'returns_access',choices[role]))).data();
    proofs[role]=(await tx.get(doc(db,'returns_approval_identities',choices[role]))).data();
   }
   const now=Date.now(), planned=planApprovalBinding({gate,scope,activeGeneration:generation,profiles,proofs,now});
   if(planned.expired){
    tx.update(experience,{actors:planned.actors,updatedAt:serverTimestamp(),approvalResumeAt:serverTimestamp(),expiresAt:Timestamp.fromMillis(now+59*60*1000)});
   }else if(planned.changed){tx.update(experience,{actors:planned.actors,updatedAt:serverTimestamp()});}
   return planned;
  });
  status.textContent=result.expired?'تم الربط وفتح نفس التجربة لمدة تقارب ساعة. ما انبعت طلب جديد.':'تم ربط الحسابات ضمن وقت التجربة الحالي. ما انبعت طلب جديد.';
  current=null;confirm.checked=false;
 }catch(e){status.textContent=e.code==='permission-denied'?'الخادم رفض الربط. تاكد من نشر قواعد الموافقات الجديدة. ما انعمل أي تغيير.':e.message;}
 finally{busy=false;update();}
};
by('refreshApprovalSession').onclick=refresh;
refresh();
