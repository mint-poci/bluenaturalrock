import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  setPersistence,
  inMemoryPersistence,
  createUserWithEmailAndPassword,
  signOut,
  updatePassword,
  EmailAuthProvider,
  reauthenticateWithCredential
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getDatabase } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";

export const SUPER_ADMIN = "edenpemalang@gmail.com";

export const firebaseConfig = {
  apiKey: "AIzaSyCzX0UOkVwvRkUuGBWVcec92AWj2tjQeoE",
  authDomain: "territory-assistant-40a9b.firebaseapp.com",
  databaseURL: "https://territory-assistant-40a9b-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "territory-assistant-40a9b",
  storageBucket: "territory-assistant-40a9b.firebasestorage.app",
  messagingSenderId: "729411479743",
  appId: "1:729411479743:web:bc19a775993ff6bf897e0a"
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getDatabase(app, firebaseConfig.databaseURL);

// Membuat akun Email+Password di Firebase Auth tanpa mengeluarkan sesi admin saat ini
export async function createMemberAuthAccount(email, password) {
  const secApp = getApps().some((a) => a.name === "MemberCreator")
    ? getApp("MemberCreator")
    : initializeApp(firebaseConfig, "MemberCreator");
  const secAuth = getAuth(secApp);
  await setPersistence(secAuth, inMemoryPersistence);
  try {
    await createUserWithEmailAndPassword(secAuth, email, password);
    return { created: true, alreadyExists: false };
  } catch (err) {
    if (err?.code === "auth/email-already-in-use") {
      return { created: false, alreadyExists: true };
    }
    throw err;
  } finally {
    await signOut(secAuth).catch(() => {});
  }
}

export async function updateCurrentUserPassword(newPassword, currentPassword = "") {
  const user = auth.currentUser;
  if (!user) throw new Error("Sesi login tidak ditemukan.");
  if (currentPassword) {
    const cred = EmailAuthProvider.credential(user.email, currentPassword);
    await reauthenticateWithCredential(user, cred);
  }
  await updatePassword(user, newPassword);
}
