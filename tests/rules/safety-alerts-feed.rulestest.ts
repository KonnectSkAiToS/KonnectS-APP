import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { addDoc, collection, doc, getDoc, getDocs, query, serverTimestamp, setDoc, Timestamp, where } from 'firebase/firestore';

// safety_alerts holds two shapes: community broadcasts (public to signed-in
// users, shown on Home > Community) and private ride SOS alerts. The Home feed
// must be able to list the broadcasts without ever seeing an SOS.
// Run with: npm run test:rules (needs the Firestore emulator / Java).

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-konnects',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
afterAll(async () => { await env?.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const as = (uid: string) => env.authenticatedContext(uid, { email: `${uid}@example.com` }).firestore();
const asGuest = () => env.authenticatedContext('guest1', { firebase: { sign_in_provider: 'anonymous' } }).firestore();
const seed = (fn: (db: any) => Promise<unknown>) =>
  env.withSecurityRulesDisabled(async (ctx) => { await fn(ctx.firestore()); });

// The query CommunitySafety.tsx runs.
const feedQuery = (db: any) => query(collection(db, 'safety_alerts'), where('resolved', 'in', [false, true]));

const broadcast = {
  title: 'Road closed', description: 'Burst main on the high street', category: 'hazard',
  durationMinutes: 60, radiusMiles: 0.5, locationName: 'East Ham', reporterName: 'ann', resolved: false,
};

describe('safety_alerts community feed', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await setDoc(doc(db, 'safety_alerts', 'community1'), { ...broadcast, userId: 'ann', createdAt: Timestamp.now() });
      await setDoc(doc(db, 'safety_alerts', 'legacy1'), { ...broadcast, resolved: true, createdAt: Timestamp.now() });
      await setDoc(doc(db, 'safety_alerts', 'sos1'), { rideId: 'r1', userId: 'rita', status: 'open', lat: 51.5, lng: 0.05, createdAt: Timestamp.now() });
    });
  });

  it('lets signed-in users and guests list broadcasts, and never returns a ride SOS', async () => {
    for (const db of [as('bob'), asGuest()]) {
      const snap = await assertSucceeds(getDocs(feedQuery(db)));
      expect(snap.docs.map((d) => d.id).sort()).toEqual(['community1', 'legacy1']);
    }
  });

  it('keeps ride SOS alerts private to the rider and support', async () => {
    await assertFails(getDoc(doc(as('bob'), 'safety_alerts', 'sos1')));
    await assertSucceeds(getDoc(doc(as('rita'), 'safety_alerts', 'sos1')));
    await assertFails(getDocs(query(collection(as('bob'), 'safety_alerts'))));
  });

  it('accepts the broadcast the app writes, and refuses one the feed could not show', async () => {
    await assertSucceeds(addDoc(collection(as('bob'), 'safety_alerts'), { ...broadcast, userId: 'bob', createdAt: serverTimestamp() }));
    const { resolved: _r, ...noResolved } = broadcast;
    await assertFails(addDoc(collection(as('bob'), 'safety_alerts'), { ...noResolved, userId: 'bob', createdAt: serverTimestamp() }));
    await assertFails(addDoc(collection(as('bob'), 'safety_alerts'), { ...broadcast, resolved: true, userId: 'bob', createdAt: serverTimestamp() }));
    // A ride SOS cannot be made public by adding a resolved flag.
    await assertFails(addDoc(collection(as('rita'), 'safety_alerts'), { rideId: 'r1', userId: 'rita', status: 'open', resolved: false, createdAt: serverTimestamp() }));
  });
});
