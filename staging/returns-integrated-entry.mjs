import {auth,db,doc,getDocFromServer,serverTimestamp} from '../firebase.js';
import {setDoc} from 'firebase/firestore';
import {logoutReturns,requireReturnsAuth} from '../auth.js';
import {prepareTeamIdentity} from './returns-team-access.mjs';
import {mountSparkWorkspace} from './spark-workspace-view.mjs?v=github-sales-1';
import {githubSalesApi} from './github-sales-source.mjs';
import {listSparkBatches,listSparkCorrections} from './spark-representative-workspace.mjs';
import {submitSparkReturn,correctSparkReturn} from './spark-long-client.mjs';
const role=document.body.dataset.expectedRole||'representative';
const read=async (name,id)=>(await getDocFromServer(doc(db,name,id))).data();
const el=(tag,text)=>{const node=document.createElement(tag);if(text)node.textContent=text;return node;};
const pin=()=>role==='representative'?document.querySelector('main.returns-workspace'):document.querySelector('main.ra-wrap');
const edit=()=>{const container=pin(), root=el('section');root.className=role==='representative'?'card':'ra-card';root.dataset.teamWorkspace='';container.replaceChildren(root);return root;};
const bridge={
 readProfile:email=>read('returns_access',email),
 readScope:async email=>{
   try{return await read('returns_team_scopes',email);}
   catch(err){if(err?.code==='permission-denied')return undefined;throw err;}
 },
 readProof:email=>read('returns_approval_identities',email),
 createOwnProof:(email,{uid,role:roleKey})=>setDoc(doc(db,'returns_approval_identities',email),{uid,role:roleKey,confirmedAt:serverTimestamp()})
};
async function boot(){
 const account=await requireReturnsAuth([role]);
 if(!account){location.replace('login.html');return;}
 let gate;
 try{gate=await read('returns_team_control','current');}
 catch(err){if(err?.code!=='permission-denied')throw err;}
 const root=edit();
 const button=el('button','تسجيل الخروج');button.type='button';
 button.onclick=async()=>{try{await logoutReturns();location.replace('login.html');}catch{button.disabled=false;}};
 const body=el('div');root.append(button,body);
 let unmount=()=>{};
 auth.onAuthStateChanged(current=>{if(current?.uid!==account.uid){unmount();body.replaceChildren();location.replace('login.html');}});
 if(gate?.schemaVersion!==2){body.append(el('p','استقبال المرتجعات مغلق حاليا.'));return;}
 let busy=false;
 async function enter(){
  if(busy||auth.currentUser?.uid!==account.uid)return;
  busy=true;
  try{
   body.replaceChildren(el('p','عم نتحقق من الصلاحيات...'));
   const readiness=await prepareTeamIdentity(account,bridge,{confirm:true});
   if(auth.currentUser?.uid!==account.uid)return;
   if(readiness.ready){
    const latest=await read('returns_team_control','current');
    if(auth.currentUser?.uid!==account.uid)return;
    if(latest?.enabled!==true||latest.schemaVersion!==2){body.replaceChildren(el('p','حسابك مؤكد. استقبال المرتجعات مغلق حاليا.'));return;}
    const options=role==='representative'?{api:githubSalesApi(readiness.profile,{
      supportedBatches:listSparkBatches,sendRequest:submitSparkReturn,
      readCorrections:listSparkCorrections,sendCorrection:correctSparkReturn
    })}:undefined;
    unmount=mountSparkWorkspace(body,db,readiness.profile,options);return;
   }
   const why=readiness.reason==='missing-approved-scope'?'بعد ما تم ربط نطاق الصيدليات لهالحساب. تواصل مع مدير النظام.':'صلاحية الحساب بحاجة مراجعة من مدير النظام.';
   body.replaceChildren(el('p',why));
  }catch{body.replaceChildren(el('p','تعذر التحقق من الصلاحيات. حاول مرة تانية قبل ارسال اي طلب.'));}
  finally{busy=false;}
 }
 await enter();
}
void boot().catch(()=>{const root=edit();root.append(el('p','تعذر التحقق من حالة النظام. ما في ارسال بدون تحقق.'));});
