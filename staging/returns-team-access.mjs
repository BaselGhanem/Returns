// Browser/storage adapters are provided by the caller; no hidden Firebase mutations.
const supported=new Set(['representative','supervisor','returns_manager','market_manager','finance']);
const scoped=new Set(['representative','supervisor']);
const emailValid=s=>typeof s==='string'&&s===s.toLowerCase()&&/^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(s);
const uidValid=s=>typeof s==='string'&&/^[-_a-zA-Z0-9]{1,128}$/.test(s);
const keyValid=s=>typeof s==='string'&&s.length>0&&s.length<=120&&s.trim()===s;
const blocked=reason=>({ready:false,reason});
export async function prepareTeamIdentity({email,uid,role},adapter,{confirm=false}={}){
 if(!emailValid(email)||!uidValid(uid)||!supported.has(role))return blocked('invalid-profile');
 const profile=await adapter.readProfile(email);
 if(profile?.active!==true||profile.role!==role)return blocked('inactive-or-changed-role');
 let scopeKey='';
 if(scoped.has(role)){
  const scope=await adapter.readScope(email);
  if(scope?.role!==role||scope.enabled!==true||!keyValid(scope.scopeKey))return blocked('missing-approved-scope');
  scopeKey=scope.scopeKey;
 }
 let proof=await adapter.readProof(email);
 if(!proof&&!confirm)return blocked('confirm-google-account');
 if(!proof&&confirm){
  try{await adapter.createOwnProof(email,{uid,role});}catch(original){
   proof=await adapter.readProof(email);
   if(!proof)throw original;
  }
  proof??=await adapter.readProof(email);
 }
 if(proof?.role!==role||proof.uid!==uid)return blocked('google-identity-mismatch');
 return {ready:true,profile:{email,boundUid:uid,role,scopeKey,active:true}};
}
export function validateTeamScopeAssignment(profile,request){
 if(!profile?.active||!scoped.has(profile.role)||profile.role!==request?.role||!keyValid(request.scopeKey)||typeof request.enabled!=='boolean')
  throw Object.assign(new Error('invalid-team-scope'),{code:'invalid-team-scope'});
 return {role:request.role,scopeKey:request.scopeKey,enabled:request.enabled};
}
