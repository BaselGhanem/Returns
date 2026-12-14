// Isolated emulator prototype. Never load in the browser or connect to production.
// actor comes from a verified token adapter (test fixtures here), not request JSON.
import {doc, runTransaction, serverTimestamp} from 'firebase/firestore';

const requests='stage_workflow_requests', sales='stage_workflow_sales', ledger='stage_workflow_ledger';
const idPattern=/^[a-zA-Z0-9_-]{1,140}$/;
const validId=(v)=>typeof v==='string'&&idPattern.test(v);
const validQty=(v)=>Number.isSafeInteger(v)&&v>=0;
function fail(code){throw Object.assign(new Error(code),{code});}
function gate(db,actor){
    if (db.app.options.projectId!=='demo-returns' || !process.env.FIRESTORE_EMULATOR_HOST) fail('emulator-only');
    if (!actor || actor.provider!=='google.com' || actor.emailVerified!==true ||
      typeof actor.uid!=='string' || !actor.uid || actor.uid.length>128 ||
      typeof actor.email!=='string' || actor.email.length>254 || !/^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(actor.email)) fail('unauthenticated');
    return doc(db,'returns_access',actor.email.toLowerCase());
}
function account(snap,actor){
    const profile=snap.data();
    if(!profile || !profile.active || profile.boundUid!==actor.uid)fail('unauthorized');
    return profile;
}
function audit(db,tx,requestId,revision,actor,role,from,to,reason=''){
    tx.set(doc(db,requests,requestId,'events',String(revision)),{revision,uid:actor.uid,role,from,to,reason,at:serverTimestamp()});
}
function bounds(snap, sale) {
    const d=snap.exists()?snap.data():{paid:0,bonus:0};
    if(!sale || !validQty(sale.paid) || !validQty(sale.bonus) ||
       !validQty(d.paid) || !validQty(d.bonus) || d.paid>sale.paid || d.bonus>sale.bonus) fail('invalid-ledger');
    return d;
}

export async function submitReturn(db,actor,{requestId,saleId,paid,bonus}){
    const user=gate(db,actor);
    if(!validId(requestId)||!validId(saleId)||!validQty(paid)||!validQty(bonus)||(paid===0&&bonus===0))fail('invalid-request');
    return runTransaction(db,async tx=>{
        const who=account(await tx.get(user),actor);
        if(who.role!=='representative'||!who.scopeKey)fail('unauthorized');
        const request=doc(db,requests,requestId),saleRef=doc(db,sales,saleId),reservation=doc(db,ledger,saleId);
        const sale=(await tx.get(saleRef)).data();
        if(!sale || sale.importStatus!=='completed' || sale.repKey!==who.scopeKey || !sale.supervisorKey || !sale.batch)fail('sale-not-eligible');
        const prev=(await tx.get(request)).data();
        if(prev){
            if(prev.repUid!==actor.uid || prev.saleId!==saleId || prev.paid!==paid || prev.bonus!==bonus)fail('request-id-conflict');
            return {status:prev.status,replayed:true};
        }
        const used=bounds(await tx.get(reservation),sale);
        if(paid>sale.paid-used.paid || bonus>sale.bonus-used.bonus)fail('over-limit');
        const status='pending_returns_manager';
        tx.set(reservation,{paid:used.paid+paid,bonus:used.bonus+bonus});
        tx.set(request,{saleId,batch:sale.batch,expiryDate:sale.expiryDate||'',repKey:sale.repKey,supervisorKey:sale.supervisorKey,
            repUid:actor.uid,paid,bonus,revision:0,status,updatedAt:serverTimestamp()});
        audit(db,tx,requestId,0,actor,who.role,null,status);
        return {status,replayed:false};
    });
}

// Stage actions; real rollout also needs UI integration and a reviewed auth adapter.
const transitions=Object.freeze({
    pending_returns_manager:{role:'returns_manager',approve:'pending_supervisor',return:'returned_to_rep',reject:'rejected'},
    returned_to_returns_manager:{role:'returns_manager',approve:'pending_supervisor',return:'returned_to_rep',reject:'rejected'},
    pending_supervisor:{role:'supervisor',approve:'pending_market_manager',return:'returned_to_returns_manager'},
    pending_market_manager:{role:'market_manager',approve:'pending_finance',return:'returned_to_returns_manager'},
    pending_finance:{role:'finance',approve:'approved_for_export',return:'returned_to_returns_manager'},
    returned_to_rep:{role:'representative',resubmit:'pending_returns_manager'}
});

export async function transitionReturn(db,actor,{requestId,expectedRevision,action,reason=''}){
    const user=gate(db,actor);
    if(!validId(requestId)||!validQty(expectedRevision)||!['approve','return','reject','resubmit'].includes(action))fail('invalid-request');
    const note=typeof reason==='string'?reason.trim():'';
    if(note.length>500 || (['return','reject'].includes(action)&&!note))fail('reason-required');
    return runTransaction(db,async tx=>{
        const who=account(await tx.get(user),actor), ref=doc(db,requests,requestId);
        const row=(await tx.get(ref)).data();
        if(!row)fail('not-found');
        const route=transitions[row.status];
        if(!route || who.role!==route.role ||
            (who.role==='supervisor' && who.scopeKey!==row.supervisorKey) ||
            (who.role==='representative' && (actor.uid!==row.repUid || who.scopeKey!==row.repKey)))fail('unauthorized-transition');
        if(row.revision!==expectedRevision)fail('stale-request');
        const status=route[action];
        if(!status)fail('invalid-transition');
        if(action==='reject'){
            const sale=(await tx.get(doc(db,sales,row.saleId))).data();
            const reservation=doc(db,ledger,row.saleId);
            const used=bounds(await tx.get(reservation),sale);
            if(used.paid<row.paid || used.bonus<row.bonus)fail('invalid-ledger');
            tx.set(reservation,{paid:used.paid-row.paid,bonus:used.bonus-row.bonus});
        }
        const revision=row.revision+1;
        tx.update(ref,{status,revision,updatedAt:serverTimestamp()});
        audit(db,tx,requestId,revision,actor,who.role,row.status,status,note);
        return {status,revision};
    });
}
