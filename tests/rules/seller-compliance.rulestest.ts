import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collectionGroup, doc, getDoc, getDocs, query, serverTimestamp, setDoc, Timestamp, updateDoc, where,
} from 'firebase/firestore';
import { deleteObject, getBytes, ref, uploadBytes } from 'firebase/storage';

// Seller withdrawal compliance: users/{uid}/compliance/verification and seller_verifications/ in Storage
// (konnects/src/features/sellerCompliance/, payments/compliance.js). Run with: npm run test:rules

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-konnects',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
    storage: { rules: readFileSync('storage.rules', 'utf8') },
  });
});
afterAll(async () => { await env?.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.clearStorage();
  await seed((db) => setDoc(doc(db, 'admins', 'boss'), { email: 'boss@example.com' }));
});

const ctx = (uid: string, claims: Record<string, unknown> = {}) =>
  env.authenticatedContext(uid, { email: `${uid}@example.com`, ...claims });
const as = (uid: string, claims: Record<string, unknown> = {}) => ctx(uid, claims).firestore();
const guest = () => env.authenticatedContext('sam', { firebase: { sign_in_provider: 'anonymous' } });
const seed = (fn: (db: any) => Promise<unknown>) => env.withSecurityRulesDisabled(async (c) => { await fn(c.firestore()); });

const cdoc = (db: any, uid = 'sam', id = 'verification') => doc(db, 'users', uid, 'compliance', id);
const idProof = (uid = 'sam', extra: Record<string, unknown> = {}) => ({
  documentType: 'passport', storagePath: `seller_verifications/${uid}/1765900000000.jpg`, uploadedAt: serverTimestamp(), ...extra,
});
const rtw = (extra: Record<string, unknown> = {}) => ({ shareCode: 'W12345678', dateOfBirth: '1990-05-01', verified: false, ...extra });
const seeded = (status: string, extra: Record<string, unknown> = {}) => seed((db) => setDoc(cdoc(db), {
  status, idProof: { ...idProof(), uploadedAt: Timestamp.now() }, rightToWork: rtw(), updatedAt: Timestamp.now(), ...extra,
}));
const submit = () => ({ status: 'pending_review', submittedAt: serverTimestamp(), updatedAt: serverTimestamp() });

