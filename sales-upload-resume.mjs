const fail=(code,message)=>{throw Object.assign(Error(message),{code});};
function same(a,b){
 if(Object.is(a,b))return true;
 if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
 const keys=Object.keys(a);
 return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&same(a[k],b[k]));
}
export function validateResume(previous,expected,loaded,planned){
 if(previous?.status==='completed')fail('already-imported','هذا الملف مرفوع ومعتمد مسبقا.');
 if(!previous&&loaded.length)fail('restore-manifest','في دفعات موجودة بدون سجل رفع. وقفنا الاستكمال حتى نراجعها.');
 if(previous&&(!['uploading','paused'].includes(previous.status)||['fileHash','hashAlgorithm','records','pharmacies','documents'].some(k=>previous[k]!==expected[k])))
  fail('import-plan-changed','خطة الرفع الحالية ما بتطابق الدفعة اللي بدأت. ما تم خلط الدفعات.');
 const byId=new Map(planned.map(c=>[c.id,c])),seen=new Set();
 if(byId.size!==planned.length)fail('duplicate-upload-chunk','في تكرار غير متوقع بدفعات الملف.');
 for(const {id,data} of loaded){
  const c=byId.get(id);
  if(!c||seen.has(id)||data.sourceFileHash!==expected.fileHash||data.sourceUploadId!=='upload_'+expected.fileHash||!Object.keys(c).every(k=>same(c[k],data[k])))
   fail('import-content-changed','الدفعات المحفوظة ما بتطابق الملف أو الربط الحالي. ما تم تعديلها.');
  seen.add(id);
 }
 return seen;
}
export function uploadErrorStage(error,phase){
 if(error?.code==='permission-denied')return 'فايربيس رفض صلاحية '+phase+'. الرفع وقف وما تم اعتماد الملف.';
 if(['unavailable','deadline-exceeded'].includes(error?.code))return 'انقطع الاتصال خلال '+phase+'. راجع سجل الرفع قبل ما تحاول مرة ثانية.';
 return error?.message||'تعذر '+phase+'.';
}
