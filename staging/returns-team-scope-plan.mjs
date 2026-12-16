// Produce the complete team preview from the existing approved directory.
// Never automatically assign ambiguous names or overwrite an existing different scope.
import {decodeSalesMapping} from '../shared-sales-mapping.mjs';
const tidy=x=>typeof x==='string'?x.trim().toLocaleLowerCase('ar').replace(/\s+/g,' '):'';
const safeEmail=x=>typeof x==='string'&&x===x.toLowerCase()&&/^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(x);
const aggregate=x=>/^([اأإآ]خرين|[اأإآ]خرى|other|others)$/iu.test(x);
const scoped=new Set(['representative','supervisor']);
export function planTeamScopes({mapping,profiles,existing}){
 const {pairs,revision}=decodeSalesMapping(mapping), names=new Set(), holds=[], records=[];
 for(const [rep,sup] of pairs){names.add('representative:'+tidy(rep));names.add('supervisor:'+tidy(sup));}
 const byName=new Map(),byEmail=new Map();
 for(const profile of profiles){
  if(!safeEmail(profile?.email)||profile.active!==true||!scoped.has(profile.role))continue;
  const name=tidy(profile.displayName), key=profile.role+':'+name;
  const found=byName.get(key)||[];found.push(profile);byName.set(key,found);
  byEmail.set(profile.email,(byEmail.get(profile.email)||0)+1);
 }
 for(const id of [...names].sort()){
  const colon=id.indexOf(':'),role=id.slice(0,colon),scopeKey=id.slice(colon+1),matches=byName.get(id)||[];
  if(aggregate(scopeKey)){holds.push({role,scopeKey,reason:'aggregate-scope-requires-assignment'});continue;}
  if(matches.length!==1||byEmail.get(matches[0].email)!==1){
   holds.push({role,scopeKey,reason:matches.length?'ambiguous-account':'no-matching-account'});continue;
  }
  const {email}=matches[0],prev=existing.get(email);
  if(prev&&(prev.scopeKey!==scopeKey||prev.role!==role||prev.enabled!==true)){
   holds.push({role,scopeKey,reason:'existing-scope-differs'});continue;
  }
  records.push({email,role,scopeKey,enabled:true,state:prev?'unchanged':'proposed'});
 }
 return {revision,records,holds,complete:holds.length===0&&records.length>0};
}

// The admin accepts a specific preview; every source is re-read before writing.
// Storage adapter must implement one atomic transaction and must not use live Firebase for fixtures.
export async function applyTeamScopePreview(preview,store){
 const fail=why=>{throw Object.assign(Error(why),{code:why});};
 if(!preview?.complete||!Array.isArray(preview.records)||preview.records.length>200)fail('scope-preview-is-incomplete');
 const key=x=>JSON.stringify([x.revision,x.records.map(r=>[r.email,r.role,r.scopeKey,r.state]),x.holds]);
 return store.transact(async tx=>{
  const fresh=planTeamScopes(await tx.readSnapshot());
  if(!fresh.complete||key(fresh)!==key(preview))fail('scope-preview-is-stale');
  const proposed=fresh.records.filter(x=>x.state==='proposed');
  for(const row of proposed)tx.createScope(row.email,{role:row.role,scopeKey:row.scopeKey,enabled:true});
  return {revision:fresh.revision,created:proposed.length,unchanged:fresh.records.length-proposed.length};
 });
}
