import { getAuth } from "https://www.gstatic.com/firebasejs/10.11.0/firebase-auth.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.11.0/firebase-app.js";
import {
    initializeFirestore,
    collection,
    getDocs,
    query,
    where,
    addDoc,
    deleteDoc,
    setDoc,
    doc,
    updateDoc,
    getDoc,
    getDocFromServer,
    onSnapshot,
    orderBy,
    limit,
    startAfter,
    documentId,
    runTransaction,
    serverTimestamp,
    Timestamp
} from "https://www.gstatic.com/firebasejs/10.11.0/firebase-firestore.js";

// Firebase project dedicated ONLY to the Returns system.
// Google Authentication and the Firestore allowlist are required.
// Historical customer sales used to validate returns are uploaded independently from Admin.html.
const firebaseConfig = {
    apiKey: "AIzaSyAWVQYXYvAFLSqwBxfqxe4DTnjsOyVqQwk",
    authDomain: "dad-returns.firebaseapp.com",
    projectId: "dad-returns",
    storageBucket: "dad-returns.firebasestorage.app",
    messagingSenderId: "573922926622",
    appId: "1:573922926622:web:b8f562e9773219a05e8e0f"
};

const app = initializeApp(firebaseConfig, `returns-app`);
const auth = getAuth(app);
const db = initializeFirestore(app, {});

export {
    app,
    auth,
    db,
    collection,
    getDocs,
    query,
    where,
    addDoc,
    deleteDoc,
    setDoc,
    doc,
    updateDoc,
    getDoc,
    getDocFromServer,
    onSnapshot,
    orderBy,
    limit,
    startAfter,
    documentId,
    runTransaction,
    serverTimestamp,
    Timestamp
};
