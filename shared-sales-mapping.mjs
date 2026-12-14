import {mappingDirectory} from './admin-mapping-users.mjs';
const max=3000, bytesLimit=160000;
const s=x=>typeof x==='string'?x.trim():'';
const key=x=>s(x).toLocaleLowerCase('ar').replace(/\s+/g,' ');
const okName=x=>typeof x==='string'&&x===x.trim()&&x.length>0&&x.length<=120;
function enforce(ok,message){if(!ok)throw Error(message);}
export function mappingFromPairs(pairs){
 enforce(Array.isArray(pairs)&&pairs.length>0&&pairs.length<=max,'عدد أسطر الربط خارج الحد.');
 const supervisors=new Map(), canonical=[];
 for(const pair of pairs){
  enforce(Array.isArray(pair)&&pair.length===2&&pair.every(okName),'اسم ناقص أو أطول من 120 حرف في الربط.');
  const [rep,supervisor]=pair, id=key(rep);
  if(supervisors.has(id)){
   enforce(supervisors.get(id)===supervisor,'المندوب مربوط بأكثر من مشرف.');
   continue;
  }
  supervisors.set(id,supervisor);canonical.push([rep,supervisor]);
 }
 canonical.sort((a,b)=>key(a[0]).localeCompare(key(b[0]),'ar'));
 const directory=mappingDirectory(canonical.map(([rep,supervisor])=>({'اسم المندوب':rep,'اسم المشرف':supervisor})));
 return {supervisors,directory,pairs:canonical};
}
export function encodeSalesMapping(pairs){
 const {pairs:rows}=mappingFromPairs(pairs);
 const pairsJson=JSON.stringify(rows);
 enforce(new TextEncoder().encode(pairsJson).length<=bytesLimit,'ملف الربط أكبر من الحد المسموح.');
 return {schemaVersion:1,pairsJson,count:rows.length};
}
export function decodeSalesMapping(data){
 enforce(data?.schemaVersion===1&&typeof data.pairsJson==='string'&&new TextEncoder().encode(data.pairsJson).length<=bytesLimit
   &&Number.isSafeInteger(data.revision)&&data.revision>=1,'صيغة ملف الربط المعتمد غير صالحة.');
 const rows=JSON.parse(data.pairsJson), mapping=mappingFromPairs(rows);
 enforce(rows.length===data.count&&mapping.pairs.length===data.count,'عدد الأسماء لا يطابق ملف الربط المعتمد.');
 return {...mapping,revision:data.revision};
}
export async function saveSalesMapping({store,pairs,expectedRevision}){
 const next=encodeSalesMapping(pairs);
 return store.update(current=>{
   const old=current?decodeSalesMapping(current).revision:0;
   enforce(Number.isSafeInteger(expectedRevision)&&old===expectedRevision,'أدمن ثاني عدل الربط. حدّث الصفحة وراجع النسخة الحالية قبل الاستبدال.');
   return {...next,revision:old+1};
 });
}
