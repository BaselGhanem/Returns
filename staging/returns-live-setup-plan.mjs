import {projectReservationSeed} from './spark-reservation-seed.mjs';
export async function prepareScopedPilot(spec, read, progress, digest = async value =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value))))].map(x=>x.toString(16).padStart(2,'0')).join('')) {
  const {email,uid,repKey,pharmacyCode}=spec;
  const importIds=[...spec.importIds].sort();
  const limit=601, pageSize=40, selected=new Map(), saleIds=new Set(), balances=new Map();
  let fetched=0, matched=0, cursor=null, pharmacyName=null, supervisorKey=null;
  const key=x=>typeof x==='string'&&x.length<=200&&x.trim()===x&&x.length>0;
  const assert=(condition,message)=>{if(!condition)throw new Error(message);};
  assert(key(repKey)&&key(pharmacyCode)&&key(email)&&key(uid)&&importIds.length>0&&new Set(importIds).size===importIds.length,'نطاق الاختبار غير صالح');
  for(const id of importIds){
    const m=await read.manifest(id);
    assert(m?.id===id&&m.status==='completed'&&m.hashAlgorithm==='SHA-256'&&m.completedAt&&id==='upload_'+m.fileHash&&
      Number.isSafeInteger(m.documents)&&m.documents>0&&m.documents===m.completedDocuments&&Number.isSafeInteger(m.records)&&m.records>=m.documents,
      'بيانات اعتماد احد الملفات مش مكتملة');
    selected.set(id,{manifest:m,docs:0,rows:0});
  }
  const visited=new Set(),sourceRows=[];
  while(fetched<limit){
    const count=Math.min(pageSize,limit-fetched);
    const part=await read.page(pharmacyCode,cursor,count,fetched);
    assert(Array.isArray(part)&&part.length<=count,'نتيجة قراءة غير متوقعة');
    if(!part.length)break;
    fetched+=part.length;
    assert(fetched<limit,'الصيدلية تجاوزت سقف 600 مستند. اختار صيدلية ثانية للفحص.');
    for(const chunk of part){
      assert(key(chunk.id)&&!visited.has(chunk.id)&&chunk.pharmacyCode===pharmacyCode,'تكرار او اختلاف في دفعات الصيدلية');
      visited.add(chunk.id);
      const s=selected.get(chunk.sourceUploadId);
      if(!s)continue;
      assert(chunk.sourceFileHash===s.manifest.fileHash&&chunk.repKey===repKey&&key(chunk.pharmacyName)&&
        Array.isArray(chunk.records)&&chunk.records.length>0&&chunk.records.length<=160,'ربط الصيدلية بالمندوب او ملف الرفع مختلف');
      assert(pharmacyName===null||pharmacyName===chunk.pharmacyName,'اسم الصيدلية مختلف بين الملفات');
      pharmacyName=chunk.pharmacyName;
      s.docs++;
      matched++;
      for(const row of chunk.records){
        const {saleId,productName,batch,soldQty,bonusQty}=row;
        assert([saleId,productName,batch,row.supervisorKey].every(key)&&!saleIds.has(saleId)&&row.pharmacyCode===pharmacyCode&&
          row.repKey===repKey&&row.repPharmacyKey===chunk.repPharmacyKey,'بيانات صنف ناقصة او مكررة');
        assert(supervisorKey===null||supervisorKey===row.supervisorKey,'مشرف الصيدلية مختلف بين الملفات');
        supervisorKey=row.supervisorKey;
        assert([soldQty,bonusQty,soldQty+bonusQty].every(n=>Number.isSafeInteger(n)&&n>=0)&&soldQty+bonusQty>0,'كمية بيع غير صالحة');
        saleIds.add(saleId);
        sourceRows.push(row);
        s.rows++;
        const productKey=productName.toLocaleLowerCase('ar').replace(/\s+/g,' ');
        const k=JSON.stringify([productKey,batch]);
        const line=balances.get(k)||{productName,productKey,batch,totalPurchased:0};
        line.totalPurchased+=soldQty+bonusQty;
        assert(Number.isSafeInteger(line.totalPurchased),'كمية الباتش خارج النطاق');
        balances.set(k,line);
      }
    }
    progress(fetched,matched);
    cursor=part.at(-1).id;
    if(part.length<count)break;
  }
  assert([...selected.values()].every(s=>s.docs<=s.manifest.documents&&s.rows<=s.manifest.records),'دفعات الصيدلية ما بتطابق سجلات الرفع');
  const batches=[...balances.entries()].sort((a,b)=>a[0].localeCompare(b[0])).map(x=>x[1]);
  assert(batches.length>0,'ما في باتشات لهاي الصيدلية بالملفات المختارة');
  const binding={uid,email,repKey};
  const data={pharmacyCode,pharmacyName,rowsJson:JSON.stringify(batches)};
  assert(new TextEncoder().encode(JSON.stringify(data)).length<=180000,'معاينة الصيدلية اكبر من الحد');
  const rows=[{id:await digest(pharmacyCode),data}];
  return {generation:await digest({schema:1,binding,importIds,rows}),binding,importIds,rows,expectedReads:limit+importIds.length,processed:saleIds.size,sourceRows,supervisorKey};
}
export async function prepareOneIntakeSeed(plan,productKey,batch,requestId){
 if(!/^trial_[a-f0-9]{32}$/.test(requestId)||plan?.rows?.length!==1||typeof plan.supervisorKey!=='string')throw Error('نطاق تجهيز الطلب مش صالح.');
 const row=plan.rows[0], source=JSON.parse(row.data.rowsJson);
 const items=source.filter(x=>x.productKey===productKey&&x.batch===batch);
 if(items.length!==1)throw Error('اختار باتش واحد من الفهرس المعتمد.');
 const records=plan.sourceRows.filter(x=>x.productName.toLocaleLowerCase('ar').replace(/\s+/g,' ')===productKey&&x.batch===batch);
 const scoped={...plan,rows:[{id:row.id,data:{...row.data,rowsJson:JSON.stringify(items)}}]};
 const seed=await projectReservationSeed(scoped,records,new Map([[row.data.pharmacyCode,plan.supervisorKey]]));
 if(seed.holds.length||seed.finance.length!==1||seed.stock.length!==1)throw Error('السعر التاريخي لهالباتش غير محسوم. ما تم تفعيله.');
 const quantities=seed.stock[0].data.totalPurchased;
 const item=items[0],book=seed.finance[0];
 if(book.tiers.length>25)throw Error('تسعير هالباتش تجاوز حد التجربة. اختار باتش ثاني.');
 const details={pharmacyId:row.id,pharmacyCode:row.data.pharmacyCode,pharmacyName:row.data.pharmacyName,balanceId:seed.stock[0].id,productName:item.productName,productKey:item.productKey,batch:item.batch};
 return {seed,details,quantities,requestId,generation:plan.generation};
}
