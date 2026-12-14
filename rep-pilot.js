import {enhanceCombobox} from './returns-combobox.mjs';
import {auth, db, doc, getDocFromServer} from './firebase.js';
import {logoutReturns, requireReturnsAuth} from './auth.js';
import {createScopedReader,filterRows} from './staging/rep-pilot-view.mjs';
const by=id=>document.getElementById(id);
const select=by('pilotPharmacy'), search=by('pilotSearch'), status=by('pilotStatus'), results=by('pilotResults');
const body=by('pilotRows'),more=by('pilotMore'),exit=by('pilotExit'),identity=by('pilotIdentity'),name=by('pilotName');
enhanceCombobox(select,{placeholder:'اكتب اسم الصيدلية أو كودها...'});
let rows=[],version=0,shown=40, sessionUser=null;
const get=async (...path)=>{
  const snap=await getDocFromServer(doc(db,...path));
  return snap.exists()?snap.data():null;
};
const load=createScopedReader(()=>get('returns_pilot_control','active'),
    (id,pharmacy)=>get('returns_pilot_generations',id,'pharmacies',pharmacy));
function clear(all=false){
  rows=[];search.value='';results.hidden=true;body.replaceChildren();name.textContent='';shown=40;more.hidden=true;search.disabled=true;
  if(all){select.replaceChildren(new Option('اختار الصيدلية',''));select.disabled=true;identity.textContent='حساب الاختبار';}
}
function render(){
  const visible=filterRows(rows,search.value);
  const fragment=document.createDocumentFragment();
  for(const item of visible.slice(0,shown)){
    const tr=document.createElement('tr');
    for(const value of [item.productName,item.batch,item.totalPurchased]){
      const td=document.createElement('td');td.textContent=String(value);tr.append(td);
    }
    fragment.append(tr);
  }
  body.replaceChildren(fragment);
  status.textContent=visible.length?'عدد الباتشات المطابقة: '+visible.length:'ما في باتشات مطابقة.';
  more.hidden=shown>=visible.length;
}
async function pick(){
  const k=++version,id=select.value;
  clear();status.textContent=id?'عم نحمل الباتشات...':'اختار الصيدلية.';
  if(!id)return;
  try{
    const data=await load(id);
    if(k!==version||auth.currentUser?.uid!==sessionUser)return;
    rows=data.rows;name.textContent=data.name+' | '+data.code;
    select.selectedOptions[0].textContent=data.name+' | '+data.code;
    results.hidden=false;search.disabled=false;render();
  }catch{
    if(k!==version)return;
    clear(true);status.textContent='المعاينة مش متاحة لهالحساب حاليا. ارجع افتح الصفحة بعد التحقق من الصلاحية.';
  }
}
async function init(){
  const k=++version; clear(true);status.textContent='عم نتحقق من حسابك...';
  try{
    const access=await requireReturnsAuth(['representative']);
    if(k!==version)return;
    if(!access){status.textContent='ادخل بحساب المندوب المعتمد وافتح رابط المعاينة من جديد.';return;}
    sessionUser=access.uid;
    const pointer=await load();
    if(k!==version||auth.currentUser?.uid!==sessionUser)return;
    identity.textContent=access.displayName;
    pointer.pharmacyIds.forEach((id,i)=>select.add(new Option('الصيدلية '+(i+1),id)));
    select.disabled=false;
    if(pointer.pharmacyIds.length===1){select.value=pointer.pharmacyIds[0];await pick();}
    else status.textContent='اختار الصيدلية.';
  }catch{
    if(k===version)status.textContent='المعاينة مش مفعلة لهالحساب، او ما قدرنا نتصل بالخادم.';
  }
}
select.addEventListener('change',pick);
search.addEventListener('input',()=>{shown=40;render();});
more.addEventListener('click',()=>{shown+=40;render();});
exit.addEventListener('click',async()=>{++version;clear(true);await logoutReturns();location.replace('login.html');});
auth.onAuthStateChanged(user=>{if(sessionUser&&user?.uid!==sessionUser){++version;clear(true);status.textContent='تغير الحساب. ارجع افتح صفحة المعاينة.';}});
addEventListener('pagehide',()=>{++version;clear(true);});
addEventListener('pageshow',event=>{if(event.persisted)init();});
document.addEventListener('visibilitychange',()=>{if(document.hidden){++version;clear(true);}else init();});
init();
