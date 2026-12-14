const $=id=>document.getElementById(id);
let role='',catalog={pharmacies:[],batches:[]},lines=[],draftId=crypto.randomUUID(),sequence=0;
const statusLabels={
 pending_returns_manager:'بانتظار رئيس قسم الطلبيات',pending_supervisor:'بانتظار المشرف',pending_market_manager:'بانتظار مدير السوق',
 pending_finance:'بانتظار المالية',approved_for_export:'جاهز للتصدير',returned_to_rep:'معاد للمندوب',returned_to_returns_manager:'معاد لرئيس قسم الطلبيات'
};
const errors={
 'batch-already-in-request':'هاد الباتش موجود بالطلب. عدل السطر الموجود.',
 'batch-not-purchased':'الصيدلية ما اشترت هالصنف من هالباتش.',
 'quantity-exceeds-remaining':'الكمية المطلوبة أكبر من المتبقي.',
 'unauthorized-transition':'الطلب مش في عهدتك للموافقة.', 'out-of-scope':'الصيدلية مش ضمن نطاق هالحساب.',
 'invalid-quantity':'أدخل كمية صحيحة أكبر من صفر.', 'invalid-split':'مجموع المدفوع والبونص لازم يساوي كمية السطر.',
 'same-day-price-order-unavailable':'في أكثر من سعر بيع في نفس اليوم، والترتيب مش متاح. بدها مراجعة مالية.',
 'quantity-exceeds-available-split':'التقسيم المختار يتجاوز المدفوع أو البونص المتبقي. عدل التقسيم.',
 'reason-required':'سبب الإعادة مطلوب.', 'stale-request':'الطلب تغير. حدث القائمة وجرب مرة تانية.'
};
function notice(value,error=false){$('message').textContent=value;$('message').classList.toggle('error',error);}
function failure(e){notice(errors[e.message]||'ما زبطت العملية. تحقق من البيانات وجرب مرة تانية.',true);}
async function api(path,data){
 const r=await fetch(path,{method:data?'POST':'GET',...(data?{headers:{'content-type':'application/json'},body:JSON.stringify(data)}:{})});
 const result=await r.json();if(!r.ok)throw new Error(result.error);return result;
}
const node=(tag,text='',cls='')=>{const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e;};
const button=(title,action,cls='secondary')=>{const b=node('button',title,cls);b.type='button';b.onclick=()=>Promise.resolve(action(b)).catch(failure);return b;};
function redrawDraft(){
 const draft=$('draft');draft.replaceChildren();
 if(!lines.length)draft.append(node('p','ما في سطور مضافة.','empty'));
 lines.forEach((x,i)=>{
  const line=node('div','','draft-row');
  line.append(node('span',x.itemName+' | '+x.batch+' | الكمية:'),node('label'));
  const input=node('input');input.type='number';input.min='1';input.step='1';input.value=String(x.quantity);input.setAttribute('aria-label','كمية '+x.batch);
  input.oninput=()=>{x.quantity=input.valueAsNumber;};
  line.append(input,button('حذف',()=>{lines.splice(i,1);redrawDraft();}));draft.append(line);
 });
 $('submit').disabled=!lines.length;
}
function resetDraft(){lines=[];draftId=crypto.randomUUID();redrawDraft();}
function fillBatches(){
 const menu=$('batch');menu.replaceChildren(new Option('اختار الصنف والباتش',''));
 catalog.batches.filter(x=>x.pharmacyCode===$('pharmacy').value&&x.remaining>0).forEach(x=>{
  const description=x.itemName+' | '+x.batch+' | متبقي '+x.remaining+(x.expiryDates.length?' | ينتهي '+x.expiryDates.join('، '):'')+(x.expiryDates.some(d=>d<new Date().toISOString().slice(0,10))?' · منتهي':'');
  menu.append(new Option(description,JSON.stringify([x.itemName,x.batch])));
 });
}
async function refresh(){
 const request=sequence;
 const next=await api('/api/catalog');const claims=await api('/api/returns');
 if(request!==sequence)return;
 catalog=next;const old=$('pharmacy').value;
 $('pharmacy').replaceChildren(...catalog.pharmacies.map(p=>new Option(p.name,p.code)));if(catalog.pharmacies.some(p=>p.code===old))$('pharmacy').value=old;
 fillBatches();
 const q=$('queue');q.replaceChildren();
 if(!claims.length)q.append(node('p','ما في طلبات لهالدور حاليا.','empty'));
 for(const c of claims){
  const card=node('article','','item'), list=node('ul'), financeInputs=[];
  card.append(node('h3','صيدلية '+c.pharmacyCode),node('span',statusLabels[c.status]||c.status,'pill'));
  for(const x of c.lines)list.append(node('li',x.itemName+' | الباتش '+x.batch+' | الكمية '+x.quantity+(x.expiryDates?.length?' | الانتهاء '+x.expiryDates.join('، '):'')));
  card.append(list);
  if(role==='finance'&&c.status==='pending_finance'){
   c.lines.forEach((x,i)=>{
    const controls=node('div','','actions'), paid=node('input');paid.type='number';paid.min='0';paid.max=String(x.quantity);paid.value=String(x.quantity);
    paid.setAttribute('aria-label','الكمية المدفوعة للباتش '+x.batch);financeInputs.push(paid);const result=node('p','');
    controls.append(node('label','تسعير '+x.batch+' · المدفوع'),paid,button('احسب تقدير السعر',async()=>{
      result.textContent='';
      const quote=await api('/api/returns/'+c.id+'/quote',{line:i,paid:paid.valueAsNumber,bonus:x.quantity-paid.valueAsNumber});
      result.textContent='تقدير غير معتمد: '+quote.total+' | '+quote.allocations.map(a=>a.saleDate+': '+a.paid+' × '+a.unitPrice).join('، ');
    }));card.append(controls,result);
   });
  }
  if(role==='returns_manager'&&c.status==='approved_for_export'){
   const link=node('a','تنزيل كشف Excel');link.href='/api/returns/'+c.id+'/export';link.download='Returns_'+c.id+'.xlsx';card.append(link);
  }
  if(c.canReview){
   const actions=node('div','','actions');
   if(c.status==='returned_to_rep')actions.append(button('إعادة الإرسال',async()=>{
    await api('/api/returns/'+c.id+'/review',{action:'resubmit',revision:c.revision});await refresh();notice('تمت إعادة الإرسال.');
   }));
   else{
    actions.append(button('اعتماد المرحلة',async b=>{
     b.disabled=true;try{
      const splits=financeInputs.map((input,i)=>({paid:input.valueAsNumber,bonus:c.lines[i].quantity-input.valueAsNumber}));
      await api('/api/returns/'+c.id+'/review',{action:'approve',revision:c.revision,...(role==='finance'?{splits}:{})});
      await refresh();notice('تم اعتماد المرحلة.');
     }finally{b.disabled=false;}
    },''));
    const reason=node('input');reason.placeholder='سبب الإعادة';reason.setAttribute('aria-label','سبب الإعادة');reason.maxLength=500;
    actions.append(reason,button('إعادة للتعديل',async()=>{await api('/api/returns/'+c.id+'/review',{action:'return',revision:c.revision,reason:reason.value});await refresh();notice('تمت الإعادة للتعديل.');}));
   }
   card.append(actions);
  }
  q.append(card);
 }
}
$('fixture').onchange=async()=>{
 if(!$('fixture').value)return;
 $('fixture').disabled=true;sequence++;
 try{
  const who=await api('/api/fixture-session',{id:$('fixture').value});
  role=who.role;$('identity').textContent=who.label;$('compose').hidden=role!=='representative';resetDraft();notice('');await refresh();
 }catch(e){failure(e);}finally{$('fixture').disabled=false;}
};
$('pharmacy').onchange=()=>{resetDraft();fillBatches();};
$('line-form').onsubmit=e=>{
 e.preventDefault();
 try{
  const [itemName,batch]=JSON.parse($('batch').value),quantity=$('quantity').valueAsNumber;
  if(lines.some(x=>x.itemName===itemName&&x.batch===batch))throw new Error('batch-already-in-request');
  if(!Number.isSafeInteger(quantity)||quantity<=0)throw new Error('invalid-quantity');
  lines.push({itemName,batch,quantity});redrawDraft();$('quantity').value='';notice('');
 }catch(e){failure(e);}
};
$('submit').onclick=async()=>{
 try{
  $('submit').disabled=true;
  await api('/api/returns',{requestId:draftId,pharmacyCode:$('pharmacy').value,lines});
  resetDraft();await refresh();notice('انرسل الطلب لرئيس قسم الطلبيات.');
 }catch(e){failure(e);}finally{$('submit').disabled=!lines.length;}
};
$('reload').onclick=()=>refresh().catch(failure);
api('/api/fixtures').then(list=>list.forEach(x=>$('fixture').append(new Option(x.label,x.id)))).then(redrawDraft).catch(failure);
