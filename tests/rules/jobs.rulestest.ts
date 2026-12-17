import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  addDoc, collection, deleteDoc, deleteField, doc, getDoc, getDocs, orderBy, query, serverTimestamp,
  setDoc, Timestamp, updateDoc, where,
} from 'firebase/firestore';
import { validItem } from './portfolioFixtures';

// Verified jobs (docs/SHOWCASE_SPEC.md, phase 3):
// - finishing a job takes both sides: the worker marks it done, the customer confirms;
// - only the customer of a completed booking may review that worker, once;
// - a worker may post photos of a completed booking, which go live only when
//   that booking's customer approves them, and the customer can remove them later.
// Run with: npm run test:rules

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

/** A booking between customer cora and worker wanda, in the given state. Pass a field as null to leave it out. */
const seedBooking = (id: string, status: string, extra: Record<string, unknown> = {}) => {
  const data: Record<string, unknown> = {
    customerId: 'cora', workerId: 'wanda', serviceType: 'Plumbing', description: 'New kitchen tap',
    status, createdAt: Timestamp.now(),
    ...(status === 'work_done' ? { workDoneAt: Timestamp.now() } : {}),
    ...(status === 'completed' ? { completedAt: Timestamp.now() } : {}),
    ...extra,
  };
  for (const key of Object.keys(data)) if (data[key] === null) delete data[key];
  return seed((db) => setDoc(doc(db, 'bookings', id), data));
};

const booking = (db: any, id: string) => doc(db, 'bookings', id);

beforeEach(async () => {
  await env.clearFirestore();
  await seedUser('cora'); // customer
  await seedUser('dan'); // another customer
  await seedUser('wanda', { isWorker: true, isWorkerMode: true });
  await seedUser('will', { isWorker: true, isWorkerMode: true });
});

