import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import * as firebase from 'firebase/firestore';

const projectId = 'demo-returns';
const env = await initializeTestEnvironment({projectId,firestore:{rules:await fs.readFile('firestore.returns-approvals-resume.candidate.rules','utf8')}});
const owner = 'owner@example.test';
const old = 'old@example.test';
const next = 'new@example.test';
const protectedEmail = 'protected@example.test';
const verified = {email_verified:true,firebase:{sign_in_provider:'google.com'}};
const firestore = email => env.authenticatedContext(email,{...verified,email}).firestore();
const ref = (db,email) => firebase.doc(db,'returns_access',email);
const record = (displayName,role,owner=false) => ({displayName,role,owner,active:true});
// Test the production function with emulator SDK and a synthetic Google-authenticated context.
const source = (await fs.readFile('auth.js','utf8')).replace(/^import .*;$/gm,'');
const loadAuth = async(email)=> {
    const sdk = {
        ...firebase, db:firestore(email),
        auth:{authStateReady:async()=>{},currentUser:{uid:email,getIdTokenResult:async()=>({signInProvider:'google.com',claims:{email,email_verified:true}})}}
    };
    return new Function('sdk', `const {auth,db,collection,doc,getDocFromServer,getDocs,runTransaction,deleteDoc,serverTimestamp}=sdk; ${source.replace(/^export /gm,'')}\n return {saveUserConfig,requireReturnsAuth};`)(sdk);
};

try {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async context=>{
        const db=context.firestore();
        await Promise.all([
            [owner,record('Owner','admin',true)],
            [old,record('Original Name','supervisor')],
            [protectedEmail,record('Another Owner','admin',true)]
        ].map(([email,data])=>firebase.setDoc(ref(db,email),data)));
    });
    const {saveUserConfig} = await loadAuth(owner);
    const update = {id:old,email:next,displayName:'Original Name',role:'supervisor',active:true};
    await assert.rejects(()=>saveUserConfig({...update,email:protectedEmail}),/مسجل/);
    await assert.rejects(()=>saveUserConfig({...update,id:protectedEmail}),/المالك/);
    await assert.rejects(()=>saveUserConfig({...update,id:owner}),/تعدل حسابك/);
    const rep = await loadAuth(old);
    await assert.rejects(()=>rep.saveUserConfig(update),/مدير النظام/);
    assert.equal((await rep.requireReturnsAuth())?.role,'supervisor');
    await saveUserConfig({...update,email:' NEW@example.test ',role:'finance'});
    assert.equal(await rep.requireReturnsAuth(),null);
    const replacement=await loadAuth(next);
    const access=await replacement.requireReturnsAuth();
    assert.equal(access.role,'supervisor');
    assert.equal(access.displayName,'Original Name');
    assert.equal((await firebase.getDocFromServer(ref(firestore(owner),old))).exists(),false);
    await assert.rejects(()=>saveUserConfig(update),/ما عاد موجود/);
    await saveUserConfig({...update,id:next,active:false});
    assert.equal(await replacement.requireReturnsAuth(),null);
    console.log('PASS: atomic email transfer, previous access revoked, role preserved, duplicate and protected addresses rejected, disabled status retained');
} finally { await env.cleanup(); }
