// Pure adapter for access records from the live project. No identity guessed from a display name.
// Call only with docs read by an authorized admin and an approved scope mapping.
const allowed=new Set(['representative','supervisor','returns_manager','market_manager','finance']);
const safeEmail=s=>typeof s==='string'&&s===s.toLowerCase()&&/^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(s);
const scoped=new Set(['representative','supervisor']);
export function translateExistingAccess({profiles,proofs,scopeByEmail}){
 const verified=new Map(), ambiguities=new Set(), out=[], holds=[], uids=new Set();
 for(const p of proofs){
  if(!safeEmail(p?.email)||typeof p.uid!=='string'||!/^[-_a-zA-Z0-9]{1,128}$/.test(p.uid)||!allowed.has(p.role))continue;
  const previous=verified.get(p.email);
  if(previous&&(previous.uid!==p.uid||previous.role!==p.role))ambiguities.add(p.email);
  verified.set(p.email,p);
 }
 const active=profiles.filter(x=>x?.active===true&&allowed.has(x.role));
 const count=new Map();
 for(const p of active)count.set(p.email,(count.get(p.email)||0)+1);
 for(const p of active){
  const proof=verified.get(p.email),scope=scopeByEmail.get(p.email);
  if(!safeEmail(p.email)||count.get(p.email)!==1||!proof||ambiguities.has(p.email)||p.role!==proof.role){
   holds.push({role:p.role,reason:'missing-or-conflicting-verified-identity'});continue;
  }
  if(scoped.has(p.role)&&(!scope||scope.role!==p.role||typeof scope.key!=='string'||scope.key.trim()!==scope.key||scope.key.length===0)){
   holds.push({role:p.role,reason:'missing-approved-scope'});continue;
  }
  if(uids.has(proof.uid)){holds.push({role:p.role,reason:'duplicate-verified-uid'});continue;}
  uids.add(proof.uid);
  out.push({email:p.email,active:true,role:p.role,boundUid:proof.uid,scopeKey:scoped.has(p.role)?scope.key:''});
 }
 return {ready:holds.length===0,roles:out,holds};
}
