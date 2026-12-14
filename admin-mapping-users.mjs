const trim=v=>String(v??'').trim(), nameKey=v=>trim(v).toLocaleLowerCase('ar').replace(/\s+/g,' ');
const ROLES=['representative','supervisor'];
const scope=email=>'returns.mapping.directory.v1:'+trim(email).toLowerCase();
const valid=r=>r&&ROLES.includes(r.role)&&typeof r.name==='string'&&r.name===trim(r.name)&&r.name.length>=1&&r.name.length<=120;
export function mappingDirectory(rows){
 const found=new Map();
 for(const row of rows){
  for(const [role,value] of [['representative',row['اسم المندوب']],['supervisor',row['اسم المشرف']]]){
   const name=trim(value);if(!name)continue;
   const item={role,name};
   if(!valid(item))throw Error('اسم في ملف الربط أطول من 120 حرف.');
   const id=role+'|'+nameKey(name);
   if(!found.has(id))found.set(id,item);
  }
 }
 if(found.size>3000)throw Error('ملف الربط فيه أكثر من 3000 اسم؛ جرّب ملف أصغر.');
 return [...found.values()].sort((a,b)=>ROLES.indexOf(a.role)-ROLES.indexOf(b.role)||a.name.localeCompare(b.name,'ar'));
}
export function readMappingDirectory(storage,email){
 try{
   const state=JSON.parse(storage.getItem(scope(email))||'null');
   return Array.isArray(state)&&state.length<=3000&&state.every(valid)?state:[];
 }catch{return [];}
}
export function writeMappingDirectory(storage,email,rows){
 if(!trim(email)||!Array.isArray(rows)||rows.length>3000||!rows.every(valid))return false;
 try{if(rows.length)storage.setItem(scope(email),JSON.stringify(rows));else storage.removeItem(scope(email));return true;}catch{return false;}
}
export function matchMappingUsers(directory,accounts){
 const users=new Map();
 for(const {role,displayName,active} of accounts){
  const id=role+'|'+nameKey(displayName);
  const current=users.get(id)||{active:0,paused:0};
  current[active?'active':'paused']++;
  users.set(id,current);
 }
 return directory.map(item=>({...item,...(users.get(item.role+'|'+nameKey(item.name))||{active:0,paused:0})}));
}
