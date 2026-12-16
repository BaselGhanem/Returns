import {auth,db,doc,getDocFromServer} from './firebase.js';
import {requireReturnsAuth} from './auth.js';
const pages={
 'rep.html':'representative',
 'returns_manager.html':'returns_manager',
 'supervisor.html':'supervisor',
 'market_manager.html':'market_manager',
 'finance.html':'finance'
};
async function start(){
 const page=location.pathname.split('/').at(-1), role=pages[page];
 if(!role)return;
 const profile=await requireReturnsAuth([role]);
 if(!profile)return;
 const read=async(k,id)=>(await getDocFromServer(doc(db,k,id))).data();
 const gate=await read('returns_team_control','current');
 if(gate?.enabled!==true||gate.schemaVersion!==2||auth.currentUser?.uid!==profile.uid)return;
 if(role==='representative'||role==='supervisor'){
  const scope=await read('returns_team_scopes',profile.email);
  const key=role==='representative'?profile.repKey:profile.supervisorKey;
  if(!key||scope?.role!==role||scope.enabled!==true||scope.scopeKey!==key)return;
 }
 if(auth.currentUser?.uid===profile.uid)location.replace('team-'+page);
}
void start().catch(()=>{});
