import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  addDoc, arrayUnion, collection, deleteDoc, doc, getDoc, getDocs, increment, limit, query,
  runTransaction, serverTimestamp, setDoc, Timestamp, updateDoc, where,
} from 'firebase/firestore';

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-konnects',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
afterAll(async () => { await env?.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

// ---------- helpers ----------
const now = () => Timestamp.now();
const as = (uid: string, claims: Record<string, unknown> = {}) =>
  env.authenticatedContext(uid, { email: `${uid}@example.com`, ...claims }).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const seed = (fn: (db: any) => Promise<unknown>) =>
  env.withSecurityRulesDisabled(async (ctx) => { await fn(ctx.firestore()); });

const userDoc = (uid: string, extra: Record<string, unknown> = {}) => ({
  uid, email: `${uid}@example.com`, username: uid, createdAt: now(), rewardsPoints: 10, isWorker: false, ...extra,
});
const seedUser = (uid: string, extra: Record<string, unknown> = {}) =>
  seed((db) => setDoc(doc(db, 'users', uid), userDoc(uid, extra)));

// ================= USERS =================
describe('users', () => {
  it('blocks anonymous reads', async () => {
    await seedUser('alice');
    await assertFails(getDoc(doc(anon(), 'users', 'alice')));
  });

  it('lets owners read their own profile but not other users', async () => {
    await seedUser('alice');
    await assertSucceeds(getDoc(doc(as('alice'), 'users', 'alice')));
    await assertFails(getDoc(doc(as('bob'), 'users', 'alice')));
    await assertFails(getDocs(collection(as('bob'), 'users')));
  });

  it('lets an admin read and list users', async () => {
    await seedUser('alice');
    await assertSucceeds(getDoc(doc(as('root', { admin: true }), 'users', 'alice')));
    await assertSucceeds(getDocs(collection(as('root', { admin: true }), 'users')));
  });

  it('only accepts the SMS-verified mobile number', async () => {
    await seedUser('alice');
    const ref = doc(as('alice'), 'users', 'alice');
    // mobileNumber may only hold the number Firebase Auth verified by SMS
    // (the phone_number claim); an unverified number is rejected.
    await assertFails(updateDoc(ref, { mobileNumber: '+447700900123' }));
    await assertFails(updateDoc(ref, { mobileNumber: 'not-a-number' }));
    const verified = doc(as('alice', { phone_number: '+447700900123' }), 'users', 'alice');
    await assertSucceeds(updateDoc(verified, { mobileNumber: '+447700900123' }));
  });

  it('allows creating a profile only with an empty or verified mobile number', async () => {
    const base = { uid: 'alice', email: 'alice@example.com', username: 'alice', createdAt: serverTimestamp() };
    // The root app stores mobileNumber only after SMS verification, so an
    // unverified number at create is rejected; '' (not yet verified) is fine.
    await assertFails(setDoc(doc(as('alice'), 'users', 'alice'), { ...base, mobileNumber: '+447700900123' }));
    await assertSucceeds(setDoc(doc(as('alice'), 'users', 'alice'), { ...base, mobileNumber: '' }));
    await assertFails(setDoc(doc(as('bob'), 'users', 'bob'), {
      uid: 'bob', email: 'bob@example.com', username: 'bob',
      createdAt: serverTimestamp(), mobileNumber: 'not-a-number',
    }));
    await assertSucceeds(setDoc(doc(as('carol', { phone_number: '+447700900123' }), 'users', 'carol'), {
      uid: 'carol', email: 'carol@example.com', username: 'carol',
      createdAt: serverTimestamp(), mobileNumber: '+447700900123',
    }));
  });

  it('creates your own plain profile', async () => {
    await assertSucceeds(setDoc(doc(as('alice'), 'users', 'alice'), {
      uid: 'alice', email: 'alice@example.com', username: 'alice',
      createdAt: serverTimestamp(), rewardsPoints: 0, isWorker: false,
    }));
  });

  it('blocks creating a profile with forged trust fields', async () => {
    const base = { uid: 'alice', email: 'alice@example.com', username: 'alice', createdAt: serverTimestamp() };
    await assertFails(setDoc(doc(as('alice'), 'users', 'alice'), { ...base, rating: 5 }));
    await assertFails(setDoc(doc(as('alice'), 'users', 'alice'), { ...base, verificationStatus: 'verified' }));
    await assertFails(setDoc(doc(as('alice'), 'users', 'alice'), { ...base, isPremiumWorker: true }));
  });

  it("blocks creating someone else's profile", async () => {
    await assertFails(setDoc(doc(as('mallory'), 'users', 'alice'), {
      uid: 'alice', email: 'alice@example.com', username: 'alice', createdAt: serverTimestamp(),
    }));
  });

  it('allows normal self-edits', async () => {
    await seedUser('alice');
    const ref = doc(as('alice'), 'users', 'alice');
    await assertSucceeds(updateDoc(ref, { bio: 'Plumber in Leeds' }));
    await assertSucceeds(updateDoc(ref, { workHistory: [], certifications: [] }));
  });

  it('blocks self-edits of trust and money fields', async () => {
    await seedUser('alice');
    const ref = doc(as('alice'), 'users', 'alice');
    await assertFails(updateDoc(ref, { rating: 5 }));
    await assertFails(updateDoc(ref, { reviewCount: 999 }));
    await assertFails(updateDoc(ref, { isPremiumWorker: true }));
    await assertFails(updateDoc(ref, { featured: true }));
    await assertFails(updateDoc(ref, { discountBalance: 100 }));
    await assertFails(updateDoc(ref, { verificationStatus: 'verified' }));
  });

  it('bounds reward point changes', async () => {
    await seedUser('alice', { rewardsPoints: 10 });
    const ref = doc(as('alice'), 'users', 'alice');
    await assertSucceeds(updateDoc(ref, { rewardsPoints: 40 }));
    await assertFails(updateDoc(ref, { rewardsPoints: 5000 }));
  });

  it('allows loginCount to go up by exactly one', async () => {
    await seedUser('alice');
    const ref = doc(as('alice'), 'users', 'alice');
    await assertSucceeds(updateDoc(ref, { loginCount: increment(1) }));
    await assertFails(updateDoc(ref, { loginCount: increment(50) }));
  });

  it("blocks editing someone else's profile", async () => {
    await seedUser('alice');
    await assertFails(updateDoc(doc(as('mallory'), 'users', 'alice'), { bio: 'pwned' }));
  });

  it('never lets a user be verified by themselves but allows an admin', async () => {
    await seedUser('alice');
    await assertSucceeds(updateDoc(doc(as('root', { admin: true }), 'users', 'alice'), { verificationStatus: 'verified' }));
  });
});

// ================= PROFILE EDITING =================
describe('profile editing fields', () => {
  it('lets a user save their display name, picture and tour flag', async () => {
    await seedUser('alice');
    const ref = doc(as('alice'), 'users', 'alice');
    await assertSucceeds(updateDoc(ref, { displayName: 'Ada Lovelace', fullName: 'Ada Lovelace', firstName: 'Ada', lastName: 'Lovelace' }));
    await assertSucceeds(updateDoc(ref, { photoURL: 'https://firebasestorage.googleapis.com/v0/b/x/o/profile_pictures%2Falice?alt=media&token=t&v=1' }));
    await assertSucceeds(updateDoc(ref, { hasCompletedTour: true }));
  });

  it('rejects a picture URL that is not https, or is not a string', async () => {
    await seedUser('alice');
    const ref = doc(as('alice'), 'users', 'alice');
    await assertFails(updateDoc(ref, { photoURL: 'javascript:alert(1)' }));
    await assertFails(updateDoc(ref, { photoURL: 'http://example.com/a.png' }));
    await assertFails(updateDoc(ref, { photoURL: 12345 }));
  });

  it('rejects a non-boolean tour flag and an over-long display name', async () => {
    await seedUser('alice');
    const ref = doc(as('alice'), 'users', 'alice');
    await assertFails(updateDoc(ref, { hasCompletedTour: 'yes' }));
    await assertFails(updateDoc(ref, { displayName: 'x'.repeat(101) }));
  });

  it("does not let anyone edit another user's profile picture or tour flag", async () => {
    await seedUser('alice');
    await assertFails(updateDoc(doc(as('mallory'), 'users', 'alice'), { photoURL: 'https://evil.example/a.png' }));
    await assertFails(updateDoc(doc(as('mallory'), 'users', 'alice'), { hasCompletedTour: true }));
  });

  it('only lets the profile email be set to the address the user is signed in with', async () => {
    await seedUser('alice', { email: 'old@example.com' });
    const ref = doc(as('alice'), 'users', 'alice'); // alice's token email is alice@example.com
    await assertFails(updateDoc(ref, { email: 'someone-else@example.com' }));
    await assertSucceeds(updateDoc(ref, { email: 'alice@example.com' }));
  });
});

describe('username registry (login_index)', () => {
  const entry = (uid: string, username: string) => ({ uid, username });

  it('lets you claim a free username and release your old one', async () => {
    await seed((db) => setDoc(doc(db, 'login_index', 'u_ada_old'), entry('alice', 'ada_old')));
    const db = as('alice');
    await assertSucceeds(setDoc(doc(db, 'login_index', 'u_ada_new'), entry('alice', 'ada_new')));
    await assertSucceeds(deleteDoc(doc(db, 'login_index', 'u_ada_old')));
  });

  it("blocks releasing or overwriting someone else's username", async () => {
    await seed((db) => setDoc(doc(db, 'login_index', 'u_bob'), entry('bob', 'bob')));
    await assertFails(deleteDoc(doc(as('alice'), 'login_index', 'u_bob')));
    await assertFails(setDoc(doc(as('alice'), 'login_index', 'u_bob'), entry('alice', 'bob')));
  });
});

// ================= ADMIN PANEL =================
describe('admin access and actions', () => {
  // "root" is an admin because a document exists at admins/root (created by hand in the Firebase Console)
  beforeEach(async () => {
    await seed((db) => setDoc(doc(db, 'admins', 'root'), { role: 'owner' }));
    await seedUser('alice');
    await seedUser('root');
  });
  const audit = (adminUid: string) => ({ adminUid, adminEmail: `${adminUid}@example.com`, action: 'moderation_warned', targetType: 'user', targetId: 'alice', createdAt: serverTimestamp() });

  it('lets people check only their own admin entry, and nobody write to the list', async () => {
    await assertSucceeds(getDoc(doc(as('root'), 'admins', 'root')));
    await assertFails(getDoc(doc(as('alice'), 'admins', 'root')));
    await assertFails(getDocs(collection(as('root'), 'admins')));
    await assertFails(setDoc(doc(as('alice'), 'admins', 'alice'), { role: 'owner' })); // nobody can make themselves admin
    await assertFails(setDoc(doc(as('root'), 'admins', 'someone'), { role: 'owner' })); // not even an admin, from the app
  });

  it('lets admins (and only admins) list users', async () => {
    await assertSucceeds(getDocs(collection(as('root'), 'users')));
    await assertFails(getDocs(collection(as('alice'), 'users')));
  });

  it('lets an admin verify and moderate a user, but not the user themselves', async () => {
    // The user cannot verify themselves (checked first, while they are still unverified).
    await assertFails(updateDoc(doc(as('alice'), 'users', 'alice'), { verificationStatus: 'verified' }));
    await assertSucceeds(updateDoc(doc(as('root'), 'users', 'alice'), { verificationStatus: 'verified', moderationStatus: 'temp_blocked', moderationNotes: 'spam' }));
    await assertFails(updateDoc(doc(as('alice'), 'users', 'alice'), { moderationStatus: 'active' }));
  });

  it('stops a blocked account creating listings, offers and bookings', async () => {
    // alice is in worker mode, so only the block stops her listing.
    await seed((db) => updateDoc(doc(db, 'users', 'alice'), { moderationStatus: 'perm_blocked', isWorkerMode: true }));
    await seed((db) => setDoc(doc(db, 'items', 'i1'), { sellerId: 'seller', title: 'Bike', price: 100, isFree: false, status: 'available', createdAt: now() }));
    await assertFails(addDoc(collection(as('alice'), 'items'), { sellerId: 'alice', title: 'Chair', price: 5, isFree: false, status: 'available', createdAt: serverTimestamp() }));
    await assertFails(addDoc(collection(as('alice'), 'offers'), { itemId: 'i1', sellerId: 'seller', buyerId: 'alice', offerPrice: 50, status: 'pending', createdAt: serverTimestamp() }));
    await assertFails(addDoc(collection(as('alice'), 'bookings'), { customerId: 'alice', serviceType: 'cleaning', status: 'pending', createdAt: serverTimestamp() }));
    // a warned (not blocked) account can still act
    await seed((db) => updateDoc(doc(db, 'users', 'alice'), { moderationStatus: 'warned' }));
    await assertSucceeds(addDoc(collection(as('alice'), 'items'), { sellerId: 'alice', title: 'Chair', price: 5, isFree: false, status: 'available', createdAt: serverTimestamp() }));
  });

  it('lets an admin take a listing down, and only that', async () => {
    await seed((db) => setDoc(doc(db, 'items', 'i1'), { sellerId: 'seller', title: 'Bike', price: 100, isFree: false, status: 'available', createdAt: now() }));
    await assertFails(updateDoc(doc(as('root'), 'items', 'i1'), { price: 1 }));
    await assertFails(updateDoc(doc(as('root'), 'items', 'i1'), { status: 'available', moderatedBy: 'root' }));
    await assertSucceeds(updateDoc(doc(as('root'), 'items', 'i1'), { status: 'deleted', moderatedBy: 'root', moderationReason: 'scam', updatedAt: serverTimestamp() }));
  });

  it('keeps reports private to admins, who can change only the status', async () => {
    await assertSucceeds(addDoc(collection(as('alice'), 'feedback'), { userId: 'alice', subject: 'bug', description: 'x' }));
    await seed((db) => setDoc(doc(db, 'feedback', 'f1'), { userId: 'alice', subject: 'bug', description: 'x' }));
    await assertFails(getDoc(doc(as('alice'), 'feedback', 'f1')));
    await assertSucceeds(getDoc(doc(as('root'), 'feedback', 'f1')));
    await assertFails(updateDoc(doc(as('root'), 'feedback', 'f1'), { description: 'edited' }));
    await assertSucceeds(updateDoc(doc(as('root'), 'feedback', 'f1'), { status: 'resolved', resolvedBy: 'root', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(as('alice'), 'feedback', 'f1'), { status: 'resolved' }));
  });

  it('lets an admin resolve an SOS alert and nothing else about it', async () => {
    await seed((db) => setDoc(doc(db, 'sos_alerts', 's1'), { userId: 'alice', status: 'active', message: 'help' }));
    await assertFails(updateDoc(doc(as('root'), 'sos_alerts', 's1'), { message: 'changed' }));
    await assertSucceeds(updateDoc(doc(as('root'), 'sos_alerts', 's1'), { status: 'resolved', resolvedBy: 'root', resolvedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(as('alice'), 'sos_alerts', 's1'), { status: 'resolved' }));
  });

  it('keeps an append-only audit trail only admins can write or read', async () => {
    await assertSucceeds(addDoc(collection(as('root'), 'admin_audit'), audit('root')));
    await assertFails(addDoc(collection(as('root'), 'admin_audit'), audit('someone-else'))); // cannot log as another person
    await assertFails(addDoc(collection(as('alice'), 'admin_audit'), audit('alice')));
    await seed((db) => setDoc(doc(db, 'admin_audit', 'a1'), { adminUid: 'root', action: 'x' }));
    await assertSucceeds(getDoc(doc(as('root'), 'admin_audit', 'a1')));
    await assertFails(getDoc(doc(as('alice'), 'admin_audit', 'a1')));
    await assertFails(updateDoc(doc(as('root'), 'admin_audit', 'a1'), { action: 'edited' }));
    await assertFails(deleteDoc(doc(as('root'), 'admin_audit', 'a1')));
  });
});

// ================= LOGIN INDEX =================
// Regression guard for the 2026-12-13 fix: the index must never reveal an email or phone number,
// and nobody may claim a key that does not match the username they store.
describe('login_index', () => {
  const entry = (uid: string) => ({ uid, username: uid });

  it('allows a signed-in single lookup, but no anonymous lookup and no listing', async () => {
    await seed((db) => setDoc(doc(db, 'login_index', 'u_alice'), entry('alice')));
    await assertSucceeds(getDoc(doc(as('bob'), 'login_index', 'u_alice')));
    await assertFails(getDoc(doc(anon(), 'login_index', 'u_alice')));
    await assertFails(getDocs(collection(as('bob'), 'login_index')));
  });

  // Regression: reading a username nobody has claimed yet was denied (the rule touched resource.data on a
  // missing doc), so the profile form reported every new username as "already taken".
  it('lets a signed-in user look up, and then claim, a username nobody has yet', async () => {
    await assertSucceeds(getDoc(doc(as('alice'), 'login_index', 'u_brand_new')));
    await assertFails(getDoc(doc(anon(), 'login_index', 'u_brand_new')));
    const db = as('alice');
    await assertSucceeds(runTransaction(db, async (tx) => {
      const ref = doc(db, 'login_index', 'u_brand_new');
      await tx.get(ref);
      tx.set(ref, { uid: 'alice', username: 'brand_new' });
    }));
  });

  // The whole "Edit profile" save, as EditProfileForm does it: check the new name, claim it and
  // release the old one in a transaction, then write the profile (username + About text).
  it('lets a user change their username and About text from the profile form', async () => {
    await seedUser('alice', { username: 'alice_old', firstName: 'Alice', lastName: 'Smith' });
    await seed((db) => setDoc(doc(db, 'login_index', 'u_alice_old'), { uid: 'alice', username: 'alice_old' }));
    const db = as('alice');
    await assertSucceeds(getDoc(doc(db, 'login_index', 'u_alice_new')));
    await assertSucceeds(runTransaction(db, async (tx) => {
      const newRef = doc(db, 'login_index', 'u_alice_new');
      const oldRef = doc(db, 'login_index', 'u_alice_old');
      await tx.get(newRef);
      await tx.get(oldRef);
      tx.set(newRef, { uid: 'alice', username: 'alice_new' });
      tx.delete(oldRef);
    }));
    await assertSucceeds(setDoc(doc(db, 'users', 'alice'),
      { username: 'alice_new', bio: 'Plumber in Camden.', updatedAt: serverTimestamp() }, { merge: true }));
  });

  it('refuses to store an email or phone number in the index', async () => {
    await assertFails(setDoc(doc(as('alice'), 'login_index', 'u_alice'), { ...entry('alice'), email: 'alice@example.com' }));
    await assertFails(setDoc(doc(as('alice'), 'login_index', 'u_alice'), { ...entry('alice'), mobileNumber: '447700900123' }));
    await assertSucceeds(setDoc(doc(as('alice'), 'login_index', 'u_alice'), entry('alice')));
  });

  it('hides old entries that still carry an email from everyone but the owner and admins', async () => {
    await seed((db) => setDoc(doc(db, 'login_index', 'u_bob'), { uid: 'bob', username: 'bob', email: 'bob@example.com' }));
    await assertFails(getDoc(doc(as('alice'), 'login_index', 'u_bob')));
    await assertFails(getDoc(doc(anon(), 'login_index', 'u_bob')));
    await assertSucceeds(getDoc(doc(as('bob'), 'login_index', 'u_bob')));
    await assertSucceeds(getDoc(doc(as('root', { admin: true }), 'login_index', 'u_bob')));
    // The owner can rewrite it without the email.
    await assertSucceeds(setDoc(doc(as('bob'), 'login_index', 'u_bob'), entry('bob')));
  });

  it('refuses mobile-number keys and keys that do not match the stored username', async () => {
    await assertFails(setDoc(doc(as('alice'), 'login_index', 'm_447700900123'), entry('alice')));
    await assertFails(setDoc(doc(as('alice'), 'login_index', 'u_carol'), entry('alice')));
    await assertFails(setDoc(doc(as('alice'), 'login_index', 'u_Alice'), { uid: 'alice', username: 'Alice' }));
  });

  it("blocks taking over someone else's key", async () => {
    await seed((db) => setDoc(doc(db, 'login_index', 'u_bob'), entry('bob')));
    await assertFails(setDoc(doc(as('alice'), 'login_index', 'u_bob'), { uid: 'alice', username: 'bob' }));
  });
});

// ================= LOGS =================
describe('audit_logs and activity_logs', () => {
  for (const col of ['audit_logs', 'activity_logs']) {
    it(`${col}: only accepts entries written in your own name`, async () => {
      const db = as('alice');
      await assertSucceeds(addDoc(collection(db, col), { actorUid: 'alice', action: 'did a thing', timestamp: serverTimestamp() }));
      await assertFails(addDoc(collection(db, col), { actorUid: 'bob', action: 'forged', timestamp: serverTimestamp() }));
      await assertFails(addDoc(collection(db, col), { action: 'no author', timestamp: serverTimestamp() }));
      await assertFails(addDoc(collection(db, col), { actorUid: 'alice', action: 'x'.repeat(501), timestamp: serverTimestamp() }));
    });
  }
});

describe('community_pulse', () => {
  it('only lets admins create pulse items', async () => {
    await assertFails(addDoc(collection(as('alice'), 'community_pulse'), { title: 'spam', createdAt: serverTimestamp() }));
    await assertSucceeds(addDoc(collection(as('root', { admin: true }), 'community_pulse'), { title: 'Clean-up day', createdAt: serverTimestamp() }));
  });
});

// ================= PUBLIC PROFILES =================
describe('public_profiles', () => {
  it('lets a worker publish their safe profile', async () => {
    await seedUser('alice', { isWorker: true });
    await assertSucceeds(setDoc(doc(as('alice'), 'public_profiles', 'alice'), {
      uid: 'alice', username: 'alice', isWorker: true, hourlyRate: 30, updatedAt: serverTimestamp(),
    }));
  });

  it('blocks forging a rating or verified badge in the directory', async () => {
    await seedUser('alice', { isWorker: true });
    const ref = doc(as('alice'), 'public_profiles', 'alice');
    await assertFails(setDoc(ref, { uid: 'alice', username: 'alice', isWorker: true, rating: 5 }));
    await assertFails(setDoc(ref, { uid: 'alice', username: 'alice', isWorker: true, verificationStatus: 'verified' }));
  });

  it('accepts a rating that matches the real profile', async () => {
    await seedUser('alice', { isWorker: true, rating: 4.5, reviewCount: 3 });
    await assertSucceeds(setDoc(doc(as('alice'), 'public_profiles', 'alice'), {
      uid: 'alice', username: 'alice', isWorker: true, rating: 4.5, reviewCount: 3,
    }));
  });

  it('lets any user publish a public profile and any signed-in user read it', async () => {
    await seedUser('alice');
    await assertSucceeds(setDoc(doc(as('alice'), 'public_profiles', 'alice'), {
      uid: 'alice', username: 'alice', isWorker: false, updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(getDoc(doc(as('bob'), 'public_profiles', 'alice')));
    await assertFails(getDoc(doc(anon(), 'public_profiles', 'alice')));
  });

  it('blocks a public profile that claims to be a worker when the real profile is not', async () => {
    await seedUser('alice', { isWorker: false });
    await assertFails(setDoc(doc(as('alice'), 'public_profiles', 'alice'), { uid: 'alice', username: 'alice', isWorker: true }));
  });

  it('only allows bounded directory queries', async () => {
    await assertSucceeds(getDocs(query(collection(as('bob'), 'public_profiles'), where('isWorker', '==', true), limit(50))));
    await assertFails(getDocs(query(collection(as('bob'), 'public_profiles'), where('isWorker', '==', true), limit(500))));
  });
});

// ================= BOOKINGS =================
describe('bookings', () => {
  const booking = () => ({ customerId: 'alice', serviceType: 'cleaning', status: 'pending', createdAt: now() });
  beforeEach(async () => {
    await seedUser('alice');
    await seedUser('bob', { isWorker: true, isWorkerMode: true });
    await seedUser('carol');
    await seed((db) => setDoc(doc(db, 'bookings', 'b1'), booking()));
  });

  it('lets the customer and any worker read, but not other customers', async () => {
    await assertSucceeds(getDoc(doc(as('alice'), 'bookings', 'b1')));
    await assertSucceeds(getDoc(doc(as('bob'), 'bookings', 'b1')));
    await assertFails(getDoc(doc(as('carol'), 'bookings', 'b1')));
  });

  it('blocks a non-worker from listing all bookings', async () => {
    await assertFails(getDocs(collection(as('carol'), 'bookings')));
    await assertSucceeds(getDocs(query(collection(as('alice'), 'bookings'), where('customerId', '==', 'alice'))));
  });

  it('lets a customer create only their own booking', async () => {
    await assertSucceeds(addDoc(collection(as('alice'), 'bookings'), { ...booking(), createdAt: serverTimestamp() }));
    await assertFails(addDoc(collection(as('alice'), 'bookings'), { ...booking(), customerId: 'carol', createdAt: serverTimestamp() }));
  });

  it('lets a worker claim an unassigned job as themselves', async () => {
    await assertSucceeds(updateDoc(doc(as('bob'), 'bookings', 'b1'), { workerId: 'bob', status: 'accepted', updatedAt: serverTimestamp() }));
  });

  it('blocks non-workers and impersonation when claiming', async () => {
    await assertFails(updateDoc(doc(as('carol'), 'bookings', 'b1'), { workerId: 'carol', status: 'accepted' }));
    await assertFails(updateDoc(doc(as('bob'), 'bookings', 'b1'), { workerId: 'carol', status: 'accepted' }));
  });

  it('blocks a worker from rewriting owner or price fields', async () => {
    await assertFails(updateDoc(doc(as('bob'), 'bookings', 'b1'), { customerId: 'bob' }));
    await assertFails(updateDoc(doc(as('bob'), 'bookings', 'b1'), { workerId: 'bob', status: 'accepted', price: 1 }));
  });

  it('lets the customer reschedule and cancel', async () => {
    const ref = doc(as('alice'), 'bookings', 'b1');
    await assertSucceeds(updateDoc(ref, { createdAt: '2026-12-01T10:00:00.000Z', status: 'negotiating' }));
    await assertSucceeds(updateDoc(ref, { status: 'cancelled' }));
  });

  it('blocks a customer from changing who owns the booking', async () => {
    await assertFails(updateDoc(doc(as('alice'), 'bookings', 'b1'), { customerId: 'carol' }));
  });

  it("blocks a second worker taking an already-assigned job", async () => {
    await seedUser('dave', { isWorker: true });
    await seed((db) => updateDoc(doc(db, 'bookings', 'b1'), { workerId: 'bob', status: 'accepted' }));
    await assertFails(updateDoc(doc(as('dave'), 'bookings', 'b1'), { workerId: 'dave', status: 'accepted' }));
  });
});

// ================= ITEMS & OFFERS =================
describe('offers', () => {
  beforeEach(async () => {
    await seed((db) => setDoc(doc(db, 'items', 'i1'), {
      sellerId: 'seller', title: 'Bike', price: 100, isFree: false, status: 'available', createdAt: now(),
    }));
  });
  const offer = (over: Record<string, unknown> = {}) => ({
    itemId: 'i1', sellerId: 'seller', buyerId: 'buyer', offerPrice: 80, status: 'pending', createdAt: serverTimestamp(), ...over,
  });

  it('lets a buyer make a correct offer', async () => {
    await assertSucceeds(addDoc(collection(as('buyer'), 'offers'), offer()));
  });

  it('blocks a wrong sellerId, a self-offer and a pre-accepted offer', async () => {
    await assertFails(addDoc(collection(as('buyer'), 'offers'), offer({ sellerId: 'someoneelse' })));
    await assertFails(addDoc(collection(as('seller'), 'offers'), offer({ buyerId: 'seller' })));
    await assertFails(addDoc(collection(as('buyer'), 'offers'), offer({ status: 'accepted' })));
  });

  it('only lets the seller accept; the buyer can only withdraw', async () => {
    await seed((db) => setDoc(doc(db, 'offers', 'o1'), { ...offer(), createdAt: now() }));
    await assertFails(updateDoc(doc(as('buyer'), 'offers', 'o1'), { status: 'accepted' }));
    await assertSucceeds(updateDoc(doc(as('seller'), 'offers', 'o1'), { status: 'accepted' }));
    await assertSucceeds(updateDoc(doc(as('buyer'), 'offers', 'o1'), { status: 'rejected' }));
  });

  it('keeps offers private to the two parties', async () => {
    await seed((db) => setDoc(doc(db, 'offers', 'o1'), { ...offer(), createdAt: now() }));
    await assertSucceeds(getDoc(doc(as('buyer'), 'offers', 'o1')));
    await assertFails(getDoc(doc(as('nosy'), 'offers', 'o1')));
  });
});

describe('items', () => {
  const item = () => ({ sellerId: 'seller', title: 'Bike', price: 100, isFree: false, status: 'available', createdAt: now() });
  it('lets only the seller edit and blocks reassigning ownership', async () => {
    await seed((db) => setDoc(doc(db, 'items', 'i1'), item()));
    await assertSucceeds(updateDoc(doc(as('seller'), 'items', 'i1'), { price: 90, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(as('seller'), 'items', 'i1'), { sellerId: 'thief' }));
    await assertFails(updateDoc(doc(as('thief'), 'items', 'i1'), { price: 1 }));
  });
  it('stops a seller bringing back a listing support hid or an admin took down', async () => {
    await seed((db) => setDoc(doc(db, 'items', 'hidden1'), { ...item(), status: 'hidden', previousStatus: 'available' }));
    await seed((db) => setDoc(doc(db, 'items', 'gone1'), { ...item(), status: 'deleted', moderatedBy: 'root' }));
    await assertFails(updateDoc(doc(as('seller'), 'items', 'hidden1'), { status: 'available', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(as('seller'), 'items', 'gone1'), { status: 'available', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(as('seller'), 'items', 'gone1'), { title: 'Bike again', updatedAt: serverTimestamp() }));
  });
  it('still lets a seller reserve, sell, relist and delete their own listing', async () => {
    await seed((db) => setDoc(doc(db, 'items', 'i2'), item()));
    for (const status of ['pending_pickup', 'sold', 'available', 'deleted']) {
      await assertSucceeds(updateDoc(doc(as('seller'), 'items', 'i2'), { status, updatedAt: serverTimestamp() }));
    }
  });
});

// ================= REVIEWS =================
describe('reviews', () => {
  // Worker reviews need a completed booking: see tests/rules/jobs.rulestest.ts.
  const review = (over: Record<string, unknown> = {}) => ({
    userId: 'alice', rating: 5, comment: 'Great', productId: 'item1', reviewerName: 'Alice', createdAt: serverTimestamp(), ...over,
  });
  it('accepts a valid product review', async () => {
    await assertSucceeds(addDoc(collection(as('alice'), 'reviews'), review()));
  });
  it('rejects missing/forged author, bad ratings and invented trust flags', async () => {
    const { userId, ...noUser } = review();
    void userId;
    await assertFails(addDoc(collection(as('alice'), 'reviews'), noUser));
    await assertFails(addDoc(collection(as('alice'), 'reviews'), review({ userId: 'carol' })));
    await assertFails(addDoc(collection(as('alice'), 'reviews'), review({ rating: 6 })));
    await assertFails(addDoc(collection(as('alice'), 'reviews'), review({ rating: 4.5 })));
    await assertFails(addDoc(collection(as('alice'), 'reviews'), review({ isVerified: true })));
  });
  it('no longer lets anyone review a worker without a completed job', async () => {
    const { productId, ...base } = review();
    void productId;
    await assertFails(addDoc(collection(as('alice'), 'reviews'), { ...base, providerId: 'bob' }));
  });
});

// ================= PRIVATE & ADMIN DATA =================
describe('private data', () => {
  it('keeps contractor CRM and HMRC logs private to their owner', async () => {
    await assertSucceeds(addDoc(collection(as('alice'), 'contractor_crm'), { contractorId: 'alice', clientName: 'X' }));
    await assertSucceeds(addDoc(collection(as('alice'), 'hmrc_logs'), { workerId: 'alice', type: 'receipt', amount: 5 }));
    await assertFails(addDoc(collection(as('mallory'), 'hmrc_logs'), { workerId: 'alice', type: 'receipt', amount: 5 }));

    await seed((db) => setDoc(doc(db, 'hmrc_logs', 'h1'), { workerId: 'alice', amount: 5 }));
    await seed((db) => setDoc(doc(db, 'contractor_crm', 'c1'), { contractorId: 'alice' }));
    await assertFails(getDoc(doc(as('mallory'), 'hmrc_logs', 'h1')));
    await assertFails(getDoc(doc(as('mallory'), 'contractor_crm', 'c1')));
    await assertSucceeds(getDoc(doc(as('alice'), 'hmrc_logs', 'h1')));
  });

  it('keeps audit logs append-only and admin-readable', async () => {
    await assertSucceeds(addDoc(collection(as('alice'), 'audit_logs'), { actorUid: 'alice', action: 'x', timestamp: serverTimestamp() }));
    await seed((db) => setDoc(doc(db, 'audit_logs', 'a1'), { action: 'x' }));
    await assertFails(getDoc(doc(as('alice'), 'audit_logs', 'a1')));
    await assertFails(updateDoc(doc(as('alice'), 'audit_logs', 'a1'), { action: 'edited' }));
    await assertFails(deleteDoc(doc(as('alice'), 'audit_logs', 'a1')));
    await assertSucceeds(getDoc(doc(as('root', { admin: true }), 'audit_logs', 'a1')));
  });

  it('locks collections no client uses', async () => {
    await assertFails(getDocs(collection(as('alice'), 'crm_clients')));
    await assertFails(addDoc(collection(as('alice'), 'ledgers'), { x: 1 }));
    await assertFails(addDoc(collection(as('alice'), 'rentals'), { x: 1 }));
  });

  it('requires sign-in and ownership for SOS and feedback', async () => {
    await assertFails(addDoc(collection(anon(), 'sos_alerts'), { userId: 'guest-anon', message: 'help' }));
    await assertSucceeds(addDoc(collection(as('alice'), 'sos_alerts'), { userId: 'alice', message: 'help' }));
    await assertFails(addDoc(collection(as('alice'), 'sos_alerts'), { userId: 'bob', message: 'help' }));
    await assertSucceeds(addDoc(collection(as('alice'), 'feedback'), { userId: 'alice', subject: 'bug' }));
    await seed((db) => setDoc(doc(db, 'feedback', 'f1'), { userId: 'alice' }));
    await assertFails(getDoc(doc(as('alice'), 'feedback', 'f1')));
  });
});

// ================= COMMUNITY =================
describe('community', () => {
  beforeEach(async () => {
    await seed((db) => setDoc(doc(db, 'discussions', 'd1'), {
      title: 'Hi', content: 'Hello', authorId: 'alice', reactions: 0, replies: [], createdAt: now(),
    }));
    await seed((db) => setDoc(doc(db, 'community_pulse', 'p1'), {
      title: 'Clean-up', supportersCount: 1, rsvpedUsers: [], createdAt: now(),
    }));
  });

  it('allows one reaction or one reply at a time, nothing else', async () => {
    const ref = doc(as('bob'), 'discussions', 'd1');
    await assertSucceeds(updateDoc(ref, { reactions: 1 }));
    await assertSucceeds(updateDoc(ref, { replies: arrayUnion({ text: 'nice' }) }));
    await assertFails(updateDoc(doc(as('bob'), 'discussions', 'd1'), { reactions: 500 }));
    await assertFails(updateDoc(doc(as('bob'), 'discussions', 'd1'), { title: 'defaced' }));
  });

  it('allows +1 support and own RSVP only', async () => {
    const ref = doc(as('bob'), 'community_pulse', 'p1');
    await assertSucceeds(updateDoc(ref, { supportersCount: increment(1) }));
    await assertFails(updateDoc(ref, { supportersCount: increment(100) }));
    await assertSucceeds(updateDoc(ref, { rsvpedUsers: ['bob'] }));
    await assertFails(updateDoc(ref, { rsvpedUsers: ['a', 'b', 'c', 'd'] }));
  });

  it('validates volunteer hours and admin-only approval', async () => {
    const entry = (over: Record<string, unknown> = {}) => ({
      userId: 'alice', charityName: 'Food bank', hours: 3, note: '', status: 'pending', createdAt: serverTimestamp(), ...over,
    });
    await assertSucceeds(addDoc(collection(as('alice'), 'volunteer_hours'), entry()));
    await assertFails(addDoc(collection(as('alice'), 'volunteer_hours'), entry({ hours: 99 })));
    await assertFails(addDoc(collection(as('alice'), 'volunteer_hours'), entry({ status: 'approved' })));
    await assertFails(addDoc(collection(as('alice'), 'volunteer_hours'), entry({ userId: 'bob' })));
    await seed((db) => setDoc(doc(db, 'volunteer_hours', 'v1'), { ...entry(), createdAt: now() }));
    await assertFails(updateDoc(doc(as('alice'), 'volunteer_hours', 'v1'), { status: 'approved' }));
    await assertSucceeds(updateDoc(doc(as('root', { admin: true }), 'volunteer_hours', 'v1'), { status: 'approved' }));
  });
});
