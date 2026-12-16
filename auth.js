import { auth, db, collection, doc, getDocFromServer, getDocs, runTransaction, deleteDoc, serverTimestamp } from './firebase.js';
import { GoogleAuthProvider, signInWithPopup, signOut } from 'https://www.gstatic.com/firebasejs/10.11.0/firebase-auth.js';

export const USER_CONFIG_COLLECTION = 'returns_access';
export const ROLE_LABELS = Object.freeze({
    representative:'مندوب', supervisor:'مشرف', returns_manager:'رئيس قسم الطلبيات',
    market_manager:'مدير السوق', finance:'المالية', reports:'التقارير', admin:'مدير النظام'
});
const PAGES = Object.freeze({
    representative:'rep.html', supervisor:'supervisor.html', returns_manager:'returns_manager.html',
    market_manager:'market_manager.html', finance:'finance.html', reports:'reports.html', admin:'Admin.html'
});
const canonicalEmail = value => String(value ?? '').trim().toLowerCase();
const normalizedKey = value => String(value ?? '').trim().toLocaleLowerCase('ar').replace(/\s+/g, ' ');
const validEmail = email => email.length <= 254 && /^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(email);
const hasRole = role => Object.hasOwn(PAGES,role);
const userRef = email => doc(db,USER_CONFIG_COLLECTION,email);
export const pageForRole = role => hasRole(role) ? PAGES[role] : 'login.html';

export async function requireReturnsAuth(allowedRoles = []) {
    await auth.authStateReady();
    const user = auth.currentUser;
    if (!user) return null;
    const token = await user.getIdTokenResult();
    const email = canonicalEmail(token.claims.email);
    if (token.signInProvider !== 'google.com' || token.claims.email_verified !== true || !validEmail(email)) return null;
    const snapshot = await getDocFromServer(userRef(email));
    const profile = snapshot.data();
    if (!profile || profile.active !== true || !hasRole(profile.role)
        || (allowedRoles.length && !allowedRoles.includes(profile.role))) return null;
    const name = profile.displayName;
    return {uid:user.uid, email, role:profile.role, displayName:name,
        repKey:profile.role === 'representative' ? normalizedKey(name) : '',
        supervisorKey:profile.role === 'supervisor' ? normalizedKey(name) : ''};
}

export async function loginWithGoogle() {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({prompt:'select_account'});
    await signInWithPopup(auth,provider);
    const access = await requireReturnsAuth();
    if (access) return access;
    await signOut(auth);
    throw new Error('هذا الحساب مش مضاف أو صلاحية الدخول موقوفة. تواصل مع مدير النظام.');
}
export const logoutReturns = () => signOut(auth);
async function adminAccess() {
    const current = await requireReturnsAuth(['admin']);
    if (!current) throw new Error('هالعملية متاحة فقط لمدير النظام.');
    return current;
}
export async function listUserConfigs() {
    await adminAccess();
    const snapshot = await getDocs(collection(db,USER_CONFIG_COLLECTION));
    return snapshot.docs.map(row => ({...row.data(),id:row.id,email:row.id}))
        .sort((a,b) => a.displayName.localeCompare(b.displayName,'ar'));
}
export async function saveUserConfig({id='', email, displayName, role, active}) {
    const admin = await adminAccess();
    const key = canonicalEmail(email), name = String(displayName ?? '').trim();
    if (!validEmail(key)) throw new Error('ادخل بريد حساب Google الصحيح.');
    if (!name || name.length>120 || !hasRole(role) || typeof active !== 'boolean') throw new Error('تحقق من الاسم والدور والحالة.');
    const previous = canonicalEmail(id);
    if (id && !validEmail(previous)) throw new Error('عنوان الحساب السابق غير صالح.');
    if (key === admin.email || previous === admin.email) throw new Error('ما فيك تعدل حسابك من هون.');
    const moveScope = await runTransaction(db,async tx => {
        const target = userRef(key);
        const originalRef = previous ? userRef(previous) : target;
        const original = await tx.get(originalRef);
        const moving = Boolean(previous && previous !== key);
        const destination = moving ? await tx.get(target) : original;
        if (previous && !original.exists()) throw new Error('الحساب ما عاد موجود.');
        if (original.data()?.owner === true) throw new Error('حساب المالك محمي.');
        if ((moving || !previous) && destination.exists()) throw new Error('هالبريد مسجل لحساب تاني. ما تم تغيير أي حساب.');
        const value = {displayName:name,role:previous ? original.data().role : role,active,owner:false,updatedAt:serverTimestamp()};
        let scope = null;
        if(moving && (value.role==='representative' || value.role==='supervisor')){
            const scopeRef=(address)=>doc(db,'returns_team_scopes',address);
            const [oldScope,newScope]=await Promise.all([tx.get(scopeRef(previous)),tx.get(scopeRef(key))]);
            const s=oldScope.data(), d=newScope.data();
            if(s?.enabled===true&&s.role===value.role&&s.scopeKey===normalizedKey(original.data().displayName)){
                if(s.scopeKey!==normalizedKey(name))throw new Error('لتغيير الاسم والنطاق، عدل البريد لوحده اولا حتى يظل الربط واضح.');
                if(d&&(d.role!==s.role||d.scopeKey!==s.scopeKey))throw new Error('البريد الجديد عنده نطاق مختلف. ما غيرنا الحساب.');
                scope={role:s.role,scopeKey:s.scopeKey,enabled:active};
            }
        }
        tx.set(target,value);
        if (moving) tx.delete(originalRef);
        return scope;
    });
    if(!moveScope)return {scopeTransferred:false};
    try{
        await runTransaction(db,async tx=>{
            const sr=doc(db,'returns_team_scopes',key);
            const [profile,scope]=await Promise.all([tx.get(userRef(key)),tx.get(sr)]);
            const p=profile.data(), old=scope.data();
            if(!p||p.role!==moveScope.role||normalizedKey(p.displayName)!==moveScope.scopeKey||p.active!==moveScope.enabled)
                throw new Error('تغير الحساب اثناء نقل النطاق.');
            if(old&&(old.role!==moveScope.role||old.scopeKey!==moveScope.scopeKey))
                throw new Error('صار في نطاق آخر للبريد الجديد.');
            if(!old||old.enabled!==moveScope.enabled)tx.set(sr,{...moveScope,updatedAt:serverTimestamp()});
        });
        return {scopeTransferred:true};
    }catch(error){
        return {scopeTransferred:false,scopePending:true};
    }
}
export async function deleteUserConfig(id) {
    const admin = await adminAccess();
    if (id === admin.email || !validEmail(id)) throw new Error('ما فيك تحذف حسابك.');
    await deleteDoc(userRef(id));
}
