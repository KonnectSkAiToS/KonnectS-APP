import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, serverTimestamp, setDoc, Timestamp, updateDoc } from 'firebase/firestore';

// P0-2 email sign-up: the profile email sign-up writes must be accepted by
// firestore.rules, and an unverified mobile number must never be claimable
// as verified. The number is collected afterwards by MobileNumberGate
// through the real SMS OTP flow; only once Firebase Auth has verified it
// (the phone_number claim) may it be saved. Run with: npm run test:rules

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-konnects',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
afterAll(async () => { await env?.cleanup(); });

const as = (uid: string, claims: Record<string, unknown> = {}) =>
  env.authenticatedContext(uid, { email: `${uid}@example.com`, ...claims }).firestore();
const asGuest = () =>
  env.authenticatedContext('guest1', { firebase: { sign_in_provider: 'anonymous' } }).firestore();
const seed = (fn: (db: any) => Promise<unknown>) =>
  env.withSecurityRulesDisabled(async (c) => { await fn(c.firestore()); });

/**
 * The exact document buildEmailSignupProfile writes for a fresh email
 * account (konnects/src/features/auth/signupProfile.ts), with the
 * serverTimestamp() the app sends for createdAt.
 */
const emailSignupProfile = (uid: string, extra: Record<string, unknown> = {}) => ({
  uid,
  email: `${uid}@example.com`,
  username: uid,
  firstName: 'New',
  lastName: 'User',
  fullName: 'New User',
  dateOfBirth: '1990-01-01',
  gender: 'other',
  mobileNumber: '',
  rewardsPoints: 0,
  carbonSavingsKg: 0,
  earnedBadges: [],
  referralCode: 'ABC1234',
  isWorker: false,
  hasCompletedOnboarding: false,
  requiresEmailVerification: true,
  createdAt: serverTimestamp(),
  ...extra,
});

beforeEach(async () => { await env.clearFirestore(); });

describe('email sign-up profile creation', () => {
  it('accepts the exact sign-up payload with an empty mobileNumber', async () => {
    await assertSucceeds(setDoc(doc(as('newuser1'), 'users', 'newuser1'), emailSignupProfile('newuser1')));
  });

  it('rejects claiming a typed-in number as verified (no phone_number claim)', async () => {
    // This is the old payload that broke sign-up: it must stay rejected, so an
    // unverified number can never be stored as if SMS-verified.
    await assertFails(setDoc(
      doc(as('newuser1'), 'users', 'newuser1'),
      emailSignupProfile('newuser1', { mobileNumber: '+447700900123' }),
    ));
  });

  it('rejects a number that does not match the verified claim', async () => {
    await assertFails(setDoc(
      doc(as('newuser1', { phone_number: '+447700900999' }), 'users', 'newuser1'),
      emailSignupProfile('newuser1', { mobileNumber: '+447700900123' }),
    ));
  });

  it('accepts the number Firebase Auth has SMS-verified (phone-first user)', async () => {
    await assertSucceeds(setDoc(
      doc(as('phoneuser1', { phone_number: '+447700900123' }), 'users', 'phoneuser1'),
      emailSignupProfile('phoneuser1', { mobileNumber: '+447700900123' }),
    ));
  });

  it('still refuses guests and creating a profile for someone else', async () => {
    await assertFails(setDoc(doc(asGuest(), 'users', 'guest1'), emailSignupProfile('guest1')));
    await assertFails(setDoc(doc(as('newuser1'), 'users', 'someoneelse'), emailSignupProfile('someoneelse')));
  });
});

describe('the mobile gate after sign-up', () => {
  beforeEach(async () => {
    await seed((db) => setDoc(doc(db, 'users', 'newuser1'), {
      ...emailSignupProfile('newuser1'), createdAt: Timestamp.now(),
    }));
  });

  it('cannot save a number before OTP verification', async () => {
    await assertFails(updateDoc(doc(as('newuser1'), 'users', 'newuser1'), { mobileNumber: '+447700900123' }));
  });

  it('saves the number once OTP verification puts it in the token claim', async () => {
    await assertSucceeds(updateDoc(
      doc(as('newuser1', { phone_number: '+447700900123' }), 'users', 'newuser1'),
      { mobileNumber: '+447700900123' },
    ));
  });

  it('cannot swap in a different number after verification', async () => {
    await assertFails(updateDoc(
      doc(as('newuser1', { phone_number: '+447700900123' }), 'users', 'newuser1'),
      { mobileNumber: '+447700900999' },
    ));
  });
});

describe('legacy profiles stay valid', () => {
  it('accepts creating a profile with no mobileNumber field at all', async () => {
    const { mobileNumber: _omitted, ...legacyShape } = emailSignupProfile('legacy1');
    await assertSucceeds(setDoc(doc(as('legacy1'), 'users', 'legacy1'), legacyShape));
  });

  it('lets a legacy profile (no mobileNumber field) update other fields', async () => {
    await seed((db) => setDoc(doc(db, 'users', 'legacy1'), {
      uid: 'legacy1', email: 'legacy1@example.com', username: 'legacy1',
      createdAt: Timestamp.now(), rewardsPoints: 0, isWorker: false,
    }));
    await assertSucceeds(updateDoc(doc(as('legacy1'), 'users', 'legacy1'), { firstName: 'Legacy' }));
  });

  it('lets an existing profile with a saved number update other fields', async () => {
    await seed((db) => setDoc(doc(db, 'users', 'legacy2'), {
      uid: 'legacy2', email: 'legacy2@example.com', username: 'legacy2',
      mobileNumber: '+447700900123', createdAt: Timestamp.now(), rewardsPoints: 0, isWorker: false,
    }));
    await assertSucceeds(updateDoc(doc(as('legacy2'), 'users', 'legacy2'), { firstName: 'Legacy' }));
  });
});
