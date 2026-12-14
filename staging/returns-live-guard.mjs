const FIXED_ID = 'single_trial', ROLES = ['representative','returns_manager','supervisor','market_manager','finance'];
const HASH = /^[0-9a-f]{64}$/, REQ = /^trial_[0-9a-f]{32}$/;
const demand = (valid, code) => {if(!valid) throw Object.assign(new Error(code), {code});};
async function verify(readActor, readGate, currentUid, now) {
  const actor = await readActor(), uid = currentUid();
  demand(actor && uid === actor.uid && ROLES.includes(actor.role) && typeof actor.email === 'string','trial-account-required');
  const gate = await readGate(FIXED_ID);
  const binding=gate?.actors?.[actor.role];
  const expires=gate?.expiresAt?.toMillis?.() ?? Number.NaN;
  demand(uid===currentUid() && gate?.enabled===true && Number.isFinite(expires) && expires>now() &&
    binding===uid,'trial-closed-or-account-changed');
  demand(HASH.test(gate.generation) && HASH.test(gate.pharmacyId) && HASH.test(gate.balanceId) && REQ.test(gate.requestId),'trial-invalid-scope');
  return Object.freeze({uid,email:actor.email,role:actor.role,requestId:gate.requestId,pharmacyId:gate.pharmacyId,balanceId:gate.balanceId,generation:gate.generation});
}
export async function launchSingleTrial({readActor,readGate,currentUid,now=Date.now}) {
  const binding = await verify(readActor,readGate,currentUid,now);
  return Object.freeze({binding,recheck:async()=>{
    const current=await verify(readActor,readGate,currentUid,now);
    demand(Object.keys(binding).every(key=>current[key]===binding[key]),'trial-scope-changed');
    return current;
  }});
}