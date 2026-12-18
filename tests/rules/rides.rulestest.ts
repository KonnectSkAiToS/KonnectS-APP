import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  addDoc, collection, deleteDoc, deleteField, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp,
  setDoc, Timestamp, updateDoc, where,
} from 'firebase/firestore';

// Ride dispatch (konnects/src/features/rides): a rider in customer mode
// requests a ride, a driver in worker mode claims it and moves it on one step
// at a time or hands it back before pickup; the rider can cancel until the
// trip starts. Run with: npm run test:rules

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-konnects',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
afterAll(async () => { await env?.cleanup(); });

const as = (uid: string) => env.authenticatedContext(uid, { email: `${uid}@example.com` }).firestore();
const asGuest = () => env.authenticatedContext('guest1', { firebase: { sign_in_provider: 'anonymous' } }).firestore();
const seed = (fn: (db: any) => Promise<unknown>) =>
  env.withSecurityRulesDisabled(async (c) => { await fn(c.firestore()); });
const seedUser = (uid: string, extra: Record<string, unknown> = {}) =>
  seed((db) => setDoc(doc(db, 'users', uid), {
    uid, email: `${uid}@example.com`, username: uid, createdAt: Timestamp.now(), rewardsPoints: 0, isWorker: false, ...extra,
  }));

/** What the app sends when a rider requests a ride. */
const newRide = (riderId: string, extra: Record<string, unknown> = {}) => ({
  riderId,
  riderName: 'Cora',
  pickup: '12 High Street, Camden, NW1 7JE',
  destination: "King's Cross",
  pickupLat: 51.539,
  pickupLng: -0.1426,
  vehicleClass: 'standard',
  fareEstimatePence: 710,
  status: 'searching',
  createdAt: serverTimestamp(),
  ...extra,
});

const seedRide = (id: string, extra: Record<string, unknown> = {}) =>
  seed((db) => setDoc(doc(db, 'ride_requests', id), { ...newRide('cora'), createdAt: Timestamp.now(), ...extra }));

const ride = (db: any, id = 'r1') => doc(db, 'ride_requests', id);
const accepted = { status: 'accepted', driverId: 'dave', driverName: 'Dave' };

beforeEach(async () => {
  await env.clearFirestore();
  await seedUser('cora'); // rider
  await seedUser('nina'); // another customer, not a driver
  await seedUser('dave', { isWorker: true, isWorkerMode: true, driverVerified: true }); // approved driver
  await seedUser('will', { isWorker: true, isWorkerMode: true, driverVerified: true }); // another approved driver
  await seedUser('wes', { isWorker: true, isWorkerMode: false }); // a worker in customer mode
  await seedUser('vic', { isWorker: true, isWorkerMode: true }); // worker mode, driver not yet approved
});

describe('requesting a ride', () => {
  it('lets a rider in customer mode request one, with or without a pinned pickup', async () => {
    await assertSucceeds(addDoc(collection(as('cora'), 'ride_requests'), newRide('cora')));
    const { pickupLat: _a, pickupLng: _b, ...typedOnly } = newRide('cora');
    await assertSucceeds(addDoc(collection(as('cora'), 'ride_requests'), typedOnly));
    await assertSucceeds(addDoc(collection(as('wes'), 'ride_requests'), newRide('wes')));
  });

  it('refuses guests, worker mode and requests for someone else', async () => {
    await assertFails(addDoc(collection(asGuest(), 'ride_requests'), newRide('guest1')));
    await assertFails(addDoc(collection(as('dave'), 'ride_requests'), newRide('dave')));
    await assertFails(addDoc(collection(as('cora'), 'ride_requests'), newRide('nina')));
  });

  it('rejects bad or extra fields', async () => {
    const bad = [
      { status: 'accepted' },
      { driverId: 'dave' },
      { vehicleClass: 'limo' },
      { fareEstimatePence: 0 },
      { fareEstimatePence: 7.5 },
      { fareEstimatePence: 100_001 },
      { pickup: '' },
      { destination: 'x'.repeat(301) },
      { pickupLat: 91 },
      { riderName: 'x'.repeat(101) },
      { createdAt: Timestamp.fromMillis(0) },
      { phone: '07700900000' },
    ];
    for (const extra of bad) {
      await assertFails(addDoc(collection(as('cora'), 'ride_requests'), newRide('cora', extra)));
    }
  });
});

