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
    let profile = snapshot.data();
    if (!profile || profile.active !== true || !hasRole(profile.role)
        || (allowedRoles.length && !allowedRoles.includes(profile.role))) return null;
    const scoped = ['representative','supervisor'].includes(profile.role);
    if (scoped && !profile.scopeKey) return null;
    const expectedRole=profile.role;
    if (expectedRole !== 'admin' && !profile.boundUid) {
        profile = await runTransaction(db, async tx => {
            const ref=userRef(email), fresh=await tx.get(ref), data=fresh.data();
            if(!data || data.active !== true || data.role !== expectedRole || (scoped && !data.scopeKey))return null;
            if(data.boundUid)return data.boundUid === user.uid ? data : null;
            tx.update(ref,{boundUid:user.uid});
            return {...data,boundUid:user.uid};
        });
    }
    if(!profile || (expectedRole !== 'admin' && profile.boundUid !== user.uid)) return null;
    return {uid:user.uid,email,role:profile.role,displayName:profile.displayName,
        repKey:profile.role === 'representative' ? profile.scopeKey : '',
        supervisorKey:profile.role === 'supervisor' ? profile.scopeKey : ''};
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
export async function saveUserConfig({id='', email, displayName, role, active, scopeKey=''}) {
    const admin = await adminAccess();
    const key = canonicalEmail(email), name = String(displayName ?? '').trim();
    if (!validEmail(key)) throw new Error('ادخل بريد حساب Google الصحيح.');
    if (!name || name.length>120 || !hasRole(role) || typeof active !== 'boolean') throw new Error('تحقق من الاسم والدور والحالة.');
    const scoped=['representative','supervisor'].includes(role), scope=normalizedKey(scopeKey);
    if(scoped && (!scope || scope.length>200))throw new Error('اختار الاسم من دليل المبيعات.');
    if (id && id !== key) throw new Error('لتغيير البريد، ضيف الحساب الجديد ووقف القديم.');
    if (key === admin.email) throw new Error('ما فيك تعدل حسابك من هون.');
    await runTransaction(db,async tx => {
        const target = userRef(key), old = await tx.get(target);
        if (id && !old.exists()) throw new Error('الحساب ما عاد موجود.');
        if (!id && old.exists()) throw new Error('الحساب موجود. استخدم تعديل بدال إضافة.');
        if (old.data()?.owner === true) throw new Error('حساب المالك محمي.');
        const uid=old.data()?.boundUid;
        tx.set(target,{displayName:name,role,active,owner:false,updatedAt:serverTimestamp(),...(scoped?{scopeKey:scope}:{}),...(uid?{boundUid:uid}:{})});
    });
}
export async function deleteUserConfig(id) {
    const admin = await adminAccess();
    if (id === admin.email || !validEmail(id)) throw new Error('ما فيك تحذف حسابك.');
    await deleteDoc(userRef(id));
}
