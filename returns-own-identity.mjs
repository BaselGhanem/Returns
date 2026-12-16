import {auth,db,doc,getDocFromServer,setDoc,serverTimestamp} from './firebase.js';
import {requireReturnsAuth} from './auth.js';
import {ensureOwnRepresentative} from './returns-own-identity-core.mjs?v=1';
const ref=(c,id)=>doc(db,c,id);
const read=async(c,id)=>(await getDocFromServer(ref(c,id))).data();
export const ensureSignedRepresentative=account=>ensureOwnRepresentative(account,{
 uid:()=>auth.currentUser?.uid,
 readScope:async id=>{try{return await read('returns_team_scopes',id);}catch(e){if(e.code!=='permission-denied')throw e;}},
 readProof:id=>read('returns_approval_identities',id),
 createProof:(id,identity)=>setDoc(ref('returns_approval_identities',id),{...identity,confirmedAt:serverTimestamp()})
});
export async function confirmUponEntry(){
 const account=await requireReturnsAuth(['representative']);
 return ensureSignedRepresentative(account);
}