describe('reading rides', () => {
  it('lets the rider and the assigned driver read their ride', async () => {
    await seedRide('r1', accepted);
    await assertSucceeds(getDoc(ride(as('cora'))));
    await assertSucceeds(getDoc(ride(as('dave'))));
    await assertFails(getDoc(ride(as('will'))));
    await assertFails(getDoc(ride(as('nina'))));
  });

  it('shows open requests to drivers only, with the queries the app runs', async () => {
    await seedRide('r1');
    const open = (db: any) => query(
      collection(db, 'ride_requests'),
      where('status', '==', 'searching'),
      where('createdAt', '>', Timestamp.fromMillis(Date.now() - 30 * 60 * 1000)),
      orderBy('createdAt', 'asc'),
      limit(30),
    );
    await assertSucceeds(getDocs(open(as('dave'))));
    await assertFails(getDocs(open(as('wes')))); // customer mode never sees the driver queue
    await assertFails(getDocs(open(as('vic')))); // worker mode, but not an approved driver yet
    await assertFails(getDocs(open(as('nina'))));
    await assertFails(getDocs(open(asGuest())));

    const mine = query(collection(as('cora'), 'ride_requests'), where('riderId', '==', 'cora'), orderBy('createdAt', 'desc'), limit(6));
    await assertSucceeds(getDocs(mine));
    const driving = query(collection(as('dave'), 'ride_requests'), where('driverId', '==', 'dave'), orderBy('createdAt', 'desc'), limit(6));
    await assertSucceeds(getDocs(driving));
    const snooping = query(collection(as('nina'), 'ride_requests'), where('riderId', '==', 'cora'));
    await assertFails(getDocs(snooping));
  });
});

describe('the rider', () => {
  it('can cancel until the trip starts', async () => {
    for (const [id, extra] of [
      ['s', {}],
      ['a', accepted],
      ['d', { ...accepted, status: 'driver_arriving' }],
    ] as const) {
      await seedRide(id, extra);
      await assertSucceeds(updateDoc(ride(as('cora'), id), { status: 'cancelled', updatedAt: serverTimestamp() }));
    }
  });

  it('cannot cancel a trip under way, nor change anything else', async () => {
    await seedRide('r1', { ...accepted, status: 'in_progress' });
    await assertFails(updateDoc(ride(as('cora')), { status: 'cancelled' }));
    await seedRide('r2');
    await assertFails(updateDoc(ride(as('cora'), 'r2'), { status: 'cancelled', fareEstimatePence: 100 }));
    await assertFails(updateDoc(ride(as('cora'), 'r2'), { status: 'completed' }));
    await assertFails(updateDoc(ride(as('nina'), 'r2'), { status: 'cancelled' }));
  });
});

