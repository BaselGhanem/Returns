const clean=x=>typeof x==='string'?x.trim():'';
const key=x=>clean(x).toLocaleLowerCase('ar').replace(/\s+/g,' ');
const generic=x=>/^([اأإآ]خرين|[اأإآ]خرى|other|others)$/iu.test(key(x));
const staff=['representative','supervisor','returns_manager','market_manager','finance'];
const approval=['returns_manager','market_manager','finance'];
export function teamReadiness(mapping,profiles,proofs,scopes){
 const proposals=[], rejects=[], leaders=[];
 const byRole=(role,name)=>profiles.filter(p=>p.active===true&&p.role===role&&key(p.displayName)===key(name));
 const confirmed=p=>Boolean(p&&proofs.get(p.id)?.role===p.role&&clean(proofs.get(p.id)?.uid));
 const used=new Map();
 for(const p of profiles.filter(p=>p.active&&staff.includes(p.role)&&confirmed(p))){
  const uid=proofs.get(p.id).uid;
  used.set(uid,(used.get(uid)||0)+1);
 }
 const safe=p=>confirmed(p)&&used.get(proofs.get(p.id).uid)===1;
 const add=(role,name)=>{
  const candidates=byRole(role,name);
  if(generic(name)){rejects.push({role,name,status:'placeholder'});return;}
  if(candidates.length!==1){rejects.push({role,name,status:candidates.length?'ambiguous':'missing'});return;}
  const p=candidates[0], scope=scopes?.get(p.id), scopeKey=key(name);
  if(confirmed(p)&&!safe(p)){rejects.push({role,name,status:'duplicate-identity'});return;}
  proposals.push({role,name,accountId:p.id,scopeKey,status:!safe(p)?'confirm-needed':
    scope?.role===role&&scope?.enabled===true&&scope.scopeKey===scopeKey?'in-place':'ready-to-link'});
 };
 for(const pair of mapping.pairs)add('representative',pair[0]);
 const supervisorNames=new Map(mapping.pairs.map(([,n])=>[key(n),n]));
 for(const n of supervisorNames.values())add('supervisor',n);
 for(const role of approval){
  const ok=profiles.filter(p=>p.active&&p.role===role&&safe(p));
  leaders.push({role,count:ok.length,status:ok.length===1?'verified':ok.length>1?'ambiguous':'missing'});
 }
 return {proposals,rejects,leaders};
}
