// Confirm only the signed-in Google representative and only a matching enabled scope.
export async function ensureOwnRepresentative(account,store){
 if(account?.role!=='representative'||!account.uid||store.uid()!==account.uid)return 'not-representative';
 const scope=await store.readScope(account.email);
 const key=String(account.displayName??'').trim().toLocaleLowerCase('ar').replace(/\s+/g,' ');
 if(!key||scope?.scopeKey!==key||scope.role!==account.role||scope.enabled!==true)return 'scope-required';
 let proof=await store.readProof(account.email);
 if(store.uid()!==account.uid)return 'session-changed';
 if(!proof){
  try{await store.createProof(account.email,{role:account.role,uid:account.uid});}
  catch(e){proof=await store.readProof(account.email);if(!proof)throw e;}
  proof??=await store.readProof(account.email);
 }
 if(store.uid()!==account.uid)return 'session-changed';
 return proof?.role===account.role&&proof?.uid===account.uid?'confirmed':'identity-mismatch';
}
