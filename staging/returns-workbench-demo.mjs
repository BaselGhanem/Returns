import {initializeApp,deleteApp} from 'firebase/app';
import * as sdk from 'firebase/firestore';
import * as XLSX from 'xlsx';
import {sources} from '../test/spark-combined.fixture.mjs';
import {prepareReservationPilot} from './spark-pilot-index.mjs';
import {readPharmacy} from './rep-pilot-view.mjs';
import {createSparkWorkbench} from './spark-workbench.mjs';
import {mountSparkWorkbench} from './spark-workbench-ui.mjs';
if(location.protocol!=='http:'||location.hostname!=='127.0.0.1'||location.port!=='8187')throw new Error('local-emulator-only');
const select=document.querySelector('#demoRole'),root=document.querySelector('#workbench');
const {spec,store}=sources(),{plan}=await prepareReservationPilot(spec,store),fixture=plan.rows[0];
const roles=[
 ['representative','مندوب',spec.uid,spec.email],
 ['returns_manager','رئيس قسم الطلبيات','manager','manager@example.test'],
 ['supervisor','مشرف','supervisor','supervisor@example.test'],
 ['market_manager','مدير السوق','market','market@example.test'],
 ['finance','المالية','finance','finance@example.test']
];
for(const [role,label] of roles){const op=document.createElement('option');op.value=role;op.textContent=label;select.append(op);}
let app,view,seq=0;
async function switchRole(){
 const count=++seq;
 view?.close();
 const old=app;
 if(old)await deleteApp(old);
 if(count!==seq)return;
 const [role,,uid,email]=roles.find(x=>x[0]===select.value);
 app=initializeApp({projectId:'demo-returns',apiKey:'fake-emulator-key',appId:'1:1:web:returns-demo'},'local-'+count);
 const db=sdk.getFirestore(app);
 sdk.connectFirestoreEmulator(db,'127.0.0.1',8185,{mockUserToken:{user_id:uid,sub:uid,email,email_verified:true,firebase:{sign_in_provider:'google.com'}}});
 const api=createSparkWorkbench({db,sdk,role,uid,exportPharmacy:async request=>{
   if(request.pharmacyId!==fixture.id)throw new Error('outside-demo-fixture');
   return readPharmacy(fixture.data);
 }});
 view=mountSparkWorkbench(root,api,{XLSX,download:(book,name)=>XLSX.writeFile(book,name)});
}
select.addEventListener('change',()=>void switchRole());select.disabled=false;
await switchRole();
