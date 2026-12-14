import { db, collection, getDocs, doc, setDoc, deleteDoc, serverTimestamp } from './firebase.js';

const ACCESS_SESSION = `returns_access_context_v4_firestore_users`;
export const USER_CONFIG_COLLECTION = `returns_users_config`;

export const STAFF_ROLES = {
    returns_manager: { label: `رئيس قسم الطلبيات`, page: `returns_manager.html` },
    market_manager: { label: `مدير السوق`, page: `market_manager.html` },
    finance: { label: `المالية`, page: `finance.html` },
    admin: { label: `إدارة بيانات المرتجعات`, page: `Admin.html` },
    reports: { label: `تقارير المرتجعات`, page: `reports.html` }
};

export const ROLE_LABELS = {
    representative: `مندوب`,
    supervisor: `مشرف`,
    ...Object.fromEntries(Object.entries(STAFF_ROLES).map(([key, value]) => [key, value.label]))
};

// Import users through a trusted admin process after server-side auth is in place.
const BOOTSTRAP_USERS = [];

const normalize = value => String(value ?? ``).trim().toLocaleLowerCase(`ar`).replace(/\s+/g, ` `);
const PASSWORD_ITERATIONS = 150000;
const PASSWORD_ALGORITHM = `PBKDF2-SHA256`;
let directoryCache = null;

function saveSession(profile) {
    const safe = {
        uid: profile.uid,
        role: profile.role,
        displayName: profile.displayName || ``,
        repKey: profile.repKey || ``,
        supervisorKey: profile.supervisorKey || ``,
        createdAt: Date.now()
    };
    sessionStorage.setItem(ACCESS_SESSION, JSON.stringify(safe));
    return safe;
}

async function hashPin(pin, salt, iterations = PASSWORD_ITERATIONS) {
    const encoder = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(`raw`, encoder.encode(String(pin ?? ``).trim()), { name: `PBKDF2` }, false, [`deriveBits`]);
    const saltBytes = Uint8Array.from(String(salt).match(/.{1,2}/g) || [], byte => parseInt(byte, 16));
    const bits = await crypto.subtle.deriveBits({ name: `PBKDF2`, salt: saltBytes, iterations: Number(iterations) || PASSWORD_ITERATIONS, hash: `SHA-256` }, keyMaterial, 256);
    return [...new Uint8Array(bits)].map(byte => byte.toString(16).padStart(2, `0`)).join(``);
}

function randomSalt() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return [...bytes].map(byte => byte.toString(16).padStart(2, `0`)).join(``);
}

function publicUser(user) {
    return {
        id: user.id,
        role: user.role,
        displayName: user.displayName,
        active: user.active !== false,
        createdAt: user.createdAt || null,
        updatedAt: user.updatedAt || null
    };
}

async function readFirebaseDirectory() {
    const snapshot = await getDocs(collection(db, USER_CONFIG_COLLECTION));
    return snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
}

async function getDirectory({ includeInactive = false, force = false } = {}) {
    if (!force && directoryCache) {
        return includeInactive ? directoryCache : directoryCache.filter(user => user.active !== false);
    }
    const firebaseUsers = await readFirebaseDirectory();
    directoryCache = firebaseUsers.length ? firebaseUsers : BOOTSTRAP_USERS.map(user => ({ ...user, bootstrap: true }));
    return includeInactive ? directoryCache : directoryCache.filter(user => user.active !== false);
}

export function readAccessSession() {
    try { return JSON.parse(sessionStorage.getItem(ACCESS_SESSION) || `null`); }
    catch (_) { return null; }
}

export function clearAccessSession() {
    sessionStorage.removeItem(ACCESS_SESSION);
}

export async function getLoginDirectory() {
    const users = await getDirectory();
    return users.map(publicUser).sort((a, b) => a.displayName.localeCompare(b.displayName, `ar`));
}

export async function listUserConfigs() {
    const users = await getDirectory({ includeInactive: true, force: true });
    return users.map(publicUser).sort((a, b) => {
        const roleCompare = (ROLE_LABELS[a.role] || a.role).localeCompare(ROLE_LABELS[b.role] || b.role, `ar`);
        return roleCompare || a.displayName.localeCompare(b.displayName, `ar`);
    });
}

export async function ensureUserDirectorySeeded() {
    const current = await readFirebaseDirectory();
    if (current.length) {
        directoryCache = current;
        return false;
    }
    await Promise.all(BOOTSTRAP_USERS.map(user => setDoc(doc(db, USER_CONFIG_COLLECTION, user.id), {
        role: user.role,
        displayName: user.displayName,
        active: true,
        passwordSalt: user.passwordSalt,
        passwordHash: user.passwordHash,
        passwordAlgorithm: PASSWORD_ALGORITHM,
        passwordIterations: PASSWORD_ITERATIONS,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
    })));
    directoryCache = null;
    await getDirectory({ includeInactive: true, force: true });
    return true;
}

