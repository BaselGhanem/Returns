// Local-only prototype. Inputs are normalized records from completed imports or test fixtures.
// The trusted adapter must verify the Google token before supplying an actor.
import {createHash} from 'node:crypto';
import {doc, runTransaction, serverTimestamp} from 'firebase/firestore';

const MAX_LINES=40, purchases='stage_batch_purchases', reservations='stage_batch_reservations',
      claims='stage_batch_claims', assignments='stage_batch_assignments';
const clean=v=>typeof v==='string'?v.trim():'';
const itemKey=v=>clean(v).toLocaleLowerCase('ar').replace(/\s+/g,' ');
const positive=v=>Number.isSafeInteger(v)&&v>0;
const whole=v=>Number.isSafeInteger(v)&&v>=0;
const hashOf=(parts)=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const failed=(code, detail)=>{throw Object.assign(new Error(code),{code,detail});};
function keyParts(pharmacyCode,itemName,batch){
    const k=[clean(pharmacyCode),itemKey(itemName),clean(batch)];
    if(k.some(v=>!v||v.length>200))failed('invalid-input');
    return k;
}
const entryId=(pharmacyCode,itemName,batch)=>hashOf(keyParts(pharmacyCode,itemName,batch));
const plus=(a,b)=>{const sum=a+b;if(!whole(sum))failed('invalid-quantity');return sum;};

export function aggregateCompletedPurchases(rows){
    const batches=new Map(), seen=new Set();
    for(const row of rows){
        if(row.importStatus!=='completed')continue;
        if(!clean(row.saleId)||!whole(row.soldQty)||!whole(row.bonusQty))failed('invalid-sale-row');
        if(seen.has(row.saleId))continue;
        seen.add(row.saleId);
        if(!row.soldQty&&!row.bonusQty)continue;
        const [pharmacyCode,productKey,batch]=keyParts(row.pharmacyCode,row.itemName,row.batch);
        const id=entryId(pharmacyCode,productKey,batch);
        const value=batches.get(id)||{id,pharmacyCode,productKey,itemName:clean(row.itemName),batch,soldQty:0,bonusQty:0,expiryDates:new Set()};
        value.soldQty=plus(value.soldQty,row.soldQty);value.bonusQty=plus(value.bonusQty,row.bonusQty);
        if(row.expiryDate)value.expiryDates.add(row.expiryDate);
        batches.set(id,value);
    }
    return [...batches.values()].map(x=>({...x,expiryDates:[...x.expiryDates].sort()}));
}

function requestedLines(pharmacyCode,lines){
    if(!Array.isArray(lines)||!lines.length||lines.length>MAX_LINES)failed('invalid-input');
    const grouped=new Map();
    for(const row of lines){
        if(!row||!positive(row.quantity))failed('invalid-quantity');
        const [,productKey,batch]=keyParts(pharmacyCode,row.itemName,row.batch);
        const id=entryId(pharmacyCode,productKey,batch);
        if(grouped.has(id))failed('batch-already-in-request',{item:clean(row.itemName),batch});
        grouped.set(id,{id,productKey,batch,quantity:row.quantity});
    }
    return [...grouped.values()].sort((a,b)=>a.id.localeCompare(b.id));
}

