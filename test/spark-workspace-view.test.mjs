import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {mountSparkWorkspace} from '../staging/spark-workspace-view.mjs';
import {translateExistingAccess} from '../staging/spark-existing-access.mjs';
const {window}=new JSDOM('<div id="root"></div>');
const root=window.document.querySelector('#root'),wait=()=>new Promise(resolve=>setTimeout(resolve,0));
const flag=(n)=>n.dispatchEvent(new window.Event('change'));
const click=t=>[...root.querySelectorAll('button')].find(x=>x.textContent===t).click();
const sample={id:'r1',pharmacyName:'صيدلية الاختبار',pharmacyCode:'0001',lines:[{productName:'Sample',batch:'007',quantity:2}]};
let submitted,action;
const api={
 listSparkPharmacies:async()=>({rows:[{id:'p1',pharmacyName:'صيدلية الاختبار',pharmacyCode:'0001'}],after:null}),
 listSparkBatches:async()=>({rows:[{id:'b1',productName:'Sample',batch:'007'}],after:null}),
 loadSparkAvailability:async()=>({available:3}),
 submitSparkReturn:async(_d,_u,body)=>{submitted=body;},
 readSparkInbox:async()=>[sample],
 actOnSparkRequest:async(_d,p,r,x)=>{action={role:p.role,request:r.id,...x};}
};
let dispose=mountSparkWorkspace(root,{}, {active:true,role:'representative',boundUid:'rep'},{api});
await wait();
root.querySelector('select').value='p1';flag(root.querySelector('select'));await wait();
root.querySelectorAll('select')[1].value='good';
root.querySelectorAll('select')[2].value='b1';flag(root.querySelectorAll('select')[2]);await wait();
assert.match(root.textContent,/المتاح: 3/);
root.querySelector('input').value='2';click('ارسال المرتجع');await wait();
assert.deepEqual(submitted.lines,[{balanceId:'b1',quantity:2}]);assert.match(root.textContent,/تم ارسال المرتجع/);dispose();
for(const role of ['returns_manager','supervisor','market_manager','finance']){
 dispose=mountSparkWorkspace(root,{}, {active:true,role},{api});await wait();
 assert.match(root.textContent,/Sample \| 007/);
 assert.equal([...root.querySelectorAll('button')].some(b=>b.textContent==='رفض نهائي'),role==='returns_manager');
 if(role==='finance'){
   const [paid,bonus]=root.querySelectorAll('input');paid.value='1';paid.dispatchEvent(new window.Event('input'));assert.equal(bonus.value,'1');
 }
 click('اعتماد');await wait();assert.equal(action.role,role);assert.equal(action.request,'r1');assert.equal(action.action,'approve');dispose();
}
const email='rep@example.test';
const account={email,role:'representative',active:true,displayName:'same name'};
const proof={email,role:'representative',uid:'rep1'};
assert.equal(translateExistingAccess({profiles:[account],proofs:[],scopeByEmail:new Map()}).ready,false);
assert.equal(translateExistingAccess({profiles:[account],proofs:[proof],scopeByEmail:new Map()}).ready,false);
const approved=translateExistingAccess({profiles:[account],proofs:[proof],scopeByEmail:new Map([[email,{role:'representative',key:'scope-1'}]])});
assert.equal(approved.ready,true);assert.equal(approved.roles[0].boundUid,'rep1');
console.log('PASS: representative UI and four role controllers; no identity guessed from a matching name.');
