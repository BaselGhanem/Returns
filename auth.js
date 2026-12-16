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
    await runTransaction(db,async tx => {
        const target = userRef(key);
        const originalRef = previous ? userRef(previous) : target;
        const original = await tx.get(originalRef);
        const moving = Boolean(previous && previous !== key);
        const destination = moving ? await tx.get(target) : original;
        if (previous && !original.exists()) throw new Error('الحساب ما عاد موجود.');
        if (original.data()?.owner === true) throw new Error('حساب المالك محمي.');
        if ((moving || !previous) && destination.exists()) throw new Error('هالبريد مسجل لحساب تاني. ما تم تغيير أي حساب.');
        const value = {displayName:name,role:previous ? original.data().role : role,active,owner:false,updatedAt:serverTimestamp()};
        tx.set(target,value);
        // The email is the access document ID; transfer access atomically without touching any history.
        if (moving) tx.delete(originalRef);
    });
}
export async function deleteUserConfig(id) {
    const admin = await adminAccess();
    if (id === admin.email || !validEmail(id)) throw new Error('ما فيك تحذف حسابك.');
    await deleteDoc(userRef(id));
}
