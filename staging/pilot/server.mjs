// Emulator-only UI harness. Fixture role selection is not production authentication.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDocs, getDoc, setDoc } from 'firebase/firestore';
import { aggregateCompletedPurchases, batchAssignmentId, submitBatchClaim, reviewBatchClaim } from '../batch-eligibility.mjs';
import { priceLatestFirst } from '../latest-sale-pricing.mjs';
import { finalizeBatchFinance } from '../batch-finance.mjs';
import { buildApprovedReturnExcel } from '../approved-return-export.mjs';

const staff=[
 ['rep-a','representative','مندوب تجريبي','rep-a'],['rep-b','representative','مندوب فريق ثاني','rep-b'],
 ['returns','returns_manager','رئيس قسم الطلبيات',''],['lead-a','supervisor','مشرف الفريق','lead-a'],
 ['lead-b','supervisor','مشرف فريق ثاني','lead-b'],['market','market_manager','مدير السوق',''],
 ['finance','finance','المالية','']
].map(([uid,role,label,scopeKey])=>({uid,email:uid+'@example.test',provider:'google.com',emailVerified:true,role,label,scopeKey}));
const sale=(saleId,pharmacyCode,itemName,batch,saleDate,expiryDate,soldQty,bonusQty,unitPrice)=>({saleId,pharmacyCode,itemName,batch,saleDate,expiryDate,soldQty,bonusQty,paid:soldQty,bonus:bonusQty,unitPrice,importStatus:'completed'});
const purchases=[
 sale('old','001','صنف تجريبي','B-001','2022-03-05','2025-06-30',4,1,'3.10'),
 sale('new','001','صنف تجريبي','B-001','2022-11-10','2025-06-30',5,0,'4.20'),
 sale('other-batch','001','صنف تجريبي','B-002','2022-12-05','2028-12-31',6,0,'4.00'),
 sale('another-item','001','صنف ثاني','C-001','2022-12-07','2028-12-31',3,0,'2.75'),
 sale('other-pharmacy','002','صنف تجريبي','B-001','2022-12-09','2028-12-31',10,0,'5.10')
];
const pharmacies=[
 {code:'001',name:'صيدلية تجريبية 1',repKey:'rep-a',supervisorKey:'lead-a'},
 {code:'002',name:'صيدلية تجريبية 2',repKey:'rep-b',supervisorKey:'lead-b'}
];
const routes={
 pending_returns_manager:'returns_manager',returned_to_returns_manager:'returns_manager',
 pending_supervisor:'supervisor',pending_market_manager:'market_manager',pending_finance:'finance',returned_to_rep:'representative'
};
const roles=new Set(['returns_manager','market_manager','finance','supervisor','representative']);
function scoped(actor,row){
 if(actor.role==='representative')return row.uid===actor.uid&&actor.scopeKey===row.repKey;
 if(actor.role==='supervisor')return actor.scopeKey===row.supervisorKey;
 return roles.has(actor.role);
}
function visible(actor,row){
 return scoped(actor,row)&&(actor.role==='representative'||routes[row.status]===actor.role||
   (actor.role==='finance'&&row.status==='approved_for_export')||
   (actor.role==='returns_manager'&&row.status==='approved_for_export'));
}
function json(res,status,data){
 res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});
 res.end(JSON.stringify(data));
}
async function body(req){
 let s='';
 for await(const ch of req){s+=ch;if(s.length>64*1024)throw Object.assign(new Error(),{code:'body-too-large'});}
 try{return JSON.parse(s||'{}');}catch{throw Object.assign(new Error(),{code:'invalid-input'});}
}
const missing=(code,detail)=>{throw Object.assign(new Error(code),{code,detail});};
const asset=(name)=>readFile(new URL(name,import.meta.url));

