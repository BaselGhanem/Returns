import fs from 'node:fs/promises';
import http from 'node:http';
import {build} from 'esbuild';
import {initializeTestEnvironment} from '@firebase/rules-unit-testing';
import * as SDK from 'firebase/firestore';
import {sources} from './spark-combined.fixture.mjs';
import {prepareReservationPilot} from '../staging/spark-pilot-index.mjs';
import {stageScopedSeed} from '../staging/spark-seed-writer.mjs';
import {createPilotFirestore} from '../staging/spark-pilot-firestore.mjs';
const expected=new Set(['127.0.0.1:8185','localhost:8185']);
if(!expected.has(process.env.FIRESTORE_EMULATOR_HOST))throw new Error('Start the loopback 8185 demo-returns emulator first.');
const env=await initializeTestEnvironment({projectId:'demo-returns',firestore:{rules:await fs.readFile('firestore.spark-combined.rules','utf8')}});
const {spec,store,supervisorKey}=sources(),{plan,ledger}=await prepareReservationPilot(spec,store),row=plan.rows[0];
const {doc,setDoc}=SDK;
try{
 await env.withSecurityRulesDisabled(async ctx=>{
  const db=ctx.firestore();
  for(const [email,boundUid,role,scopeKey] of [[spec.email,spec.uid,'representative',spec.repKey],['admin@example.test','admin','admin'],['manager@example.test','manager','returns_manager'],['supervisor@example.test','supervisor','supervisor',supervisorKey],['market@example.test','market','market_manager'],['finance@example.test','finance','finance']])
   await setDoc(doc(db,'returns_access',email),{active:true,boundUid,role,...(scopeKey?{scopeKey}:{})});
  await setDoc(doc(db,'returns_pilot_generations',plan.generation),{...plan.binding,sealed:true,importIds:plan.importIds,pharmacyIds:[row.id]});
  await setDoc(doc(db,'returns_pilot_generations',plan.generation,'pharmacies',row.id),row.data);
 });
 const admin=env.authenticatedContext('admin',{email:'admin@example.test',email_verified:true,firebase:{sign_in_provider:'google.com'}}).firestore();
 const driver=createPilotFirestore(admin,SDK);
 if(!(await stageScopedSeed(admin,SDK,plan,ledger)).ready)throw new Error('demo-seed-failed');
 const active=await SDK.getDoc(doc(admin,'returns_pilot_control','active'));
 if(!active.exists())await driver.activate(plan,{confirmPilotOnly:true,expectedActiveGeneration:null});
 else if(active.data().generation!==plan.generation)throw new Error('Unexpected demo-emulator contents. Use a fresh emulator.');
}finally{await env.cleanup();}
const bundle=(await build({entryPoints:['staging/returns-workbench-demo.mjs'],bundle:true,write:false,platform:'browser',format:'esm',target:'es2022'})).outputFiles[0].contents;
const html=await fs.readFile('staging/returns-workbench-demo.html'),css=await fs.readFile('staging/returns-workbench-demo.css');
const routes=new Map([['/',['text/html; charset=utf-8',html]],['/demo.css',['text/css; charset=utf-8',css]],['/demo.js',['text/javascript; charset=utf-8',bundle]]]);
const font=await fs.readFile(process.env.RETURNS_DEMO_FONT_PATH||'/usr/share/fonts/truetype/noto/NotoSansArabic-Regular.ttf').catch(()=>null);
if(font)routes.set('/demo-font.ttf',['font/ttf',font]);
http.createServer((req,res)=>{
 const found=req.method==='GET'&&req.headers.host==='127.0.0.1:8187'&&routes.get(req.url);
 res.setHeader('Cache-Control','no-store');
 res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self'; font-src 'self'; connect-src http://127.0.0.1:8185; base-uri 'none'; frame-ancestors 'none'");
 if(!found){res.writeHead(404);res.end('Local fixture routes only.');return;}
 res.writeHead(200,{'content-type':found[0]});res.end(found[1]);
}).listen(8187,'127.0.0.1',()=>console.log('Synthetic Returns demo: http://127.0.0.1:8187/'));
