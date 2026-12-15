#!/usr/bin/env node
/**
 * Seed the KonnectS chat TEST accounts into the LOCAL Firebase
 * emulators only: Test Driver, Test Cleaner, Test Seller, Test Buyer,
 * plus Test User Two so User-User chat can be checked manually too
 * (Driver/Cleaner already cover Worker-Worker). One account is both
 * user and worker; mode must never gate chat.
 *
 * Safety:
 * - Refuses to run unless CHAT_TEST_EMULATOR=1 is set.
 * - Talks only to 127.0.0.1 emulator ports (Auth 9099, Firestore 8085),
 *   project demo-konnects. It can never create production accounts.
 * - Password comes from CHAT_TEST_PASSWORD in your shell; never commit it
 *   and never reuse it anywhere real.
 *
 * Usage:
 *   npm run emulators:start        # terminal 1 (auth+firestore+storage)
 *   CHAT_TEST_EMULATOR=1 CHAT_TEST_PASSWORD='<choose one>' \
 *     npm run seed:chat-test       # terminal 2
 *   # then run the app against emulators:
 *   cd konnects && VITE_USE_FIREBASE_EMULATORS=true npm run dev
 */
import { initializeApp } from 'firebase/app';
import {
  connectAuthEmulator, createUserWithEmailAndPassword, getAuth,
  signInWithEmailAndPassword, signOut, updateProfile,
} from 'firebase/auth';
import {
  connectFirestoreEmulator, doc, getFirestore, serverTimestamp, setDoc,
} from 'firebase/firestore';

if (process.env.CHAT_TEST_EMULATOR !== '1') {
  console.error('Refusing: set CHAT_TEST_EMULATOR=1 (local emulators only, never production).');
  process.exit(1);
}
const password = process.env.CHAT_TEST_PASSWORD;
if (!password || password.length < 8) {
  console.error('Refusing: set CHAT_TEST_PASSWORD (8+ chars, emulator-only, never committed).');
  process.exit(1);
}

const ACCOUNTS = [
  { label: 'Test Driver', username: 'test-driver', email: 'test-driver@example.com',
    profile: { isWorker: true, isWorkerMode: true, workerType: 'cab_owner', onboardingRole: 'service_provider' } },
  { label: 'Test Cleaner', username: 'test-cleaner', email: 'test-cleaner@example.com',
    profile: { isWorker: true, isWorkerMode: true, workerType: 'cleaner', onboardingRole: 'service_provider' } },
  { label: 'Test Seller', username: 'test-seller', email: 'test-seller@example.com',
    profile: { isWorker: true, isWorkerMode: true, workerType: 'other', onboardingRole: 'service_provider' } },
  { label: 'Test Buyer', username: 'test-buyer', email: 'test-buyer@example.com',
    profile: { isWorker: false, isWorkerMode: false, onboardingRole: 'community_member' } },
  { label: 'Test User Two', username: 'test-user-two', email: 'test-user-two@example.com',
    profile: { isWorker: false, isWorkerMode: false, onboardingRole: 'community_member' } },
];

const app = initializeApp({
  apiKey: 'demo-key',
  authDomain: 'demo-konnects.firebaseapp.com',
  projectId: 'demo-konnects',
  storageBucket: 'demo-konnects.appspot.com',
});
const auth = getAuth(app);
connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
const db = getFirestore(app);
connectFirestoreEmulator(db, '127.0.0.1', 8085);

for (const account of ACCOUNTS) {
  let credential;
  try {
    credential = await createUserWithEmailAndPassword(auth, account.email, password);
  } catch (err) {
    if (err?.code !== 'auth/email-already-in-use') throw err;
    credential = await signInWithEmailAndPassword(auth, account.email, password);
  }
  const { uid } = credential.user;
  await updateProfile(credential.user, { displayName: account.label });
  // Mark the emulator account email-verified so the app's verification gate
  // does not block chat testing (Auth emulator REST, local only).
  try {
    const idToken = await credential.user.getIdToken();
    await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:update?key=demo-key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken, emailVerified: true, displayName: account.label }),
    });
  } catch { /* non-fatal: verify manually in the emulator UI if gated */ }
  await setDoc(doc(db, 'users', uid), {
    uid,
    email: account.email,
    username: account.username,
    fullName: account.label,
    mobileNumber: '',
    rewardsPoints: 0,
    createdAt: serverTimestamp(),
    hasCompletedOnboarding: true,
    neighborhood: { name: 'Test Area', radiusKm: 5 },
    requiresEmailVerification: false,
    ...account.profile,
  }, { merge: true });
  await setDoc(doc(db, 'public_profiles', uid), {
    uid,
    username: account.username,
    fullName: account.label,
    isWorker: Boolean(account.profile.isWorker),
    isWorkerMode: Boolean(account.profile.isWorkerMode),
    ...(account.profile.workerType ? { workerType: account.profile.workerType } : {}),
    rating: 0,
    reviewCount: 0,
    verificationStatus: '',
    isPremiumWorker: false,
    featured: false,
    updatedAt: serverTimestamp(),
  }, { merge: true });
  console.log(`${account.label}: ${account.email} uid=${uid}`);
  await signOut(auth);
}
console.log('Done. All test accounts exist only in the local emulator (demo-konnects).');
process.exit(0);
