const warning='هاد الباتش موجود بالطلب. عدل كمية السطر الموجود.';
export function batchSelectionKey(sale){
    const item=String(sale?.productName??'').trim().toLocaleLowerCase('ar').replace(/\s+/g,' ');
    const batch=String(sale?.batch??'').trim();
    return item&&batch?JSON.stringify([item,batch]):'';
}
export function batchConflictMessage(candidate,selected){
    const key=batchSelectionKey(candidate);
    return key&&selected.some(s=>batchSelectionKey(s)===key)?warning:'';
}