export async function submitBatchClaim(db,actor,{requestId,pharmacyCode,lines}){
    if(db.app.options.projectId!=='demo-returns'||!process.env.FIRESTORE_EMULATOR_HOST)failed('emulator-only');
    if(!actor||actor.provider!=='google.com'||actor.emailVerified!==true||typeof actor.uid!=='string'||!actor.uid||
       typeof actor.email!=='string'||!(/^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/).test(actor.email))failed('unauthenticated');
    const pharmacy=clean(pharmacyCode);
    if(!/^[\p{L}\p{N} _.-]{1,100}$/u.test(pharmacy)||!/^[-_a-zA-Z0-9]{1,140}$/.test(requestId||''))failed('invalid-input');
    const requested=requestedLines(pharmacy,lines);
    const fingerprint=hashOf([pharmacy,...requested.map(x=>[x.id,x.quantity])]);
    return runTransaction(db,async tx=>{
        const profile=(await tx.get(doc(db,'returns_access',actor.email.toLowerCase()))).data();
        if(!profile||profile.active!==true||profile.boundUid!==actor.uid||profile.role!=='representative'||!profile.scopeKey)failed('unauthorized');
        const assigned=(await tx.get(doc(db,assignments,hashOf([pharmacy])))).data();
        if(!assigned||assigned.repKey!==profile.scopeKey||!assigned.supervisorKey)failed('out-of-scope');
        const ref=doc(db,claims,requestId), prior=(await tx.get(ref)).data();
        if(prior){
            if(prior.uid!==actor.uid||prior.fingerprint!==fingerprint)failed('request-id-conflict');
            return {status:prior.status,replayed:true,lines:prior.lines};
        }
        const prepared=[];
        for(const x of requested){
            const purchase=(await tx.get(doc(db,purchases,x.id))).data();
            if(!purchase||purchase.pharmacyCode!==pharmacy||purchase.productKey!==x.productKey||purchase.batch!==x.batch)
                failed('batch-not-purchased',{pharmacyCode:pharmacy,item:x.productKey,batch:x.batch});
            const ref=doc(db,reservations,x.id), current=(await tx.get(ref)).data()?.quantity??0;
            if(!whole(purchase.soldQty)||!whole(purchase.bonusQty)||!whole(current))failed('invalid-ledger');
            const allowed=plus(purchase.soldQty,purchase.bonusQty);
            if(current>allowed)failed('invalid-ledger');
            const remaining=allowed-current;
            if(x.quantity>remaining)failed('quantity-exceeds-remaining',{item:purchase.itemName,batch:x.batch,requested:x.quantity,remaining});
            prepared.push({ref,newCount:plus(current,x.quantity),line:{
                purchaseId:x.id,itemName:purchase.itemName,batch:purchase.batch,quantity:x.quantity,expiryDates:purchase.expiryDates||[]
            }});
        }
        const status='pending_returns_manager', approvedLines=prepared.map(x=>x.line);
        for(const x of prepared)tx.set(x.ref,{quantity:x.newCount});
        tx.set(ref,{uid:actor.uid,repKey:assigned.repKey,supervisorKey:assigned.supervisorKey,pharmacyCode:pharmacy,
            fingerprint,status,revision:0,lines:approvedLines,createdAt:serverTimestamp()});
        tx.set(doc(db,claims,requestId,'events','0'),{action:'submitted',uid:actor.uid,at:serverTimestamp()});
        return {status,lines:approvedLines,replayed:false};
    });
}

export function batchAssignmentId(pharmacyCode){return hashOf([clean(pharmacyCode)]);}

const reviewRoutes=Object.freeze({
    pending_returns_manager:{role:'returns_manager',approve:'pending_supervisor',return:'returned_to_rep'},
    returned_to_returns_manager:{role:'returns_manager',approve:'pending_supervisor',return:'returned_to_rep'},
    pending_supervisor:{role:'supervisor',approve:'pending_market_manager',return:'returned_to_returns_manager'},
    pending_market_manager:{role:'market_manager',approve:'pending_finance',return:'returned_to_returns_manager'},
    pending_finance:{role:'finance',approve:'approved_for_export',return:'returned_to_returns_manager'},
    returned_to_rep:{role:'representative',resubmit:'pending_returns_manager'}
});

export async function reviewBatchClaim(db,actor,{requestId,revision,action,reason=''}){
    if(db.app.options.projectId!=='demo-returns'||!process.env.FIRESTORE_EMULATOR_HOST)failed('emulator-only');
    if(!actor||actor.provider!=='google.com'||actor.emailVerified!==true||typeof actor.uid!=='string'||!actor.uid||
       typeof actor.email!=='string'||!(/^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/).test(actor.email))failed('unauthenticated');
    if(!/^[-_a-zA-Z0-9]{1,140}$/.test(requestId||'')||!whole(revision)||!['approve','return','resubmit'].includes(action))failed('invalid-input');
    const note=clean(reason);
    if(note.length>500||(action==='return'&&!note))failed('reason-required');
    return runTransaction(db,async tx=>{
        const who=(await tx.get(doc(db,'returns_access',actor.email.toLowerCase()))).data();
        if(!who||who.active!==true||who.boundUid!==actor.uid)failed('unauthorized');
        const ref=doc(db,claims,requestId), current=(await tx.get(ref)).data();
        if(!current)failed('not-found');
        const route=reviewRoutes[current.status];
        if(!route||!route[action]||route.role!==who.role||
            (who.role==='supervisor'&&who.scopeKey!==current.supervisorKey) ||
            (who.role==='representative'&&(current.repKey!==who.scopeKey||current.uid!==actor.uid)))failed('unauthorized-transition');
        if(current.revision!==revision)failed('stale-request');
        const status=route[action], next=plus(revision,1);
        tx.update(ref,{status,revision:next,updatedAt:serverTimestamp()});
        tx.set(doc(db,claims,requestId,'events',String(next)),{action,role:who.role,uid:actor.uid,reason:note,
           from:current.status,to:status,at:serverTimestamp()});
        return {status,revision:next};
    });
}
