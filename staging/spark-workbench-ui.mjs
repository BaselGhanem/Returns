import {allowedMoves} from './spark-workbench.mjs';
const labels={
 pending_returns_manager:'بانتظار رئيس قسم الطلبيات',pending_supervisor:'بانتظار المشرف',
 pending_market_manager:'بانتظار مدير السوق',pending_finance:'بانتظار المالية',returned_to_rep:'معاد للمندوب',
 returned_to_returns_manager:'معاد لرئيس قسم الطلبيات',approved_for_export:'جاهز للتصدير'
};
const names={pending_supervisor:'إرسال للمشرف',pending_market_manager:'إرسال لمدير السوق',pending_finance:'إرسال للمالية',
 returned_to_rep:'ارجاع للمندوب',returned_to_returns_manager:'ارجاع لرئيس قسم الطلبيات'};
const failures={
 'batch-already-in-request':'الباتش موجود بالطلب. اختار باتش مختلف.',
 'batch-not-purchased':'الصيدلية ما اشترت من هاد الباتش.',
 'quantity-exceeds-remaining':'الكمية المطلوبة أكبر من الكمية المتبقية للباتش.',
 'invalid-submit':'اختار من باتش واحد لأربعة.',
 'invalid-quantity':'الكمية لازم تكون عدد صحيح أكبر من صفر.',
 'return-reason-required':'اكتب سبب الارجاع قبل الإرسال.',
 'finance-split-mismatch':'مجموع الكمية والبونص لازم يطابق الكمية المطلوبة بكل سطر.',
 'finance-price-on-hold':'السعر التاريخي غير محسوم. الطلب بيضل عند المالية.',
 'finance-cap-exceeded':'الكمية المدفوعة او البونص تتجاوز المتاح تاريخيا.',
 'stale-finance-ledger':'تغير الرصيد. اعمل تحديث للطلب قبل الاعتماد.',
 'stale-finance-request':'تغيرت حالة الطلب. اعمل تحديث قبل الاعتماد.'
};
const int=x=>/^[0-9]+$/.test(x)?Number(x):NaN;
export function mountSparkWorkbench(root,api,{XLSX,download}={}){
 const d=root.ownerDocument, el=(tag,text)=>{const n=d.createElement(tag);if(text!=null)n.textContent=text;return n;};
 const controls=el('div'),message=el('p','جاهز للتجربة');message.setAttribute('role','status');message.setAttribute('aria-live','polite');
 root.replaceChildren(controls,message);
 const rep=api.role==='representative';
 let busy=false,request=null,pharmacy=null,activePharmacyId='',draftRequestId='',draftLocked=false,visibleLines=[];
 const pendingButtons=new Set();
 const b=(container,id,text,fn)=>{
   const button=el('button',text);button.type='button';button.id=id;container.append(button);pendingButtons.add(button);
   button.addEventListener('click',()=>void run(fn));return button;
 };
 async function run(fn){
   if(busy)return;
   busy=true;
   pendingButtons.forEach(n=>n.disabled=true);
   message.textContent='عم نعالج الطلب...';
   try{await fn();}
   catch(error){message.textContent=failures[error.message]||'ما قدرنا نكمل. إذا كنت عم ترسل طلب، تحقق من رقمه قبل ما تعيد الإرسال.';}
   finally{busy=false;pendingButtons.forEach(n=>n.disabled=false);}
 }
 function reset(){
   pendingButtons.clear();controls.replaceChildren();visibleLines=[];
 }
 function field(container,id,title,{type='text',value='',min}={}){
   const l=el('label',title);l.htmlFor=id;
   const x=el('input');x.id=id;x.type=type;x.value=value;if(min!=null)x.min=String(min);
   container.append(l,x);return x;
 }
 function showDraft(){
   reset();controls.append(el('h2','طلب مرتجع تجريبي'));
   b(controls,'loadPharmacies','تحميل الصيدليات',async()=>{
     const p=await api.readPilot();
     if(p.pharmacyIds.length!==1)throw new Error('single-pilot-pharmacy-required');
     activePharmacyId=p.pharmacyIds[0];pharmacy=await api.readPilot(activePharmacyId);showDraft();message.textContent='تم تحميل '+pharmacy.name;
   });
   if(!pharmacy){showLookup();return;}
   controls.append(el('p',pharmacy.name+' | '+pharmacy.code));
   const form=el('div');controls.append(form);
   for(let i=0;i<4;i++){
     const row=el('div');row.className='pilot-field-row';form.append(row);
     const select=el('select');select.id='batch-'+i;
     const label=el('label','الصنف والباتش '+(i+1));label.htmlFor=select.id;
     const blank=el('option','اختار باتش');blank.value='';select.append(blank);
     pharmacy.rows.forEach((r,j)=>{const op=el('option',r.productName+' | '+r.batch);op.value=String(j);select.append(op);});
     row.append(label,select);
     const amount=field(row,'quantity-'+i,'الكمية',{type:'number',min:1});visibleLines.push({select,amount});
   }
   b(controls,'submitReturnPilot','إرسال طلب المرتجع',async()=>{
     const selection=visibleLines.filter(x=>x.select.value!=='').map(x=>({...pharmacy.rows[Number(x.select.value)],quantity:int(x.amount.value)}));
     if(!selection.length)throw new Error('invalid-submit');
     if(selection.some(x=>!Number.isSafeInteger(x.quantity)||x.quantity<1))throw new Error('invalid-quantity');
     if(new Set(selection.map(x=>JSON.stringify([x.productKey,x.batch]))).size!==selection.length)throw new Error('batch-already-in-request');
     if(draftLocked){message.textContent='الطلب له رقم محفوظ. تحقق منه قبل الإرسال مجددا: '+draftRequestId;return;}
     draftRequestId=api.newId();draftLocked=true;lookup.value=draftRequestId;
     let fresh;
     try{
       fresh=await api.submit({pharmacyId:activePharmacyId,selection,requestId:draftRequestId});
     }catch(error){
       if(['invalid-submit','invalid-quantity','batch-already-in-request','batch-not-purchased','quantity-exceeds-remaining'].includes(error.message))draftLocked=false;
       throw error;
     }
     showRequest(fresh);message.textContent='تم إرسال الطلب '+fresh.id;
   });
   const lookup=showLookup(draftRequestId);
 }
 function showLookup(value=''){
   const region=el('div');region.className='pilot-lookup';controls.append(region);
   const x=field(region,'pilotRequestId','رقم الطلب',{value});
   b(region,'openPilotRequest','فتح الطلب',async()=>{
     const row=await api.openRequest(x.value.trim());showRequest(row);message.textContent='تم تحميل الطلب '+row.id;
   });
   return x;
 }
 function showRequest(row){
   request=row;reset();
   controls.append(el('h2','طلب '+row.id),el('p',labels[row.status]??row.status));
   showLookup(row.id);
   const body=el('div');controls.append(body);
   const amounts=[],splits=[];
   for(const [i,line] of row.lines.entries()){
     const q=el('div');q.className='pilot-field-row';body.append(q);
     q.append(el('p','سطر '+(i+1)+' | كمية '+line.quantity));
     if(rep&&row.status==='returned_to_rep')
       amounts.push(field(q,'adjust-'+i,'الكمية المعدلة',{type:'number',value:String(line.quantity),min:1}));
     if(api.role==='finance'&&row.status==='pending_finance')splits.push({
       paid:field(q,'paid-'+i,'الكمية',{type:'number',value:String(line.quantity),min:0}),
       bonus:field(q,'bonus-'+i,'البونص',{type:'number',value:'0',min:0})
     });
   }
   if(rep&&row.status==='returned_to_rep')b(controls,'correctPilot','إعادة الإرسال بعد التصحيح',async()=>{
      await api.correct(request,amounts.map(x=>int(x.value)));showRequest({...row,status:'pending_returns_manager',revision:row.revision+1});
      message.textContent='تم حفظ التصحيح وإعادة الإرسال.';
   });
   const moves=allowedMoves(api.role,row.status);
   const reason=moves.some(x=>x.startsWith('returned_'))?field(controls,'pilotReturnReason','سبب الارجاع عند الحاجة'):null;
   for(const target of moves)b(controls,'move-'+target,names[target],async()=>{
     await api.move(request,target,reason?.value);showRequest({...row,status:target,revision:row.revision+1});
     message.textContent='تم تحديث الحالة: '+labels[target];
   });
   if(splits.length)b(controls,'approvePilotFinance','اعتماد المالية',async()=>{
     await api.approve(request,splits.map(x=>({paid:int(x.paid.value),bonus:int(x.bonus.value)})));
     showRequest(await api.openRequest(row.id));message.textContent='تم اعتماد المالية.';
   });
   if(XLSX&&download&&['finance','returns_manager'].includes(api.role)&&row.status==='approved_for_export')
     b(controls,'exportPilotExcel','تنزيل Excel',async()=>{
       const book=await api.exportWorkbook(request,XLSX);await download(book,'Returns-Pilot-'+row.id+'.xlsx');message.textContent='تم تنزيل الملف. حالة الطلب ما تغيرت.';
     });
 }
 if(rep)showDraft();else{controls.append(el('h2','مراجعة طلب مرتجع'));showLookup();}
 return {close(){reset();root.replaceChildren();}};
}
