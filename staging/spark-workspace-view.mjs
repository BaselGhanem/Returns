// Bind to each existing role container only after the application has verified its profile.
import {listSparkPharmacies,listSparkBatches,loadSparkAvailability,listSparkCorrections} from './spark-representative-workspace.mjs';
import {readSparkInbox,readSparkApprovedFinance,actOnSparkRequest} from './spark-role-workspace.mjs';
import {submitSparkReturn,correctSparkReturn} from './spark-long-client.mjs';
import {financeExportWorkbook} from './returns-team-finance-export.mjs';
const labels={representative:'طلب مرتجع جديد',returns_manager:'مدير الطلبيات',supervisor:'المشرف',market_manager:'مدير السوق',finance:'المالية'};
const errors={'github-sales-unavailable':'تعذر قراءة ملفات المبيعات من GitHub. حدث الصفحة وحاول مرة ثانية.','github-sales-files-missing':'ما في ملفات مبيعات متاحة على GitHub.','invalid-github-sales-workbook':'صيغة ملف المبيعات غير صالحة.','invalid-github-sales-row':'في صف غير صالح بملف المبيعات.','overlapping-github-sales-files':'فترات ملفات المبيعات متداخلة. راجع الملفات قبل الارسال.','conflicting-github-pharmacy':'في تعارض في توزيع الصيدليات بملف المبيعات.','github-sales-changed-during-load':'تغير ملف المبيعات اثناء القراءة. حدث الصفحة.','github-batch-not-ready-for-submission':'الباتش ظاهر في المبيعات ولسا بحاجة اعتماد للارسال.','resource-exhausted':'Firebase وصل حد الاستخدام. الطلب لم يسجل.','batch-not-purchased':'راجع الباتش والكمية حسب المبيعات.','quantity-exceeds-remaining':'الكمية المطلوبة اكبر من المتاح. حدث الرصيد وحاول مرة ثانية.','invalid-split':'راجع توزيع الكمية بين المدفوع والمجاني.','reason-required':'اكتب السبب اولا.','permission-denied':'ما عندك صلاحية لهالاجراء او تغيرت حالة الطلب.'};
const safe=async fn=>{try{await fn();}catch{}};
export function mountSparkWorkspace(root,db,profile,{api={listSparkPharmacies,listSparkBatches,loadSparkAvailability,listSparkCorrections,readSparkInbox,readSparkApprovedFinance,actOnSparkRequest,submitSparkReturn,correctSparkReturn},onError=()=>{}}={}){
 if(!root?.ownerDocument||profile?.active!==true||!labels[profile.role])throw Error('invalid-workspace');
 const doc=root.ownerDocument;
 const el=(tag,text)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;return n;};
 const act=(name,fn)=>{const b=el('button',name);b.type='button';b.onclick=()=>safe(fn);return b;};
 const note=el('p');note.setAttribute('role','status');
 const content=el('section');root.replaceChildren(el('h2',labels[profile.role]),note,content);
 let disposed=false,busy=false,repeat=null;
 function report(err){if(!disposed)note.textContent=errors[err?.code]||'ما تمت العملية. حدث الصفحة وراجع الحالة قبل ما تعيدها.';onError(err);}
 async function run(fn,success=''){
  if(disposed||busy)return;
  busy=true;
  try{await fn();if(!disposed)note.textContent=success;}
  catch(err){report(err);}
  finally{busy=false;}
 }
 function section(title){
  const block=el('section');block.append(el('h3',title));return block;
 }
 const field=(host,title,input)=>{const names=el('label',title+' ');names.append(input);host.append(names);return input;};
 const makeSelect=(intro)=>{const node=el('select'),none=el('option',intro);none.value='';node.append(none);return node;};
 const addOption=(node,value,title)=>{const option=el('option',title);option.value=value;node.append(option);};
 const number=()=>{const n=el('input');n.type='number';n.min='0';n.step='1';return n;};
 const value=(n)=>n.value===''?null:Number(n.value);
 const sum=(parts)=>parts.reduce((n,x)=>n+x,0);
 const indexPage=async(read)=>{
  const rows=[];let after=null;
  do{const result=await read({pageSize:60,after});rows.push(...result.rows);after=result.after;}while(after&&!disposed);
  return rows;
 };
 if(profile.role==='representative'){
  const form=section('الصيدلية والباتش'),pharmacy=field(form,'الصيدلية',makeSelect('اختار الصيدلية'));
  const type=field(form,'نوع المرتجع',makeSelect('اختار نوع المرتجع'));
  addOption(type,'good','بضاعة جيدة');addOption(type,'expired','منتهي الصلاحية');
  const noteField=field(form,'ملاحظة اختيارية',el('textarea'));noteField.maxLength=500;
  const lineWrap=el('section'), list=new Map();
  form.append(lineWrap);content.append(form);
  let epoch=0;
  function addLine(){
   if(lineWrap.children.length>=4)return;
   const line=el('fieldset'),batch=field(line,'الصنف والباتش',makeSelect('اختار الباتش')),quantity=field(line,'الكمية',number()),avail=el('p');
   quantity.min='1';quantity.disabled=true;
   for(const row of list.values())addOption(batch,row.id,row.productName+' | '+row.batch);
   batch.addEventListener('change',async ()=>{
    const selected=batch.value;quantity.disabled=true;quantity.value='';avail.textContent='';
    if(!selected)return;
    try{const q=await api.loadSparkAvailability(db,profile,selected,list.get(selected)?.catalogPage);if(disposed||!line.isConnected||batch.value!==selected)return;avail.textContent=(q.label||'المتاح')+': '+q.available;quantity.max=String(q.available);quantity.disabled=q.available===0;}
    catch(err){if(!disposed&&line.isConnected&&batch.value===selected)report(err);}
   });
   line.append(avail,act('ازالة السطر',()=>{line.remove();repeat=null;}));
   line.read=()=>{const catalogPage=list.get(batch.value)?.catalogPage;return {balanceId:batch.value,quantity:value(quantity),...(catalogPage?{catalogPage}:{})};};lineWrap.append(line);
  }
  pharmacy.addEventListener('change',async ()=>{
   const selected=pharmacy.value,token=++epoch;
   list.clear();lineWrap.replaceChildren();repeat=null;if(!selected)return;
   try{
    const rows=await indexPage(x=>api.listSparkBatches(db,profile,selected,x));
    if(disposed||token!==epoch)return;
    rows.sort((a,b)=>(a.productName+' '+a.batch).localeCompare(b.productName+' '+b.batch,'ar'));
    for(const row of rows){if(list.has(row.id))throw Error('duplicate-catalog-batch');list.set(row.id,row);}
    if(rows.length)addLine();else note.textContent='ما في باتشات متاحة للصيدلية.';
   }catch(err){if(token===epoch)report(err);}
  });
  form.append(act('اضافة باتش',()=>{if(list.size)addLine();}),act('ارسال المرتجع',()=>run(async ()=>{
   const lines=[...lineWrap.children].map(x=>x.read());
   if(!pharmacy.value||!type.value||!lines.length||lines.some(x=>!x.balanceId||!Number.isSafeInteger(x.quantity)||x.quantity<1)||new Set(lines.map(x=>x.balanceId)).size!==lines.length)
     throw Error('invalid-input');
   const fingerprint=JSON.stringify([pharmacy.value,type.value,noteField.value.trim(),lines]);
   if(repeat?.fingerprint!==fingerprint)repeat={fingerprint,requestId:doc.defaultView.crypto.randomUUID()};
   await api.submitSparkReturn(db,profile.boundUid,{requestId:repeat.requestId,pharmacyId:pharmacy.value,lines,returnType:type.value,note:noteField.value.trim()});
   if(disposed)return;
   repeat=null;lineWrap.replaceChildren();if(list.size)addLine();
  },'تم ارسال المرتجع.')));
  if(api.listSparkCorrections&&api.correctSparkReturn){
   const correction=section('طلبات بحاجة تعديل'), inbox=el('div');
   correction.append(act('عرض الطلبات المعادة',()=>run(async ()=>{
    const returned=await indexPage(x=>api.listSparkCorrections(db,profile,x));
    if(disposed)return;
    inbox.replaceChildren();
    if(!returned.length){inbox.append(el('p','ما في طلبات معادة للتعديل.'));return;}
    for(const request of returned){
     const card=section(request.pharmacyName||'مرتجع');
     card.append(el('p',request.reason||''));
     const quantities=request.lines.map(line=>{
      const n=field(card,line.productName+' | '+line.batch,number());n.min='1';n.value=String(line.quantity);return n;
     });
     card.append(act('اعادة الارسال',()=>run(async ()=>{
      const next=quantities.map(value);
      if(next.some(n=>!Number.isSafeInteger(n)||n<1))throw Error('invalid-input');
      await api.correctSparkReturn(db,request.id,{revision:request.revision,quantities:next});
      if(!disposed)card.remove();
     },'تم ارسال التعديل.')));
     inbox.append(card);
    }
   })),inbox);
   content.append(correction);
  }
  void run(async ()=>{
   const rows=await indexPage(x=>api.listSparkPharmacies(db,profile,x));
   if(disposed)return;rows.sort((a,b)=>a.pharmacyName.localeCompare(b.pharmacyName,'ar'));
   for(const row of rows)addOption(pharmacy,row.id,row.pharmacyName+' | '+row.pharmacyCode);
  });
 }else{
  const list=el('section');content.append(act('تحديث القائمة',()=>run(render)),list);
  if(profile.role==='finance'&&api.readSparkApprovedFinance){
   const exported=section('الطلبات المعتمدة للتصدير'), rows=el('div');
   exported.append(act('عرض الطلبات المعتمدة',()=>run(async ()=>{
    const data=await api.readSparkApprovedFinance(db,profile,{pageSize:50});
    if(disposed)return;
    rows.replaceChildren();
    if(!data.length)rows.append(el('p','ما في طلبات معتمدة.'));
    for(const request of data){
     const r=section(request.pharmacyName+' | '+request.pharmacyCode);
     r.append(act('تنزيل Excel',()=>run(async ()=>{
      const xlsx=doc.defaultView.XLSX;
      if(!xlsx)throw Error('xlsx-unavailable');
      xlsx.writeFile(financeExportWorkbook(request,xlsx),'Return-'+request.id+'.xlsx');
     },'تم تجهيز ملف المرتجع.')));
     rows.append(r);
    }
   })),rows);
   content.append(exported);
  }
  async function render(){
   const rows=await api.readSparkInbox(db,profile,{pageSize:50});if(disposed)return;
   list.replaceChildren();
   if(!rows.length){list.append(el('p','ما في طلبات بانتظارك.'));return;}
   for(const row of rows){
    const card=section((row.pharmacyName||'صيدلية')+' | '+(row.pharmacyCode||''));
    card.append(el('p',(row.returnType==='expired'?'منتهي الصلاحية':'بضاعة جيدة')+(row.note?' | '+row.note:'')));
    const notes=field(card,'السبب عند الارجاع او الرفض',el('textarea'));notes.maxLength=500;
    const splits=[];
    for(const l of row.lines){
     const r=el('fieldset');r.append(el('legend',(l.productName||'صنف المرتجع')+' | '+(l.batch||'')+' | الكمية '+l.quantity));
     if(profile.role==='finance'){
      const paid=field(r,'مدفوع',number()),bonus=field(r,'مجاني',number());paid.max=bonus.max=String(l.quantity);
      paid.required=bonus.required=true;
      paid.addEventListener('input',()=>{if(value(paid)!=null&&value(paid)>=0&&value(paid)<=l.quantity)bonus.value=String(l.quantity-value(paid));});
      splits.push(()=>({paid:value(paid),bonus:value(bonus)}));
     }
     card.append(r);
    }
    const send=action=>run(async ()=>{
     const split=splits.map(x=>x());
     if(action==='approve'&&profile.role==='finance'&&split.some((s,i)=>!Number.isSafeInteger(s.paid)||!Number.isSafeInteger(s.bonus)||s.paid<0||s.bonus<0||sum(Object.values(s))!==row.lines[i].quantity))throw Object.assign(Error(),{code:'invalid-split'});
     if(action!=='approve'&&!notes.value.trim())throw Object.assign(Error(),{code:'reason-required'});
     await api.actOnSparkRequest(db,profile,row,{action,reason:notes.value,splits:split});await render();
    },'تم تسجيل الاجراء.');
    card.append(act('اعتماد',()=>send('approve')),act('ارجاع للتعديل',()=>send('return')));
    if(profile.role==='returns_manager')card.append(act('رفض نهائي',()=>send('reject')));
    list.append(card);
   }
  }
  void run(render);
 }
 return ()=>{disposed=true;root.replaceChildren();};
}