describe('the driver', () => {
  it('claims an open request in their own name', async () => {
    await seedRide('r1');
    await assertFails(updateDoc(ride(as('dave')), { status: 'accepted', driverId: 'will', driverName: 'Will' }));
    await assertFails(updateDoc(ride(as('nina')), { status: 'accepted', driverId: 'nina', driverName: 'Nina' }));
    await assertSucceeds(updateDoc(ride(as('dave')), { status: 'accepted', driverId: 'dave', driverName: 'Dave', updatedAt: serverTimestamp() }));
    // Second driver loses the race.
    await assertFails(updateDoc(ride(as('will')), { status: 'accepted', driverId: 'will', driverName: 'Will' }));
  });

  it("can't take their own request or a cancelled one", async () => {
    await seedRide('own', { riderId: 'dave' });
    await assertFails(updateDoc(ride(as('dave'), 'own'), { status: 'accepted', driverId: 'dave', driverName: 'Dave' }));
    await seedRide('gone', { status: 'cancelled' });
    await assertFails(updateDoc(ride(as('dave'), 'gone'), { status: 'accepted', driverId: 'dave', driverName: 'Dave' }));
  });

  it('moves the trip on one step at a time', async () => {
    await seedRide('r1', accepted);
    await assertFails(updateDoc(ride(as('dave')), { status: 'completed' }));
    await assertFails(updateDoc(ride(as('will')), { status: 'driver_arriving' }));
    await assertSucceeds(updateDoc(ride(as('dave')), { status: 'driver_arriving', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(ride(as('dave')), { status: 'in_progress', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ride(as('dave')), { status: 'in_progress', fareEstimatePence: 9_999 }));
    await assertSucceeds(updateDoc(ride(as('dave')), { status: 'completed', updatedAt: serverTimestamp() }));
  });

  it('can hand a ride back before pickup, and another driver can take it', async () => {
    for (const status of ['accepted', 'driver_arriving']) {
      const id = `back-${status}`;
      await seedRide(id, { ...accepted, status });
      await assertSucceeds(updateDoc(ride(as('dave'), id), {
        status: 'searching', driverId: deleteField(), driverName: deleteField(), updatedAt: serverTimestamp(),
      }));
      await assertSucceeds(updateDoc(ride(as('will'), id), { status: 'accepted', driverId: 'will', driverName: 'Will' }));
    }
  });

  it('cannot hand back a trip under way, keep the driver name, or hand back for someone else', async () => {
    await seedRide('r1', { ...accepted, status: 'in_progress' });
    await assertFails(updateDoc(ride(as('dave')), { status: 'searching', driverId: deleteField(), driverName: deleteField() }));
    await seedRide('r2', accepted);
    await assertFails(updateDoc(ride(as('dave'), 'r2'), { status: 'searching', driverId: deleteField() }));
    await assertFails(updateDoc(ride(as('dave'), 'r2'), { status: 'searching' }));
    await assertFails(updateDoc(ride(as('will'), 'r2'), { status: 'searching', driverId: deleteField(), driverName: deleteField() }));
    await assertFails(updateDoc(ride(as('cora'), 'r2'), { status: 'searching', driverId: deleteField(), driverName: deleteField() }));
  });
});

it('never lets anyone delete a ride', async () => {
  await seedRide('r1', accepted);
  await assertFails(deleteDoc(ride(as('cora'))));
  await assertFails(deleteDoc(ride(as('dave'))));
});

describe('ride payment fields and diversion extra', () => {
  const paidDone = { ...accepted, status: 'completed', paymentStatus: 'paid', paidAmountPence: 710 };
  it('clients can never forge payment status or amounts', async () => {
    await seedRide('r1', accepted);
    await assertFails(updateDoc(ride(as('cora')), { paymentStatus: 'paid', paidAmountPence: 710 }));
    await assertFails(updateDoc(ride(as('dave')), { paymentStatus: 'paid', driverEarningsPence: 710 }));
    await assertFails(addDoc(collection(as('cora'), 'ride_requests'), newRide('cora', { paymentStatus: 'paid' })));
  });
  it('driver requests extra once, capped at fare and £50, only after paid completion', async () => {
    await seedRide('r1', paidDone);
    await assertFails(updateDoc(ride(as('cora')), { extraAmountPence: 500, extraReason: 'Diversion', extraStatus: 'requested' }));
    await assertFails(updateDoc(ride(as('will')), { extraAmountPence: 500, extraReason: 'Diversion', extraStatus: 'requested' }));
    await assertFails(updateDoc(ride(as('dave')), { extraAmountPence: 711, extraReason: 'Diversion', extraStatus: 'requested' }));
    await assertFails(updateDoc(ride(as('dave')), { extraAmountPence: 500, extraReason: '', extraStatus: 'requested' }));
    await assertSucceeds(updateDoc(ride(as('dave')), { extraAmountPence: 500, extraReason: 'Road closure diversion', extraStatus: 'requested', updatedAt: serverTimestamp() }));
    // Once only: no second request, and rider cannot mark it paid/declined for free.
    await assertFails(updateDoc(ride(as('dave')), { extraAmountPence: 100, extraReason: 'More', extraStatus: 'requested' }));
    await assertFails(updateDoc(ride(as('cora')), { extraStatus: 'paid_half', extraPaidAmountPence: 250 }));
    await assertFails(updateDoc(ride(as('cora')), { extraStatus: 'declined' }));
  });
  it('no extra before completion or before the base fare is paid', async () => {
    await seedRide('r1', { ...accepted, status: 'in_progress', paymentStatus: 'paid' });
    await assertFails(updateDoc(ride(as('dave')), { extraAmountPence: 500, extraReason: 'Diversion', extraStatus: 'requested' }));
    await seedRide('r2', { ...accepted, status: 'completed' });
    await assertFails(updateDoc(ride(as('dave'), 'r2'), { extraAmountPence: 500, extraReason: 'Diversion', extraStatus: 'requested' }));
  });
  it('driver cannot hand back a ride once the rider has paid', async () => {
    await seedRide('r1', { ...accepted, paymentStatus: 'paid', paidAmountPence: 710 });
    await assertFails(updateDoc(ride(as('dave')), { status: 'searching', driverId: deleteField(), driverName: deleteField() }));
  });
});