describe('seller compliance: the seller', () => {
  it('adds ID and share code, then submits for review', async () => {
    const db = as('sam');
    await assertSucceeds(setDoc(cdoc(db), { status: 'unverified', idProof: idProof(), updatedAt: serverTimestamp() }, { merge: true }));
    await assertSucceeds(setDoc(cdoc(db), { status: 'unverified', rightToWork: rtw(), updatedAt: serverTimestamp() }, { merge: true }));
    await assertSucceeds(updateDoc(cdoc(db), submit()));
    await assertSucceeds(getDoc(cdoc(db)));
  });

  it('can start from a record the payment server made (stripeAccountLinked only)', async () => {
    await seed((db) => setDoc(cdoc(db), { stripeAccountLinked: true, updatedAt: Timestamp.now() }));
    await assertSucceeds(setDoc(cdoc(as('sam')), { status: 'unverified', idProof: idProof(), updatedAt: serverTimestamp() }, { merge: true }));
  });

  it('cannot submit with something missing', async () => {
    await assertFails(setDoc(cdoc(as('sam')), { idProof: idProof(), ...submit() }));
    await assertFails(setDoc(cdoc(as('sam')), { rightToWork: rtw(), ...submit() }));
  });

  it('cannot approve itself, mark anything verified or fake the bank link', async () => {
    const db = as('sam');
    await assertFails(setDoc(cdoc(db), { status: 'approved', idProof: idProof(), rightToWork: rtw(), updatedAt: serverTimestamp() }));
    await assertFails(setDoc(cdoc(db), { status: 'unverified', rightToWork: rtw({ verified: true }), updatedAt: serverTimestamp() }));
    await assertFails(setDoc(cdoc(db), { status: 'unverified', idProof: idProof('sam', { verified: true }), updatedAt: serverTimestamp() }));
    await assertFails(setDoc(cdoc(db), { status: 'unverified', stripeAccountLinked: true, updatedAt: serverTimestamp() }));
    await assertFails(setDoc(cdoc(db), { status: 'unverified', reviewedBy: 'sam', updatedAt: serverTimestamp() }));
    await seeded('unverified', { stripeAccountLinked: false });
    await assertFails(updateDoc(cdoc(db), { stripeAccountLinked: true, updatedAt: serverTimestamp() }));
  });

  it('rejects bad shapes, other folders and other ids', async () => {
    const db = as('sam');
    const bad = [
      { idProof: idProof('sam', { documentType: 'library_card' }) },
      { idProof: idProof('sam', { storagePath: 'seller_verifications/mallory/1.jpg' }) },
      { idProof: idProof('sam', { storagePath: 'verifications/sam/identity/1.jpg' }) },
      { idProof: idProof('sam', { storagePath: 'seller_verifications/sam/x.html' }) },
      { rightToWork: rtw({ shareCode: 'w123' }) },
      { rightToWork: rtw({ dateOfBirth: '1/5/1990' }) },
      { rightToWork: rtw({ extra: 1 }) },
      { notes: 'hi' },
    ];
    for (const b of bad) await assertFails(setDoc(cdoc(db), { status: 'unverified', ...b, updatedAt: serverTimestamp() }));
    await assertFails(setDoc(cdoc(db, 'sam', 'other'), { status: 'unverified', idProof: idProof(), updatedAt: serverTimestamp() }));
  });

  it('is locked while pending or approved, and open again after a rejection', async () => {
    await seeded('pending_review');
    await assertFails(updateDoc(cdoc(as('sam')), { rightToWork: rtw({ shareCode: 'W99999999' }), status: 'unverified', updatedAt: serverTimestamp() }));
    await seeded('approved');
    await assertFails(updateDoc(cdoc(as('sam')), { status: 'unverified', updatedAt: serverTimestamp() }));
    await seeded('rejected', { rejectionReason: 'Blurry', reviewedBy: 'boss', reviewedAt: Timestamp.now() });
    await assertSucceeds(updateDoc(cdoc(as('sam')), { idProof: idProof(), status: 'unverified', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(cdoc(as('sam')), submit()));
  });

  it('a rejected seller can resubmit without changing anything, but cannot clear the reason', async () => {
    await seeded('rejected', { rejectionReason: 'Code expired', reviewedBy: 'boss', reviewedAt: Timestamp.now() });
    await assertFails(updateDoc(cdoc(as('sam')), { rejectionReason: null, status: 'unverified', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(cdoc(as('sam')), submit()));
  });

  it('keeps the record private and blocks guests', async () => {
    await seeded('pending_review');
    await assertFails(getDoc(cdoc(as('mallory'))));
    await assertFails(setDoc(cdoc(guest().firestore()), { status: 'unverified', idProof: idProof(), updatedAt: serverTimestamp() }));
    await assertFails(setDoc(cdoc(as('mallory'), 'sam'), { status: 'unverified', idProof: idProof(), updatedAt: serverTimestamp() }));
    await assertFails(getDocs(query(collectionGroup(as('sam'), 'compliance'), where('status', '==', 'pending_review'))));
  });
});

describe('seller compliance: British or Irish citizens', () => {
  const bi = (extra: Record<string, unknown> = {}) => ({ route: 'british_irish', dateOfBirth: '1990-05-01', verified: false, ...extra });

  it('submit with a passport and no share code', async () => {
    const db = as('sam');
    await assertSucceeds(setDoc(cdoc(db), { status: 'unverified', idProof: idProof(), rightToWork: bi(), updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(cdoc(db), submit()));
  });

  it('need a passport, not another ID, and cannot add a code to that route', async () => {
    const db = as('sam');
    await assertSucceeds(setDoc(cdoc(db), { status: 'unverified', idProof: idProof('sam', { documentType: 'driving_licence' }), rightToWork: bi(), updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(cdoc(db), submit()));
    await assertFails(setDoc(cdoc(db), { status: 'unverified', rightToWork: bi({ shareCode: 'W12345678' }), updatedAt: serverTimestamp() }, { merge: true }));
    await assertFails(setDoc(cdoc(db), { status: 'unverified', rightToWork: bi({ route: 'other' }), updatedAt: serverTimestamp() }, { merge: true }));
  });

  it('admins approve them like anyone else', async () => {
    await seeded('pending_review', { rightToWork: bi() });
    await assertSucceeds(updateDoc(cdoc(as('boss')), {
      status: 'approved', rejectionReason: null, reviewedBy: 'boss', reviewedAt: serverTimestamp(), updatedAt: serverTimestamp(),
      'idProof.verified': true, 'rightToWork.verified': true,
    }));
  });
});

describe('seller compliance: admins', () => {
  const approve = (extra: Record<string, unknown> = {}) => ({
    status: 'approved', rejectionReason: null, reviewedBy: 'boss', reviewedAt: serverTimestamp(), updatedAt: serverTimestamp(),
    'idProof.verified': true, 'rightToWork.verified': true, ...extra,
  });
  const reject = (reason: unknown = 'Share code has expired') => ({
    status: 'rejected', rejectionReason: reason, reviewedBy: 'boss', reviewedAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });

  it('see the queue and approve (by admins doc or claim)', async () => {
    await seeded('pending_review');
    await assertSucceeds(getDocs(query(collectionGroup(as('boss'), 'compliance'), where('status', '==', 'pending_review'))));
    await assertSucceeds(getDoc(cdoc(as('boss'))));
    await assertSucceeds(updateDoc(cdoc(as('boss')), approve()));
    await seeded('pending_review');
    await assertSucceeds(updateDoc(cdoc(as('claimed', { admin: true })), approve({ reviewedBy: 'claimed' })));
  });

  it('reject with a reason only', async () => {
    await seeded('pending_review');
    await assertFails(updateDoc(cdoc(as('boss')), reject('')));
    await assertFails(updateDoc(cdoc(as('boss')), reject(null)));
    await assertSucceeds(updateDoc(cdoc(as('boss')), reject()));
  });

  it('cannot approve without marking ID and share code verified, swap the files, or sign as someone else', async () => {
    await seeded('pending_review');
    await assertFails(updateDoc(cdoc(as('boss')), approve({ 'idProof.verified': false })));
    await assertFails(updateDoc(cdoc(as('boss')), approve({ 'rightToWork.verified': false })));
    await assertFails(updateDoc(cdoc(as('boss')), approve({ 'idProof.storagePath': 'seller_verifications/sam/9.jpg' })));
    await assertFails(updateDoc(cdoc(as('boss')), approve({ reviewedBy: 'someone' })));
    await assertFails(updateDoc(cdoc(as('boss')), approve({ stripeAccountLinked: true })));
  });

  it('other users and support agents cannot decide', async () => {
    await seed((db) => setDoc(doc(db, 'support_agents', 'agent'), { email: 'agent@example.com' }));
    await seeded('pending_review');
    await assertFails(updateDoc(cdoc(as('mallory')), approve({ reviewedBy: 'mallory' })));
    await assertFails(updateDoc(cdoc(as('agent')), approve({ reviewedBy: 'agent' })));
  });
});

describe('seller_verifications/ storage', () => {
  const file = (uid: string, name: string, c = ctx(uid)) => ref(c.storage(), `seller_verifications/${uid}/${name}`);
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

  it('the seller uploads but cannot read, overwrite or delete; only the admin claim reads', async () => {
    await assertSucceeds(uploadBytes(file('sam', '1765900000000.jpg'), jpg, { contentType: 'image/jpeg' }));
    await assertSucceeds(uploadBytes(file('sam', '1765900000001.pdf'), jpg, { contentType: 'application/pdf' }));
    await assertFails(getBytes(file('sam', '1765900000000.jpg')));
    await assertFails(getBytes(file('sam', '1765900000000.jpg', ctx('mallory'))));
    await assertSucceeds(getBytes(file('sam', '1765900000000.jpg', ctx('boss', { admin: true }))));
    await assertFails(uploadBytes(file('sam', '1765900000000.jpg'), jpg, { contentType: 'image/jpeg' }));
    await assertFails(deleteObject(file('sam', '1765900000000.jpg')));
  });

  it('blocks other users, guests and bad files', async () => {
    await assertFails(uploadBytes(file('sam', '2.jpg', ctx('mallory')), jpg, { contentType: 'image/jpeg' }));
    await assertFails(uploadBytes(file('sam', '3.jpg', guest()), jpg, { contentType: 'image/jpeg' }));
    await assertFails(uploadBytes(file('sam', '4.html'), jpg, { contentType: 'text/html' }));
    await assertFails(uploadBytes(file('sam', '5.jpg'), new Uint8Array(10 * 1024 * 1024 + 1), { contentType: 'image/jpeg' }));
  });
});
