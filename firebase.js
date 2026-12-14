import { getAuth, connectAuthEmulator } from "https://www.gstatic.com/firebasejs/10.11.0/firebase-auth.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.11.0/firebase-app.js";
import {
    initializeFirestore,
    connectFirestoreEmulator,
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

// This branch must never access production.
if(!['localhost','127.0.0.1'].includes(location.hostname))throw new Error('Staff staging only runs on localhost.');
const app=initializeApp({apiKey:'demo-key',authDomain:'demo-returns.firebaseapp.com',projectId:'demo-returns'},'returns-staging');
const auth=getAuth(app);
connectAuthEmulator(auth,'http://127.0.0.1:9099',{disableWarnings:true});
const db=initializeFirestore(app,{});
connectFirestoreEmulator(db,'127.0.0.1',8787);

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
