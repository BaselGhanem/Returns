export const APPROVAL_ROLES = Object.freeze([
 ['returns_manager','رئيس قسم الطلبيات'],['supervisor','المشرف'],['market_manager','مدير السوق'],['finance','المالية']
]);
export const approvalRole=key=>APPROVAL_ROLES.some(([k])=>k===key);
const normalize=s=>String(s??'').trim().toLocaleLowerCase('ar').replace(/\s+/g,' ');
function demand(ok,msg){if(!ok)throw Error(msg);}
export function planApprovalBinding({gate,scope,activeGeneration,profiles,proofs,now}){
 demand(gate?.enabled===true,'لا توجد تجربة قابلة للربط.');
 demand(gate.generation===activeGeneration&&scope?.pilotGeneration===gate.generation&&scope.enabled===true,'معاينة الصيدلية الحالية ما بتطابق تجربة الاختبار.');
 const until=gate.expiresAt?.toMillis?.();
 demand(Number.isFinite(until)&&Number.isFinite(now),'وقت التجربة غير صالح.');
 const actors={...gate.actors};
 demand(typeof actors.representative==='string'&&actors.representative===scope.repUid,'حساب المندوب لا يطابق الصيدلية.');
 for(const [role,label] of APPROVAL_ROLES){
  const profile=profiles[role], proof=proofs[role];
  demand(profile?.active===true&&profile.role===role&&proof?.role===role&&typeof proof.uid==='string'&&proof.uid.length>0&&proof.uid.length<=128,`حساب ${label} غير مؤكد.`);
  if(role==='supervisor')demand(normalize(profile.displayName)===normalize(scope.supervisorKey),'الحساب المختار مش للمشرف المربوط بالصيدلية.');
  demand(!actors[role]||actors[role]===proof.uid,`تم ربط حساب مختلف لدور ${label}. ما غيرناه.`);
  actors[role]=proof.uid;
 }
 demand(new Set(Object.values(actors)).size===5,'لازم حساب مختلف لكل دور.');
 const expired=until<=now;
 demand(!expired||!gate.approvalResumeAt,'ساعة الاستكمال استخدمت سابقا؛ ما منمددها مرة ثانية.');
 return {actors,expired,changed:APPROVAL_ROLES.some(([role])=>!gate.actors[role])};
}