export async function launchPilot({port=0}={}){
 if(!process.env.FIRESTORE_EMULATOR_HOST)throw new Error('The Returns workflow pilot requires a local Firestore emulator.');
 const env=await initializeTestEnvironment({projectId:'demo-returns',firestore:{rules:await asset('../../firestore.staff-staging.rules').then(b=>b.toString('utf8'))}});
 await env.clearFirestore();
 const groups=aggregateCompletedPurchases(purchases);
 await env.withSecurityRulesDisabled(async c=>{
  const db=c.firestore();
  await Promise.all([
   ...staff.map(u=>setDoc(doc(db,'returns_access',u.email),{role:u.role,scopeKey:u.scopeKey,boundUid:u.uid,active:true})),
   ...pharmacies.map(p=>setDoc(doc(db,'stage_batch_assignments',batchAssignmentId(p.code)),p)),
   ...groups.flatMap(p=>[
     setDoc(doc(db,'stage_batch_purchases',p.id),p),
     setDoc(doc(db,'stage_finance_price_sources',p.id),{pharmacyCode:p.pharmacyCode,itemName:p.itemName,batch:p.batch,sales:purchases.filter(x=>x.pharmacyCode===p.pharmacyCode&&x.itemName===p.itemName&&x.batch===p.batch)})
   ])
  ]);
 });
 const sessions=new Map(),files={
  '/':['./index.html','text/html; charset=utf-8'],
  '/pilot.css':['./pilot.css','text/css; charset=utf-8'],
  '/pilot.js':['./pilot.js','text/javascript; charset=utf-8']
 };
 const server=createServer(async(req,res)=>{
  try{
   if(!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host||''))return json(res,403,{error:'local-only'});
   const url=new URL(req.url,'http://127.0.0.1'), path=url.pathname;
   if(req.method==='GET'&&Object.hasOwn(files,path)){
    const [name,type]=files[path];const b=await asset(name);
    res.writeHead(200,{'content-type':type,'content-security-policy':"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",'x-content-type-options':'nosniff'});return res.end(b);
   }
   if(req.method==='GET'&&path==='/api/fixtures')return json(res,200,staff.map(x=>({id:x.uid,role:x.role,label:x.label})));
   if(req.method==='POST'&&path==='/api/fixture-session'){
    const {id}=await body(req),actor=staff.find(u=>u.uid===id);
    if(!actor)return json(res,404,{error:'not-found'});
    const token=randomUUID();sessions.set(token,actor);
    res.setHeader('set-cookie','returns_pilot='+token+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=3600');
    return json(res,200,{role:actor.role,label:actor.label});
   }
   const token=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('returns_pilot='))?.split('=')[1];
   const actor=sessions.get(token);if(!actor)return json(res,401,{error:'unauthenticated'});
   const exportMatch=req.method==='GET'&&path.match(/^\/api\/returns\/([a-zA-Z0-9_-]{1,140})\/export$/);
   if(exportMatch){
    if(actor.role!=='returns_manager')return json(res,403,{error:'unauthorized'});
    const id=exportMatch[1];let data;
    await env.withSecurityRulesDisabled(async c=>{
     const row=(await getDoc(doc(c.firestore(),'stage_batch_claims',id))).data();
     if(!row)return missing('not-found');
     data=buildApprovedReturnExcel(row,{requestId:id,
      pharmacyName:pharmacies.find(v=>v.code===row.pharmacyCode)?.name,
      repName:staff.find(v=>v.uid===row.uid)?.label,supervisorName:staff.find(v=>v.scopeKey===row.supervisorKey)?.label});
    });
    res.writeHead(200,{'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
       'content-disposition':'attachment; filename="Returns_'+id+'.xlsx"','cache-control':'no-store'});
    return res.end(data);
   }
   let result;
   await env.withSecurityRulesDisabled(async c=>{
    const db=c.firestore();
    result=await (async()=>{
    if(req.method==='GET'&&path==='/api/catalog'){
     const scope=actor.role==='representative'?pharmacies.filter(p=>p.repKey===actor.scopeKey):[];
     const codes=new Set(scope.map(p=>p.code));
     const reserved=new Map((await getDocs(collection(db,'stage_batch_reservations'))).docs.map(d=>[d.id,d.data().quantity]));
     return {pharmacies:scope.map(p=>({code:p.code,name:p.name})),batches:groups.filter(g=>codes.has(g.pharmacyCode)).map(g=>({pharmacyCode:g.pharmacyCode,itemName:g.itemName,batch:g.batch,expiryDates:g.expiryDates,remaining:g.soldQty+g.bonusQty-(reserved.get(g.id)||0)}))};
    }
    if(req.method==='GET'&&path==='/api/returns'){
     const d=await getDocs(collection(db,'stage_batch_claims'));
     return d.docs.map(x=>({id:x.id,...x.data()})).filter(x=>visible(actor,x)).map(({id,status,revision,pharmacyCode,lines})=>({id,status,revision,pharmacyCode,lines,canReview:routes[status]===actor.role}));
    }
    if(req.method==='POST'&&path==='/api/returns'){
     const b=await body(req);return submitBatchClaim(db,actor,{requestId:b.requestId,pharmacyCode:b.pharmacyCode,lines:b.lines});
    }
    const match=path.match(/^\/api\/returns\/([a-zA-Z0-9_-]{1,140})\/(review|quote)$/);
    if(req.method!=='POST'||!match)return missing('not-found');
    const [,id,action]=match,b=await body(req);
    if(action==='review'&&actor.role==='finance'&&b.action==='approve')return finalizeBatchFinance(db,actor,{requestId:id,revision:b.revision,splits:b.splits});
    if(action==='review')return reviewBatchClaim(db,actor,{requestId:id,revision:b.revision,action:b.action,reason:b.reason});
    const row=(await getDoc(doc(db,'stage_batch_claims',id))).data();
    if(!row||!visible(actor,row)||actor.role!=='finance'||row.status!=='pending_finance')return missing('unauthorized');
    const line=Number.isInteger(b.line)?row.lines[b.line]:null;
    if(!line||!Number.isSafeInteger(b.paid)||!Number.isSafeInteger(b.bonus)||b.paid<0||b.bonus<0||b.paid+b.bonus!==line.quantity)return missing('invalid-split');
    const used=(await getDoc(doc(db,'stage_finance_allocations',line.purchaseId))).data()?.used||[];
    return priceLatestFirst(purchases,{pharmacyCode:row.pharmacyCode,itemName:line.itemName,batch:line.batch,paidQty:b.paid,bonusQty:b.bonus,used});
    })();
   });
   json(res,200,result);
  }catch(e){
   const code=e.code||'server-error';
   const status=code==='not-found'?404:code==='unauthenticated'?401:/unauthorized|out-of-scope/.test(code)?403:code==='server-error'?500:400;
   if(status===500)console.error(e);
   json(res,status,{error:code,detail:e.detail});
  }
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
 return {url:'http://127.0.0.1:'+server.address().port,close:async()=>{await new Promise(resolve=>server.close(resolve));await env.cleanup();}};
}
