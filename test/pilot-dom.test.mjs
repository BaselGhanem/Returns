import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {launchPilot} from '../staging/pilot/server.mjs';
const instance=await launchPilot();const root=instance.url;
assert.match(root,/^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/);
let cookie='';
const html=await (await fetch(root)).text();
const page=new JSDOM(html,{url:root,runScripts:'outside-only'});
const {window}=page;const doc=window.document,$=id=>doc.getElementById(id);
window.fetch=async (path,options={})=>{
 const reply=await fetch(new URL(path,root),{...options,headers:{...options.headers,cookie}});
 if(reply.headers.get('set-cookie'))cookie=reply.headers.get('set-cookie').split(';')[0];
 return reply;
};
async function until(check){
 const limit=Date.now()+5000;
 while(Date.now()<limit){if(check())return;await new Promise(r=>setTimeout(r,25));}
 assert.fail(doc.body.textContent);
}
try{
 window.eval(await (await fetch(root+'/pilot.js')).text());
 await until(()=>$('fixture').options.length>1);
 $('fixture').value='rep-a';await $('fixture').onchange();
 assert.equal($('compose').hidden,false);
 assert.equal($('pharmacy').options.length,1);
 function add(batch,qty){
  const option=[...$('batch').options].find(o=>o.value&&JSON.parse(o.value)[1]===batch);
  assert.ok(option,batch);$('batch').value=option.value;$('quantity').value=String(qty);
  $('line-form').dispatchEvent(new window.Event('submit',{cancelable:true,bubbles:true}));
 }
 add('B-001',3);add('B-001',2);
 assert.match($('message').textContent,/الباتش موجود/);
 assert.equal(doc.querySelectorAll('.draft-row').length,1);
 add('B-002',2);
 assert.equal(doc.querySelectorAll('.draft-row').length,2);
 await $('submit').onclick();
 assert.match($('queue').textContent,/بانتظار رئيس قسم الطلبيات/);
 $('fixture').value='lead-b';await $('fixture').onchange();
 assert.equal($('compose').hidden,true);
 assert.match($('queue').textContent,/ما في طلبات/);
 $('fixture').value='returns';await $('fixture').onchange();
 const b=[...$('queue').querySelectorAll('button')].find(b=>b.textContent==='اعتماد المرحلة');
 assert.ok(b);await b.onclick();await until(()=>$('message').textContent==='تم اعتماد المرحلة.');
 console.log('PASS: role switch, product picker, inline duplicate warning, allowed second batch, send button, and in-scope review button.');
}finally{window.close();await instance.close();}
