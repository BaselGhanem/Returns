import {auth,db,doc,collection,getDocs,query,limit,getDocFromServer,runTransaction,setDoc,serverTimestamp} from '../firebase.js';
import {loginWithGoogle,requireReturnsAuth} from '../auth.js';
import {decodeSalesMapping} from '../shared-sales-mapping.mjs';
const by=id=>document.getElementById(id), status=by('status'), pair=by('pair'), link=by('link'), confirm=by('confirm'), login=by('login');
const key=x=>String(x??'').trim().toLocaleLowerCase('ar').replace(/\s+/g,' ');
const generic=x=>/^([اأإآ]خرين|[اأإآ]خرى|other|others)$/iu.test(key(x));
const ref=(c,k)=>doc(db,c,k);
const read=async(c,k)=>(await getDocFromServer(ref(c,k))).data();
const guard=(ok,msg)=>{if(!ok)throw Error(msg);};
const same=(a,x)=>a?.enabled===true&&a.role===x.role&&a.scopeKey===x.scopeKey;
const rolePair=(names,profiles)=>names.map((name,i)=>{
  const role=i===0?'representative':'supervisor',scopeKey=key(name);
  guard(scopeKey&&!generic(scopeKey),'الاسم التجميعي ما بينربط بحساب فردي.');
  const matches=profiles.filter(p=>p.active===true&&p.role===role&&key(p.displayName)===scopeKey);
  guard(matches.length===1,'ما في حساب فعال فريد مطابق للاسم: '+name);
  return {role,scopeKey,id:matches[0].id};
});
const mappingRef=ref('returns_settings','sales_mapping'), gateRef=ref('returns_team_control','current');
let account=null;
async function render(){
  pair.hidden=link.hidden=confirm.hidden=true;
  account=await requireReturnsAuth();
  if(!account){status.textContent='اختار حساب Google المرتبط باسمك بالنظام.';return;}
  if(account.role==='admin'){
    const mapping=decodeSalesMapping((await getDocFromServer(mappingRef)).data());
    pair.replaceChildren(new Option('اختار المندوب',''),...mapping.pairs.filter(names=>!names.some(generic)).map(([rep,sup])=>new Option(rep+' | '+sup,rep)));
    pair.hidden=link.hidden=false;
    status.textContent='اختار المندوب. النظام بيربطه فقط بمشرفه الموجود في ملف الربط المعتمد.';
  }else if(account.role==='representative'){
    const [scope,proof]=await Promise.all([read('returns_team_scopes',account.email),read('returns_approval_identities',account.email)]);
    if(!same(scope,{role:account.role,scopeKey:key(account.displayName)})){status.textContent='نطاق حسابك ما تربط بعد.';return;}
    if(proof){status.textContent=proof.uid===account.uid&&proof.role===account.role?'حسابك مؤكد.':'في تأكيد مختلف، راجع مدير النظام.';return;}
    confirm.hidden=false;status.textContent='اهلا '+account.displayName+'. اكد حسابك مرة وحدة.';
  }else status.textContent='هاي الصفحة للادارة وتأكيد حساب المندوب.';
}
function bind(button,fn){
  button.onclick=async()=>{button.disabled=true;try{await fn();}catch(e){status.textContent=e.code==='permission-denied'?'العملية ما تمت: تحقق من الحساب والقواعد المنشورة.':e.message;}finally{button.disabled=false;}};
}
bind(login,async()=>{await loginWithGoogle();await render();});
bind(link,async()=>{
  const admin=await requireReturnsAuth(['admin']);
  guard(admin&&auth.currentUser?.uid===admin.uid&&pair.value,'اختار المندوب من القائمة اولا.');
  const selected=pair.value;
  const [snap,users]=await Promise.all([getDocFromServer(mappingRef),getDocs(query(collection(db,'returns_access'),limit(101)))]);
  guard(users.size<=100,'عدد الحسابات يتجاوز حد المطابقة.');
  const initial=decodeSalesMapping(snap.data());
  const names=initial.pairs.find(([r])=>r===selected);
  guard(names,'ملف الربط تغير. حدث الصفحة.');
  const accounts=rolePair(names,users.docs.map(d=>({...d.data(),id:d.id})));
  await runTransaction(db,async tx=>{
    const profileRefs=accounts.map(a=>ref('returns_access',a.id)), scopeRefs=accounts.map(a=>ref('returns_team_scopes',a.id)), supervisorProof=ref('returns_approval_identities',accounts[1].id);
    const [m,g,p0,p1,s0,s1,proof]=await Promise.all([mappingRef,gateRef,...profileRefs,...scopeRefs,supervisorProof].map(r=>tx.get(r)));
    const fresh=decodeSalesMapping(m.data());
    guard(auth.currentUser?.uid===admin.uid&&g.data()?.enabled!==true&&fresh.revision===initial.revision&&fresh.pairs.some(n=>n[0]===names[0]&&n[1]===names[1]),'الربط تغير او الارسال مفتوح. ما كتبنا شي.');
    guard(proof.data()?.role==='supervisor'&&typeof proof.data()?.uid==='string'&&proof.data().uid.length>0,'المشرف المطابق ما اكد حسابه بعد.');
    [p0,p1].forEach((p,i)=>guard(p.data()?.active===true&&p.data()?.role===accounts[i].role&&key(p.data()?.displayName)===accounts[i].scopeKey,'الحساب تغير. ما كتبنا شي.'));
    [s0,s1].forEach((s,i)=>guard(!s.exists()||same(s.data(),accounts[i]),'في نطاق مختلف مسجل. ما استبدلنا شي.'));
    [s0,s1].forEach((s,i)=>{if(!s.exists())tx.set(scopeRefs[i],{enabled:true,role:accounts[i].role,scopeKey:accounts[i].scopeKey,updatedAt:serverTimestamp()});});
  });
  status.textContent='تم ربط '+names[0]+' مع '+names[1]+'. المندوب بيفتح نفس الرابط بحسابه وبيأكد دخوله.';
});
bind(confirm,async()=>{
  const rep=await requireReturnsAuth(['representative']);
  guard(rep&&auth.currentUser?.uid===rep.uid,'اختار حساب المندوب الصحيح.');
  const scope=await read('returns_team_scopes',rep.email);
  guard(same(scope,{role:rep.role,scopeKey:key(rep.displayName)}),'النطاق مش مربوط بالحساب.');
  const path=ref('returns_approval_identities',rep.email);
  const current=await getDocFromServer(path);
  if(!current.exists())await setDoc(path,{role:rep.role,uid:rep.uid,confirmedAt:serverTimestamp()});
  await render();
});
void render().catch(e=>{status.textContent=e.code==='permission-denied'?'تعذر قراءة الصلاحيات. جرب حساب Google الصحيح.':e.message;});