export async function loginWithPin(role, identity, pin) {
    const cleanIdentity = String(identity ?? ``).trim();
    const users = await getDirectory({ includeInactive: true, force: true });
    let candidate;
    if (role === `representative` || role === `supervisor`) {
        candidate = users.find(user => user.role === role && normalize(user.displayName) === normalize(cleanIdentity));
    } else {
        candidate = users.find(user => user.role === role);
    }
    if (!candidate || candidate.active === false) throw new Error(`اسم المستخدم أو كلمة السر غير صحيحة.`);
    const attemptedHash = await hashPin(pin, candidate.passwordSalt || ``, candidate.passwordIterations || PASSWORD_ITERATIONS);
    if (!candidate.passwordHash || attemptedHash !== candidate.passwordHash) throw new Error(`اسم المستخدم أو كلمة السر غير صحيحة.`);

    return saveSession({
        uid: candidate.id,
        role: candidate.role,
        displayName: candidate.displayName,
        repKey: candidate.role === `representative` ? normalize(candidate.displayName) : ``,
        supervisorKey: candidate.role === `supervisor` ? normalize(candidate.displayName) : ``
    });
}

export async function saveUserConfig({ id = ``, displayName, role, pin = ``, active = true }) {
    const cleanName = String(displayName ?? ``).trim();
    const cleanRole = String(role ?? ``).trim();
    if (!cleanName) throw new Error(`اسم المستخدم مطلوب.`);
    if (!ROLE_LABELS[cleanRole]) throw new Error(`الدور غير صحيح.`);
    if (pin && String(pin).trim().length < 4) throw new Error(`كلمة السر يجب أن تكون 4 خانات على الأقل.`);

    await ensureUserDirectorySeeded();
    const allUsers = await getDirectory({ includeInactive: true, force: true });
    const editing = id ? allUsers.find(user => user.id === id) : null;
    if (id && !editing) throw new Error(`المستخدم غير موجود.`);
    if (editing && editing.role !== cleanRole) throw new Error(`لا يمكن تغيير نوع المستخدم بعد إنشائه. احذف المستخدم وأضفه من جديد.`);

    const duplicate = allUsers.find(user => user.id !== id && user.role === cleanRole && normalize(user.displayName) === normalize(cleanName));
    if (duplicate) throw new Error(`يوجد مستخدم بنفس الاسم والدور.`);
    if (STAFF_ROLES[cleanRole]) {
        const duplicateRole = allUsers.find(user => user.id !== id && user.role === cleanRole);
        if (duplicateRole) throw new Error(`يوجد حساب واحد فقط لهذا الدور الإداري.`);
    }

    if (editing?.role === `admin` && editing.active !== false && !active) {
        const otherAdmins = allUsers.filter(user => user.id !== id && user.role === `admin` && user.active !== false);
        if (!otherAdmins.length) throw new Error(`لا يمكن تعطيل آخر حساب Admin فعال.`);
    }

    let passwordSalt = editing?.passwordSalt || ``;
    let passwordHash = editing?.passwordHash || ``;
    if (!editing && !pin) throw new Error(`كلمة السر مطلوبة عند إضافة مستخدم جديد.`);
    if (pin) {
        passwordSalt = randomSalt();
        passwordHash = await hashPin(pin, passwordSalt);
    }

    const userId = editing?.id || `${cleanRole}_${crypto.randomUUID().replace(/-/g, ``)}`;
    await setDoc(doc(db, USER_CONFIG_COLLECTION, userId), {
        role: cleanRole,
        displayName: cleanName,
        active: Boolean(active),
        passwordSalt,
        passwordHash,
        passwordAlgorithm: PASSWORD_ALGORITHM,
        passwordIterations: PASSWORD_ITERATIONS,
        createdAt: editing?.createdAt || serverTimestamp(),
        updatedAt: serverTimestamp()
    }, { merge: true });
    directoryCache = null;
    return userId;
}

export async function deleteUserConfig(id) {
    await ensureUserDirectorySeeded();
    const allUsers = await getDirectory({ includeInactive: true, force: true });
    const user = allUsers.find(item => item.id === id);
    if (!user) return;
    if (user.role === `admin` && user.active !== false) {
        const otherAdmins = allUsers.filter(item => item.id !== id && item.role === `admin` && item.active !== false);
        if (!otherAdmins.length) throw new Error(`لا يمكن حذف آخر حساب Admin فعال.`);
    }
    await deleteDoc(doc(db, USER_CONFIG_COLLECTION, id));
    directoryCache = null;
}

export async function logoutReturns() {
    clearAccessSession();
}

export async function requireReturnsAuth(allowedRoles = []) {
    const profile = readAccessSession();
    if (!profile?.role) return null;
    if (allowedRoles.length && !allowedRoles.includes(profile.role)) return null;

    // If the Firebase directory already exists, enforce active status for every fresh page load.
    try {
        const firebaseUsers = await readFirebaseDirectory();
        if (firebaseUsers.length) {
            const current = firebaseUsers.find(user => user.id === profile.uid);
            if (!current || current.active === false || current.role !== profile.role) {
                clearAccessSession();
                return null;
            }
            profile.displayName = current.displayName || profile.displayName;
            if (profile.role === `representative`) profile.repKey = normalize(profile.displayName);
            if (profile.role === `supervisor`) profile.supervisorKey = normalize(profile.displayName);
            sessionStorage.setItem(ACCESS_SESSION, JSON.stringify(profile));
        }
    } catch (error) {
        console.warn(`تعذر التحقق من حالة المستخدم من Firebase.`, error);
    }
    return profile;
}

export function pageForRole(role) {
    if (role === `representative`) return `rep.html`;
    if (role === `supervisor`) return `supervisor.html`;
    return STAFF_ROLES[role]?.page || `login.html`;
}
