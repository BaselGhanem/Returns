const {test}=require('node:test'),assert=require('node:assert/strict'),{chromium}=require('playwright'),{createServer}=require('node:http'),{readFileSync}=require('node:fs'),path=require('node:path');
const roles=[
 ['returns_manager','مراجعة الطلبات الواردة','أرسل للمشرف','pending_returns_manager'],
 ['supervisor','مراجعة طلبات الفريق','أرسل لمدير السوق','pending_supervisor'],
 ['market_manager','اعتماد طلبات السوق','أرسل للمالية','pending_market_manager'],
 ['finance','المراجعة المالية','اعتماد مالي تجريبي','pending_finance']
];
const scope='a'.repeat(64), request='trial_'+'b'.repeat(32);
test('all four workspaces remain distinct, enforce the current role and show only its action',async()=>{
 const root=path.resolve(__dirname,'..'), mime={'.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript'};
 const server=createServer((req,res)=>{try{
  const f=path.resolve(root,'.'+new URL(req.url,'http://localhost').pathname);if(!f.startsWith(root+'/'))throw Error('invalid');
  res.writeHead(200,{'Content-Type':mime[path.extname(f)]??'text/plain'});res.end(readFileSync(f));
 }catch{res.end()}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_BIN,args:['--no-sandbox','--disable-dev-shm-usage']}).catch(e=>{server.close();throw e});
 const serve=(route,body)=>route.fulfill({contentType:'text/javascript',body,headers:{'access-control-allow-origin':'*'}});
 try{
  for(const [index,[role,title,action,stage]] of roles.entries()){
   const p=await browser.newPage({viewport:index%2===0?{width:1366,height:725}:{width:360,height:780}});
   const errors=[];p.on('pageerror',e=>errors.push(e.message));
   await p.route('https://www.gstatic.com/firebasejs/**',r=>serve(r,'export const getDocsFromServer=()=>{};'));
   await p.route('**/auth.js',r=>serve(r,`export const logoutReturns=async()=>{}, requireReturnsAuth=async()=>({uid:'actor',role:new URLSearchParams(location.search).has('wrong')?'representative':'${role}',email:'actor@example.test',displayName:'حساب المراجعة'});`));
   await p.route('**/firebase.js',r=>serve(r,`
    export const auth={currentUser:{uid:'actor'},onAuthStateChanged:fn=>queueMicrotask(fn)},db={};
    export const doc=(_,a,b)=>[a,b],collection=()=>{},query=()=>{},where=()=>{},limit=()=>{},orderBy=()=>{},runTransaction=()=>{},serverTimestamp=()=>{},updateDoc=()=>{};
    export const getDocFromServer=async ([a])=>({exists:()=>true,data:()=>a==='returns_workflow_control'?
     {enabled:!new URLSearchParams(location.search).has('closed'),expiresAt:{toMillis:()=>Date.now()+120000},actors:{${role}:'actor'},requestId:'${request}',generation:'${scope}',pharmacyId:'${scope}',balanceId:'${scope}'}:
     {pharmacyId:'${scope}',balanceId:'${scope}',pharmacyName:'صيدلية تجريبية',productName:'صنف تجريبي',batch:'B007'}});
    `));
   await p.route('**/returns-live-workbench.mjs',r=>serve(r,`
     export const allowedMoves=(role,status)=>role==='finance'?['returned_to_returns_manager']:['${['pending_supervisor','pending_market_manager','pending_finance'][index]??''}','returned_to_rep'];
     export const createReturnsLiveWorkbench=()=>({openRequest:async()=>({status:'${stage}',lines:[{quantity:2}],returnType:'good'}),move:async()=>{},approve:async()=>{}});
   `));
   await p.route('https://cdnjs.cloudflare.com/**',r=>r.fulfill({contentType:'text/javascript',body:''}));
   const url='http://127.0.0.1:'+server.address().port+'/'+role+'.html';
   await p.goto(url);
   await p.getByRole('heading',{name:title,exact:true}).waitFor();
   assert.equal(await p.locator('ol.approval-path [aria-current=step]').count(),1);
   await p.getByRole('button',{name:action,exact:true}).waitFor();
   await p.getByText('B007',{exact:true}).waitFor();
   for(const [other,,label] of roles)if(other!==role)assert.equal(await p.getByRole('button',{name:label,exact:true}).count(),0);
   assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   if(process.env.ROLE_SHOTS)await p.screenshot({path:process.env.ROLE_SHOTS+'/returns-'+role+'.png'});
   await p.goto(url+'?closed');
   await p.getByRole('button',{name:'تأكيد حسابي للتجربة'}).waitFor();
   assert.match(await p.locator('#trialStatus').innerText(),/حسابك فعال/);
   assert.equal(await p.getByRole('button',{name:action,exact:true}).count(),0);
   assert.equal(await p.getByText('B007',{exact:true}).count(),0);
   await p.goto(url+'?wrong');
   await p.getByText('هالصفحة مخصصة لدور تاني.',{exact:false}).waitFor();
   assert.equal(await p.getByRole('button',{name:'تأكيد حسابي للتجربة'}).count(),0);
   assert.deepEqual(errors,[]);await p.close();
  }
 }finally{await browser.close();server.close();}
});
