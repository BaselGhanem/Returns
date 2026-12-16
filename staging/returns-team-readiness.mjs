import {getApp} from 'https://www.gstatic.com/firebasejs/10.11.0/firebase-app.js';
import {getFirestore,doc,getDoc,collection,query,limit,getDocs} from 'https://www.gstatic.com/firebasejs/10.11.0/firebase-firestore-lite.js';
import {requireReturnsAuth} from '../auth.js';
import {decodeSalesMapping} from '../shared-sales-mapping.mjs';
import {teamReadiness} from './returns-team-readiness-core.mjs?v=1';
const db=getFirestore(getApp('returns-app')), by=id=>document.getElementById(id);
const labels={supervisor:'مشرف',representative:'مندوب',returns_manager:'رئيس قسم الطلبيات',market_manager:'مدير السوق',finance:'المالية'};
const desc={placeholder:'اسم تجميعي. ممنوع ربطه بحساب شخص تلقائيا.',missing:'ما في حساب فعال مطابق.',ambiguous:'أكثر من حساب محتمل.', 'duplicate-identity':'نفس هوية Google مستخدمة لأكثر من حساب.', 'confirm-needed':'في حساب مطابق، لكن تأكيد Google للنسخة العامة غير مسجل.', 'ready-to-link':'حساب مؤكد ومطابق، نطاقه جاهز للربط.', 'in-place':'حساب مؤكد ونطاقه موجود.', verified:'حساب مؤكد.'};
const el=(tag,txt)=>{const n=document.createElement(tag);n.textContent=txt;return n;};
const read=async(path,id)=>(await getDoc(doc(db,path,id))).data();
async function run(){
 const button=by('teamCheck'),status=by('teamStatus'),out=by('teamFacts');button.disabled=true;out.replaceChildren();
 try{
  const access=await requireReturnsAuth(['admin']);if(!access)throw Error('افتح الصفحة بحساب إدارة المرتجعات.');
  status.textContent='عم نطابق الأسماء بالحسابات الفعالة...';
  const [data,people]=await Promise.all([read('returns_settings','sales_mapping'),getDocs(query(collection(db,'returns_access'),limit(101)))]);
  if(!data)throw Error('ما ظهر ملف ربط معتمد.');
  if(people.size>100)throw Error('عدد الحسابات يتجاوز حد الفحص.');
  const mapping=decodeSalesMapping(data), accounts=people.docs.map(d=>({...d.data(),id:d.id}));
  const active=accounts.filter(p=>p.active&&['representative','supervisor','returns_manager','market_manager','finance'].includes(p.role));
  const proofs=new Map(await Promise.all(active.map(async p=>[p.id,await read('returns_approval_identities',p.id)])));
  let scopes=null;
  try {const q=await getDocs(query(collection(db,'returns_team_scopes'),limit(101)));if(q.size>100)throw Error('عدد النطاقات يتجاوز حد الفحص.');scopes=new Map(q.docs.map(d=>[d.id,d.data()]));}
  catch(e){if(e.code!=='permission-denied')throw e;}
  const report=teamReadiness(mapping,accounts,proofs,scopes);
  out.append(el('p','نسخة الربط المعتمدة: '+mapping.revision),el('p',scopes?'قرأت النطاقات الفعلية.':'قراءة صلاحيات الفرق العامة غير مفعلة بالقواعد الحالية.'));
  const list=(label,rows)=>{
   const g=el('div','');g.className='rr';out.append(el('h2',label),g);
   if(!rows.length){g.append(el('p','ما في عناصر بهاي المجموعة.'));return;}
   for(const row of rows){const card=el('section','');card.append(el('b',row.name?row.name+' · '+labels[row.role]:labels[row.role]),el('p',desc[row.status]||row.status));g.append(card);}
  };
  list('حسابات الموافقات العامة',report.leaders);
  list('نطاقات المندوبين والمشرفين المطابقة',report.proposals);
  list('نطاقات بحاجة استكمال',report.rejects);
  status.textContent='خلصت المطابقة. ما تغيرت أي صلاحية.';
 }catch(e){status.textContent=e.code==='permission-denied'?'حساب الإدارة ما قدر يقرأ الربط أو هويات الحسابات.':e.message||'تعذر الفحص.';}
 finally{button.disabled=false;}
}
by('teamCheck').onclick=run;
try {const admin=await requireReturnsAuth(['admin']);by('teamCheck').hidden=!admin;by('teamStatus').textContent=admin?'الفحص يقرأ الحسابات والربط المعتمد، من دون ما يغيّر شي.':'افتح الصفحة بحساب إدارة المرتجعات.';}
catch{by('teamStatus').textContent='تعذر تأكيد صلاحية الدخول.';}
