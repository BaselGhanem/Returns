const activeHosts=new WeakMap();
let closeLast=null, serial=0;
const normalize=v=>String(v??'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f\u064b-\u065f\u0670]/g,'').replace(/[أإآٱ]/g,'ا').replace(/ى/g,'ي').replace(/ـ/g,'').replace(/[٠-٩۰-۹]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.includes(d)?'٠١٢٣٤٥٦٧٨٩'.indexOf(d):'۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/\s+/g,' ').trim();
export function matchesReturnOption(label,aliases,query){
 const source=normalize([label,...aliases].join(' '));
 return normalize(query).split(' ').filter(Boolean).every(term=>source.includes(term));
}
export function enhanceCombobox(select,config={}){
 if(!select||select.multiple){return null;}
 const prior=activeHosts.get(select);if(prior){prior.sync();return prior;}
 const doc=select.ownerDocument,make=(tag,cls)=>{const a=doc.createElement(tag);if(cls)a.className=cls;return a;};
 const host=make('div','search-combobox'),control=make('div','combobox-control'),input=make('input'),toggle=make('button'),menu=make('div','combobox-menu');
 const id='returns-suggest-'+(++serial);
 input.id=id+'-input';input.type='text';input.autocomplete='off';input.setAttribute('role','combobox');input.setAttribute('aria-autocomplete','list');input.setAttribute('aria-expanded','false');input.setAttribute('aria-controls',id);
 const label=select.labels?.[0]??(select.previousElementSibling?.tagName==='LABEL'?select.previousElementSibling:null);
 input.setAttribute('aria-label',config.label||label?.textContent?.trim()||select.getAttribute('aria-label')||config.placeholder||'اختر من القائمة');
 if(label&&select.id&&label.htmlFor===select.id)label.htmlFor=input.id;
 toggle.type='button';toggle.tabIndex=-1;toggle.textContent='⌄';toggle.setAttribute('aria-label','فتح الاقتراحات');
 menu.id=id;menu.setAttribute('role','listbox');menu.hidden=true;
 control.append(input,toggle);host.append(control,menu);
 select.insertAdjacentElement('afterend',host);select.classList.add('native-combobox-select');select.tabIndex=-1;select.setAttribute('aria-hidden','true');
 let open=false,editing=false,highlight=-1,shown=[];
 const selected=()=>select.value?select.selectedOptions?.[0]?.textContent?.trim()||'':'';
 const close=(restore=true)=>{
  open=false;editing=false;menu.hidden=true;host.classList.remove('open');input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');
  highlight=-1;if(restore)input.value=selected();if(closeLast===close)closeLast=null;
 };
 const choose=option=>{
  if(!option||select.disabled)return;
  const old=select.value;select.value=option.value;close();
  if(old!==select.value){
   const E=doc.defaultView.Event;select.dispatchEvent(new E('input',{bubbles:true}));select.dispatchEvent(new E('change',{bubbles:true}));
  }
 };
 const highlightOption=()=>{
  [...menu.querySelectorAll('[role=option]')].forEach((node,i)=>node.classList.toggle('active',i===highlight));
  const node=menu.querySelector('.active');
  if(node){input.setAttribute('aria-activedescendant',node.id);node.scrollIntoView?.({block:'nearest'});}else input.removeAttribute('aria-activedescendant');
 };
 const render=(needle='')=>{
  if(input.disabled)return;
  if(closeLast&&closeLast!==close)closeLast();
  closeLast=close;open=true;menu.hidden=false;host.classList.add('open');input.setAttribute('aria-expanded','true');
  const options=[...select.options].filter(o=>!o.disabled&&(o.value!==''||config.allowEmpty===true));
  const found=options.filter(o=>matchesReturnOption(o.textContent,[o.value,o.dataset.search??''],needle));
  shown=found.slice(0,60);highlight=-1;menu.replaceChildren();
  shown.forEach((option,i)=>{
   const node=make('button','combobox-option');node.id=id+'-'+i;node.type='button';node.tabIndex=-1;
   node.setAttribute('role','option');node.setAttribute('aria-selected',String(option.value===select.value));node.textContent=option.textContent.trim();
   node.addEventListener('pointerdown',e=>{if(e.pointerType!=='touch')e.preventDefault();});
   node.addEventListener('click',()=>choose(option));menu.append(node);
  });
  if(!found.length||found.length>shown.length){
   const info=make('div','combobox-empty');info.textContent=!found.length?'ما في نتائج مطابقة.':'اكتب تفاصيل أكثر لتضييق البحث.';menu.append(info);
  }
 };
 const sync=()=>{
  input.disabled=select.disabled;toggle.disabled=select.disabled;
  input.placeholder=config.placeholder||select.options[0]?.textContent?.trim()||'اكتب للبحث...';
  host.classList.toggle('disabled',select.disabled);
  if(select.disabled){close();return;}
  if(!editing)input.value=selected();
  if(open)render(editing?input.value:'');
 };
 input.addEventListener('focus',()=>{if(!input.disabled){input.select();render();}});
 input.addEventListener('input',()=>{editing=true;render(input.value);});
 input.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&open){e.preventDefault();close();return;}
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){
   e.preventDefault();if(!open)render();
   if(shown.length){if(e.key==='ArrowDown')highlight=Math.min(highlight+1,shown.length-1);else highlight=highlight<0?shown.length-1:Math.max(0,highlight-1);highlightOption();}
  }else if(e.key==='Enter'&&open){
   e.preventDefault();if(highlight>=0||shown.length===1)choose(shown[highlight>=0?highlight:0]);
  }else if(e.key==='Tab')close();
 });
 toggle.addEventListener('pointerdown',e=>{if(e.pointerType!=='touch')e.preventDefault();});
 toggle.addEventListener('click',()=>{if(open){close();}else{input.focus();render();}});
 host.addEventListener('focusout',e=>{if(e.relatedTarget&&!host.contains(e.relatedTarget))close();});
 select.addEventListener('change',()=>{editing=false;sync();});
 const observer=new MutationObserver(sync);observer.observe(select,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['selected','disabled','label','data-search']});
 const api={sync,close,host};activeHosts.set(select,api);select._searchCombobox=api;sync();return api;
}
if(typeof document!=='undefined')document.addEventListener('pointerdown',event=>{
 if(event.target instanceof Element&&!event.target.closest('.search-combobox'))closeLast?.();
});