describe('finishing a job', () => {
  it('lets the assigned worker mark an accepted job as done', async () => {
    await seedBooking('b1', 'accepted');
    await assertSucceeds(updateDoc(booking(as('wanda'), 'b1'), { status: 'work_done', workDoneAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  });

  it('needs the server time, an accepted job and the assigned worker', async () => {
    await seedBooking('b1', 'accepted');
    await seedBooking('b2', 'pending', { workerId: null });
    await assertFails(updateDoc(booking(as('wanda'), 'b1'), { status: 'work_done', workDoneAt: Timestamp.fromMillis(Date.now() - 86400000) }));
    await assertFails(updateDoc(booking(as('will'), 'b1'), { status: 'work_done', workDoneAt: serverTimestamp() }));
    await assertFails(updateDoc(booking(as('cora'), 'b1'), { status: 'work_done', workDoneAt: serverTimestamp() }));
    await assertFails(updateDoc(booking(as('wanda'), 'b2'), { status: 'work_done', workDoneAt: serverTimestamp() }));
  });

  it('never lets the worker complete a job alone', async () => {
    await seedBooking('b1', 'accepted');
    await seedBooking('b2', 'work_done');
    await assertFails(updateDoc(booking(as('wanda'), 'b1'), { status: 'completed' }));
    await assertFails(updateDoc(booking(as('wanda'), 'b2'), { status: 'completed', completedAt: serverTimestamp() }));
  });

  it('lets the customer confirm a job the worker marked done', async () => {
    await seedBooking('b1', 'work_done');
    await assertSucceeds(updateDoc(booking(as('cora'), 'b1'), { status: 'completed', completedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  });

  it('only lets the customer confirm after the worker marked it done, at the server time', async () => {
    await seedBooking('b1', 'accepted');
    await seedBooking('b2', 'work_done');
    await seedBooking('b3', 'pending', { workerId: null });
    await assertFails(updateDoc(booking(as('cora'), 'b1'), { status: 'completed', completedAt: serverTimestamp() }));
    await assertFails(updateDoc(booking(as('cora'), 'b3'), { status: 'completed' }));
    await assertFails(updateDoc(booking(as('cora'), 'b2'), { status: 'completed', completedAt: Timestamp.fromMillis(Date.now() - 86400000) }));
    await assertFails(updateDoc(booking(as('dan'), 'b2'), { status: 'completed', completedAt: serverTimestamp() }));
  });

  it('lets either side say it is not finished yet', async () => {
    await seedBooking('b1', 'work_done');
    await seedBooking('b2', 'work_done');
    await assertSucceeds(updateDoc(booking(as('cora'), 'b1'), { status: 'accepted', workDoneAt: deleteField(), updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(booking(as('wanda'), 'b2'), { status: 'accepted', workDoneAt: deleteField(), updatedAt: serverTimestamp() }));
    await seedBooking('b3', 'work_done');
    await assertFails(updateDoc(booking(as('dan'), 'b3'), { status: 'accepted', workDoneAt: deleteField() }));
  });

  it('freezes the price and status while waiting for the customer, and after completion', async () => {
    await seedBooking('b1', 'work_done');
    await seedBooking('b2', 'completed');
    await assertFails(updateDoc(booking(as('wanda'), 'b1'), { suggestedPrice: 900 }));
    await assertFails(updateDoc(booking(as('cora'), 'b1'), { status: 'cancelled' }));
    await assertFails(updateDoc(booking(as('wanda'), 'b2'), { status: 'accepted' }));
    await assertFails(updateDoc(booking(as('wanda'), 'b2'), { suggestedPrice: 900 }));
    await assertFails(updateDoc(booking(as('cora'), 'b2'), { status: 'cancelled' }));
    await assertFails(updateDoc(booking(as('cora'), 'b2'), { description: 'changed' }));
  });

  it('stops a booking being created finished or with a worker already on it', async () => {
    const base = { customerId: 'cora', serviceType: 'Plumbing', createdAt: serverTimestamp() };
    await assertSucceeds(addDoc(collection(as('cora'), 'bookings'), { ...base, status: 'pending' }));
    await assertFails(addDoc(collection(as('cora'), 'bookings'), { ...base, status: 'completed' }));
    await assertFails(addDoc(collection(as('cora'), 'bookings'), { ...base, status: 'work_done' }));
    await assertFails(addDoc(collection(as('cora'), 'bookings'), { ...base, status: 'accepted' }));
    await assertFails(addDoc(collection(as('cora'), 'bookings'), { ...base, status: 'pending', workerId: 'wanda' }));
    await assertFails(addDoc(collection(as('cora'), 'bookings'), { ...base, status: 'pending', completedAt: serverTimestamp() }));
  });

  it('lets the customer rebook a job as a new open booking (Profile > Rebook)', async () => {
    await assertSucceeds(addDoc(collection(as('cora'), 'bookings'), {
      customerId: 'cora', serviceType: 'Plumbing', description: 'New kitchen tap (Repeat Booking / Re-booked)',
      price: 40, status: 'pending', autoRenew: false, customerName: 'cora',
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
  });

  it('lets the customer switch auto-renew on a finished job, and nothing else with it', async () => {
    await seedBooking('b1', 'completed');
    await seedBooking('b2', 'work_done');
    await assertSucceeds(updateDoc(booking(as('cora'), 'b1'), { autoRenew: true, updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(booking(as('cora'), 'b2'), { autoRenew: true, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(booking(as('cora'), 'b1'), { autoRenew: 'yes', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(booking(as('cora'), 'b1'), { autoRenew: false, suggestedPrice: 1, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(booking(as('wanda'), 'b1'), { autoRenew: true, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(booking(as('dan'), 'b1'), { autoRenew: true, updatedAt: serverTimestamp() }));
  });

  it('stops a worker taking their own job (which would let them confirm and review themselves)', async () => {
    await seed((db) => setDoc(doc(db, 'bookings', 'own'), {
      customerId: 'wanda', serviceType: 'Plumbing', status: 'pending', createdAt: Timestamp.now(),
    }));
    await assertFails(updateDoc(booking(as('wanda'), 'own'), { workerId: 'wanda', status: 'accepted', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(booking(as('will'), 'own'), { workerId: 'will', status: 'accepted', updatedAt: serverTimestamp() }));
  });

  it("lets the worker list their own jobs the way the app asks", async () => {
    await seedBooking('b1', 'accepted');
    await seedBooking('b2', 'completed');
    await assertSucceeds(getDocs(query(collection(as('wanda'), 'bookings'),
      where('workerId', '==', 'wanda'), where('status', 'in', ['accepted', 'work_done']), orderBy('createdAt', 'desc'))));
    await assertSucceeds(getDocs(query(collection(as('wanda'), 'bookings'),
      where('workerId', '==', 'wanda'), where('status', '==', 'completed'), orderBy('createdAt', 'desc'))));
  });
});

describe('worker reviews', () => {
  const review = (bookingId: string, extra: Record<string, unknown> = {}) => ({
    userId: 'cora', providerId: 'wanda', bookingId, reviewerName: 'Cora', rating: 5, comment: 'Quick and tidy.',
    createdAt: serverTimestamp(), ...extra,
  });

  it("lets the customer review the worker of a completed job, once", async () => {
    await seedBooking('b1', 'completed');
    await assertSucceeds(setDoc(doc(as('cora'), 'reviews', 'b1'), review('b1')));
    await assertFails(setDoc(doc(as('cora'), 'reviews', 'b1'), review('b1', { rating: 1 })));
  });

  it('allows a rating without a comment', async () => {
    await seedBooking('b1', 'completed');
    await assertSucceeds(setDoc(doc(as('cora'), 'reviews', 'b1'), review('b1', { comment: '' })));
  });

  it('refuses a review before the customer confirmed the job', async () => {
    await seedBooking('b1', 'work_done');
    await seedBooking('b2', 'accepted');
    await assertFails(setDoc(doc(as('cora'), 'reviews', 'b1'), review('b1')));
    await assertFails(setDoc(doc(as('cora'), 'reviews', 'b2'), review('b2')));
  });

  it("refuses reviews from anyone but the job's customer, or about anyone but its worker", async () => {
    await seedBooking('b1', 'completed');
    await assertFails(setDoc(doc(as('dan'), 'reviews', 'b1'), review('b1', { userId: 'dan' })));
    await assertFails(setDoc(doc(as('cora'), 'reviews', 'b1'), review('b1', { providerId: 'will' })));
    await assertFails(setDoc(doc(as('wanda'), 'reviews', 'b1'), review('b1', { userId: 'wanda' })));
  });

  it('needs the review ID to be the booking ID, and no invented fields', async () => {
    await seedBooking('b1', 'completed');
    await assertFails(setDoc(doc(as('cora'), 'reviews', 'other'), review('b1')));
    await assertFails(addDoc(collection(as('cora'), 'reviews'), review('b1')));
    await assertFails(setDoc(doc(as('cora'), 'reviews', 'b1'), review('b1', { isVerified: true })));
    await assertFails(setDoc(doc(as('cora'), 'reviews', 'b1'), review('b1', { rating: 4.5 })));
    await assertFails(setDoc(doc(as('cora'), 'reviews', 'b1'), review('b1', { reviewerName: 'x'.repeat(41) })));
    await assertFails(setDoc(doc(as('cora'), 'reviews', 'missing'), review('missing')));
  });

  it('blocks guests and edits', async () => {
    await seedBooking('b1', 'completed');
    await assertFails(setDoc(doc(asGuest(), 'reviews', 'b1'), review('b1', { userId: 'guest1' })));
    await seed((db) => setDoc(doc(db, 'reviews', 'b1'), { ...review('b1'), createdAt: Timestamp.now() }));
    await assertFails(updateDoc(doc(as('cora'), 'reviews', 'b1'), { rating: 1 }));
    await assertFails(deleteDoc(doc(as('cora'), 'reviews', 'b1')));
  });

  it("lets anyone signed in read a worker's reviews", async () => {
    await seed((db) => setDoc(doc(db, 'reviews', 'b1'), { ...review('b1'), createdAt: Timestamp.now() }));
    await assertSucceeds(getDoc(doc(asGuest(), 'reviews', 'b1')));
    await assertSucceeds(getDocs(query(collection(as('dan'), 'reviews'), where('providerId', '==', 'wanda'))));
  });
});

describe('verified job photos', () => {
  /** What the app writes for a "This was a KonnectS job" item: its ID is the booking ID. */
  const jobItem = (bookingId: string, extra: Record<string, unknown> = {}) =>
    validItem('wanda', bookingId, { bookingId, customerId: 'cora', status: 'pending_consent', ...extra });
  const item = (db: any, id: string) => doc(db, 'portfolio_items', id);
  const seedItem = (id: string, data: Record<string, unknown>) =>
    seed((db) => setDoc(doc(db, 'portfolio_items', id), { ...data, createdAt: Timestamp.now() }));

  it('lets the worker post photos of a completed job for the customer to approve', async () => {
    await seedBooking('b1', 'completed');
    await assertSucceeds(setDoc(item(as('wanda'), 'b1'), jobItem('b1')));
  });

  it('never lets a job item go live without the customer', async () => {
    await seedBooking('b1', 'completed');
    await assertFails(setDoc(item(as('wanda'), 'b1'), jobItem('b1', { status: 'live' })));
  });

  it('needs a booking the customer confirmed, done by this worker, for this customer', async () => {
    await seedBooking('b1', 'work_done');
    await seedBooking('b2', 'completed', { workerId: 'will' });
    await seedBooking('b3', 'completed');
    await assertFails(setDoc(item(as('wanda'), 'b1'), jobItem('b1')));
    await assertFails(setDoc(item(as('wanda'), 'b2'), jobItem('b2')));
    await assertFails(setDoc(item(as('wanda'), 'b3'), jobItem('b3', { customerId: 'dan' })));
    await assertFails(setDoc(item(as('wanda'), 'nope'), jobItem('nope')));
  });

  it('allows one item per job: the item ID must be the booking ID', async () => {
    await seedBooking('b1', 'completed');
    await assertFails(setDoc(item(as('wanda'), 'x1'), validItem('wanda', 'x1', { bookingId: 'b1', customerId: 'cora', status: 'pending_consent' })));
  });

  it('rejects half a link or naming yourself as the customer', async () => {
    await seedBooking('b1', 'completed');
    await assertFails(setDoc(item(as('wanda'), 'b1'), validItem('wanda', 'b1', { customerId: 'cora', status: 'pending_consent' })));
    await assertFails(setDoc(item(as('wanda'), 'b1'), validItem('wanda', 'b1', { bookingId: 'b1', status: 'pending_consent' })));
    await assertFails(setDoc(item(as('wanda'), 'p1'), validItem('wanda', 'p1', { status: 'pending_consent' })));
  });

  it('shows a waiting item to the worker and the customer only', async () => {
    await seedItem('b1', jobItem('b1'));
    await assertSucceeds(getDoc(item(as('wanda'), 'b1')));
    await assertSucceeds(getDoc(item(as('cora'), 'b1')));
    await assertFails(getDoc(item(as('dan'), 'b1')));
    await assertFails(getDoc(item(asGuest(), 'b1')));
  });

  it("lets the customer list the items about their jobs the way the app asks", async () => {
    await seedItem('b1', jobItem('b1'));
    await assertSucceeds(getDocs(query(collection(as('cora'), 'portfolio_items'), where('customerId', '==', 'cora'), orderBy('createdAt', 'desc'))));
    await assertSucceeds(getDocs(query(collection(as('cora'), 'portfolio_items'), where('customerId', '==', 'cora'), where('status', '==', 'pending_consent'))));
    await assertFails(getDocs(query(collection(as('dan'), 'portfolio_items'), where('customerId', '==', 'cora'))));
  });

  it('lets the customer approve or decline', async () => {
    await seedItem('b1', jobItem('b1'));
    await seedItem('b2', jobItem('b2'));
    await assertSucceeds(updateDoc(item(as('cora'), 'b1'), { status: 'live', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(item(as('cora'), 'b2'), { status: 'declined_by_customer', updatedAt: serverTimestamp() }));
  });

  it('lets the customer remove an approved item later, and that is final', async () => {
    await seedItem('b1', jobItem('b1', { status: 'live' }));
    await assertSucceeds(updateDoc(item(as('cora'), 'b1'), { status: 'removed_by_customer', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(item(as('cora'), 'b1'), { status: 'live', updatedAt: serverTimestamp() }));
  });

  it('allows the customer to change the status only', async () => {
    await seedItem('b1', jobItem('b1'));
    await assertFails(updateDoc(item(as('cora'), 'b1'), { status: 'live', title: 'Mine now', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(item(as('cora'), 'b1'), { status: 'hidden', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(item(as('cora'), 'b1'), { status: 'live' }));
  });

  it('stops the worker or anyone else approving', async () => {
    await seedItem('b1', jobItem('b1'));
    await assertFails(updateDoc(item(as('wanda'), 'b1'), { status: 'live', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(item(as('dan'), 'b1'), { status: 'live', updatedAt: serverTimestamp() }));
  });

  it('lets the worker fix the text until the customer approves, not after', async () => {
    const edit = { title: 'Kitchen tap swap', updatedAt: serverTimestamp() };
    await seedItem('b1', jobItem('b1'));
    await seedItem('b2', jobItem('b2', { status: 'live' }));
    await seedItem('b3', jobItem('b3', { status: 'declined_by_customer' }));
    await assertSucceeds(updateDoc(item(as('wanda'), 'b1'), edit));
    await assertFails(updateDoc(item(as('wanda'), 'b2'), edit));
    await assertFails(updateDoc(item(as('wanda'), 'b3'), edit));
  });

  it('stops the worker moving an item to another customer or booking', async () => {
    await seedItem('b1', jobItem('b1'));
    await assertFails(updateDoc(item(as('wanda'), 'b1'), { customerId: 'dan', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(item(as('wanda'), 'b1'), { bookingId: deleteField(), customerId: deleteField(), updatedAt: serverTimestamp() }));
  });

  it('still lets the worker edit their own self-posted work and delete any of their items', async () => {
    await seed((db) => setDoc(doc(db, 'portfolio_items', 'p1'), { ...validItem('wanda', 'p1'), createdAt: Timestamp.now() }));
    await seedItem('b1', jobItem('b1', { status: 'removed_by_customer', photos: [] }));
    await assertSucceeds(updateDoc(item(as('wanda'), 'p1'), { title: 'Edited', updatedAt: serverTimestamp() }));
    await assertSucceeds(deleteDoc(item(as('wanda'), 'b1')));
  });

  it('includes approved job items in the public nearby query', async () => {
    await seedItem('b1', jobItem('b1', { status: 'live' }));
    await assertSucceeds(getDocs(query(collection(asGuest(), 'portfolio_items'), where('status', '==', 'live'), where('geo4', 'in', ['gcpu']))));
    await assertSucceeds(getDoc(item(as('dan'), 'b1')));
  });
});
