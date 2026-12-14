const HASH = /^[a-f0-9]{64}$/;
const exact = (o, keys) => o && typeof o === 'object' && Object.keys(o).sort().join('|') === [...keys].sort().join('|');
export function readPointer(data) {
  const ids = data?.pharmacyIds;
  if (!exact(data,['generation','pharmacyIds','updatedAt']) || !HASH.test(data.generation) ||
      !Array.isArray(ids) || !ids.length || ids.length>25 ||
      ids.some(id => typeof id !== 'string' || !HASH.test(id)) || new Set(ids).size !== ids.length) {
    throw new Error('invalid-index-pointer');
  }
  return Object.freeze({generation:data.generation, pharmacyIds:Object.freeze([...ids])});
}
export function readPharmacy(data) {
  if (!exact(data,['pharmacyCode','pharmacyName','rowsJson']) ||
      ![data.pharmacyCode,data.pharmacyName,data.rowsJson].every(x=>typeof x==='string' && x.trim()) ||
      [...data.rowsJson].reduce((size,c)=>{const v=c.codePointAt(0);return size+(v<0x80?1:v<0x800?2:v<0x10000?3:4)},0) > 180000) throw new Error('invalid-pharmacy');
  const rows=JSON.parse(data.rowsJson);
  if (!Array.isArray(rows)) throw new Error('invalid-pharmacy-rows');
  const seen=new Set();
  for (const row of rows) {
    if (!exact(row,['productName','productKey','batch','totalPurchased']) ||
        ![row.productName,row.productKey,row.batch].every(x=>typeof x==='string' && x.trim()) ||
        !Number.isFinite(row.totalPurchased) || row.totalPurchased<0) throw new Error('invalid-pharmacy-record');
    const key=JSON.stringify([row.productKey,row.batch]);
    if(seen.has(key)) throw new Error('duplicate-index-record');
    seen.add(key);
  }
  return Object.freeze({code:data.pharmacyCode,name:data.pharmacyName,rows:Object.freeze(rows.map(Object.freeze))});
}
export function filterRows(rows, term) {
  const q=String(term).trim().toLocaleLowerCase('ar').replace(/\s+/g,' ');
  return !q ? rows : rows.filter(r=>[r.productName,r.batch].some(x=>x.toLocaleLowerCase('ar').replace(/\s+/g,' ').includes(q)));
}
export function createScopedReader(getControl,getPharmacy){
  return async function load(id=null){
    const pointer=readPointer(await getControl());
    if(id===null) return pointer;
    if(!pointer.pharmacyIds.includes(id)) throw new Error('outside-pilot-scope');
    return readPharmacy(await getPharmacy(pointer.generation,id));
  };
}
