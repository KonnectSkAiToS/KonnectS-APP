import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection, collectionGroup, doc, getDoc, getDocs, query, serverTimestamp, setDoc, Timestamp, updateDoc, where, writeBatch,
} from 'firebase/firestore';

// Shop & Drop (konnects/src/features/errands): a customer posts a shopping list; approved drivers
// see an anonymised listing and quote their own prices; the customer accepts one quote; the
// driver shops, uploads the receipt, and delivers once the payment server marks it paid.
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
const seed = (fn: (db: any) => Promise<unknown>) => env.withSecurityRulesDisabled(async (c) => { await fn(c.firestore()); });
const seedUser = (uid: string, extra: Record<string, unknown> = {}) =>
  seed((db) => setDoc(doc(db, 'users', uid), { uid, email: `${uid}@example.com`, username: uid, createdAt: Timestamp.now(), isWorker: false, ...extra }));

const store = { name: 'Tesco Camden', address: '21 Parkway, Camden, NW1 7PG', lat: 51.5376, lng: -0.1457 };
const dropoff = { name: 'Home', address: '12 High Street, Camden, NW1 7JE', lat: 51.5391, lng: -0.1426 };

const newOrder = (extra: Record<string, unknown> = {}) => ({
  buyerId: 'cora', buyerName: 'Cora', store, dropoff,
  items: [{ id: 'i1', name: 'Milk', qty: 2, note: '' }, { id: 'i2', name: 'Bread', qty: 1, note: '' }],
  itemsEstimatePence: 600, notes: '', status: 'open', createdAt: serverTimestamp(), ...extra,
});
const newListing = (extra: Record<string, unknown> = {}) => ({
  buyerId: 'cora', storeName: store.name, storeArea: 'NW1', storeLat: store.lat, storeLng: store.lng,
  dropoffArea: 'NW1', dropoffLat: 51.54, dropoffLng: -0.14, itemCount: 2, itemsEstimatePence: 600,
  status: 'open', createdAt: serverTimestamp(), ...extra,
});
const prices = { travelAllowancePence: 300, timeBlockPence: 600, timeBlocks: 2, driverCommissionPence: 0 };
const newQuote = (driverId = 'dave', extra: Record<string, unknown> = {}) => ({
  driverId, driverName: 'Dave', ...prices, note: '', status: 'offered', storeName: store.name, dropoffArea: 'NW1',
  createdAt: serverTimestamp(), ...extra,
});
// 5% of (300 + 1200 + 0) = 75
const acceptDave = { status: 'accepted', driverId: 'dave', driverName: 'Dave', quote: { ...prices, platformFeePence: 75 } };

const post = (db: any, id = 'e1', order = newOrder(), listing = newListing()) => {
  const b = writeBatch(db);
  b.set(doc(db, 'errand_orders', id), order);
  b.set(doc(db, 'errand_listings', id), listing);
  return b.commit();
};
const seedOrder = (extra: Record<string, unknown> = {}, listing: Record<string, unknown> = {}) => seed(async (db) => {
  await setDoc(doc(db, 'errand_orders', 'e1'), { ...newOrder(), createdAt: Timestamp.now(), ...extra });
  await setDoc(doc(db, 'errand_listings', 'e1'), { ...newListing(), createdAt: Timestamp.now(), ...listing });
});
const seedQuote = (driverId = 'dave', extra: Record<string, unknown> = {}) =>
  seed((db) => setDoc(doc(db, 'errand_orders', 'e1', 'errand_quotes', driverId), { ...newQuote(driverId), createdAt: Timestamp.now(), ...extra }));
const order = (db: any) => doc(db, 'errand_orders', 'e1');

const vehicle = {
  size: 'medium', type: 'car', wheels: '4', makeModel: 'Toyota Prius',
  photoUrl: 'https://example.com/car.jpg', licenceCategory: 'B',
  services: ['passenger', 'commercial'], seats: 4, loadCapacityKg: 400, loadVolumeM3: 1.5,
  maxDistanceMiles: 100, maxHours: 8, pricePerMilePence: 150,
};
beforeEach(async () => {
  await env.clearFirestore();
  await seedUser('cora');
  await seedUser('nina');
  await seedUser('dave', { isWorker: true, isWorkerMode: true, driverVerified: true, vehicle }) // approved driver, complete vehicle;
  await seedUser('vic', { isWorker: true, isWorkerMode: true }); // not approved as a driver
  await seedUser('wes', { isWorker: true, isWorkerMode: false, driverVerified: true, vehicle }); // customer mode
});

describe('posting a request', () => {
  it('a customer posts the order and its listing together', async () => {
    await assertSucceeds(post(as('cora')));
  });
  it('needs the listing in the same batch', async () => {
    await assertFails(setDoc(order(as('cora')), newOrder()));
  });
  it('guests, worker mode and other people cannot post', async () => {
    await assertFails(post(asGuest(), 'e1', newOrder({ buyerId: 'guest1' }), newListing({ buyerId: 'guest1' })));
    await assertFails(post(as('dave'), 'e1', newOrder({ buyerId: 'dave' }), newListing({ buyerId: 'dave' })));
    await assertFails(post(as('nina')));
  });
  it('the listing must not give away the exact drop-off', async () => {
    await assertFails(post(as('cora'), 'e1', newOrder(), newListing({ dropoffLat: 51.6 })));
  });
  it('the listing must match the order', async () => {
    await assertFails(post(as('cora'), 'e1', newOrder(), newListing({ itemCount: 1 })));
    await assertFails(post(as('cora'), 'e1', newOrder(), newListing({ itemsEstimatePence: 1 })));
    await assertFails(post(as('cora'), 'e1', newOrder(), newListing({ storeName: 'Lidl' })));
  });
  it('rejects bad orders', async () => {
    await assertFails(post(as('cora'), 'e1', newOrder({ status: 'paid' })));
    await assertFails(post(as('cora'), 'e1', newOrder({ items: [] })));
    await assertFails(post(as('cora'), 'e1', newOrder({ itemsEstimatePence: 50001 })));
    await assertFails(post(as('cora'), 'e1', newOrder({ store: { ...store, lat: 40.4 } }))); // not the UK
    await assertFails(post(as('cora'), 'e1', newOrder({ payment: { status: 'paid' } })));
  });
});

describe('reading', () => {
  beforeEach(() => seedOrder());
  it('the order is private to the buyer (no driver yet)', async () => {
    await assertSucceeds(getDoc(order(as('cora'))));
    await assertFails(getDoc(order(as('dave'))));
    await assertFails(getDoc(order(as('nina'))));
  });
  it('approved drivers in worker mode see open listings', async () => {
    const open = (uid: string) => getDocs(query(collection(as(uid), 'errand_listings'), where('status', '==', 'open')));
    await assertSucceeds(open('dave'));
    await assertFails(open('vic'));
    await assertFails(open('wes'));
    await assertFails(open('nina'));
  });
  it('closed listings are hidden from drivers', async () => {
    await seedOrder({}, { status: 'closed' });
    await assertFails(getDoc(doc(as('dave'), 'errand_listings', 'e1')));
    await assertSucceeds(getDoc(doc(as('cora'), 'errand_listings', 'e1')));
  });
});

describe('quotes', () => {
  beforeEach(() => seedOrder());
  const quoteRef = (db: any, uid = 'dave') => doc(db, 'errand_orders', 'e1', 'errand_quotes', uid);

  it('an approved driver quotes, including a £0 commission', async () => {
    await assertSucceeds(setDoc(quoteRef(as('dave')), newQuote()));
  });
  it('unapproved drivers, customer mode and other uids cannot quote', async () => {
    await assertFails(setDoc(quoteRef(as('vic'), 'vic'), newQuote('vic')));
    await assertFails(setDoc(quoteRef(as('wes'), 'wes'), newQuote('wes')));
    await assertFails(setDoc(quoteRef(as('dave'), 'vic'), newQuote('vic')));
  });
  it('prices are capped', async () => {
    await assertFails(setDoc(quoteRef(as('dave')), newQuote('dave', { travelAllowancePence: 5001 })));
    await assertFails(setDoc(quoteRef(as('dave')), newQuote('dave', { timeBlocks: 0 })));
    await assertFails(setDoc(quoteRef(as('dave')), newQuote('dave', { driverCommissionPence: -1 })));
    await assertFails(setDoc(quoteRef(as('dave')), newQuote('dave', { timeBlockPence: 1.5 })));
  });
  it('no quotes once the listing closes', async () => {
    await seedOrder({}, { status: 'closed' });
    await assertFails(setDoc(quoteRef(as('dave')), newQuote()));
  });
  it('the buyer and the driver read the quote, nobody else', async () => {
    await seedQuote();
    await assertSucceeds(getDocs(collection(as('cora'), 'errand_orders', 'e1', 'errand_quotes')));
    await assertSucceeds(getDoc(quoteRef(as('dave'))));
    await assertFails(getDoc(quoteRef(as('nina'))));
    await assertSucceeds(getDocs(query(collectionGroup(as('dave'), 'errand_quotes'), where('driverId', '==', 'dave'))));
    await assertFails(getDocs(query(collectionGroup(as('nina'), 'errand_quotes'), where('driverId', '==', 'dave'))));
  });
  it('the driver changes or withdraws their own quote while open', async () => {
    await seedQuote();
    await assertSucceeds(updateDoc(quoteRef(as('dave')), { driverCommissionPence: 150, updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(quoteRef(as('dave')), { status: 'withdrawn', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(quoteRef(as('dave')), { driverName: 'Someone else' }));
  });
});

describe('accepting a quote', () => {
  beforeEach(async () => { await seedOrder(); await seedQuote(); });

  it('copies the quote and the 5% fee exactly', async () => {
    await assertSucceeds(updateDoc(order(as('cora')), { ...acceptDave, updatedAt: serverTimestamp() }));
  });
  it('cannot change the prices or the fee', async () => {
    await assertFails(updateDoc(order(as('cora')), { ...acceptDave, quote: { ...acceptDave.quote, platformFeePence: 0 } }));
    await assertFails(updateDoc(order(as('cora')), { ...acceptDave, quote: { ...acceptDave.quote, travelAllowancePence: 0, platformFeePence: 60 } }));
  });
  it('needs a live quote from that driver', async () => {
    await assertFails(updateDoc(order(as('cora')), { ...acceptDave, driverId: 'vic' }));
    await seedQuote('dave', { status: 'withdrawn' });
    await assertFails(updateDoc(order(as('cora')), acceptDave));
  });
  it('only the buyer accepts', async () => {
    await assertFails(updateDoc(order(as('dave')), acceptDave));
  });
  it('the buyer closes the listing', async () => {
    await assertSucceeds(updateDoc(doc(as('cora'), 'errand_listings', 'e1'), { status: 'closed' }));
    await assertFails(updateDoc(doc(as('dave'), 'errand_listings', 'e1'), { status: 'closed' }));
    await assertFails(updateDoc(doc(as('cora'), 'errand_listings', 'e1'), { status: 'open', itemCount: 9 }));
  });
});

describe('the job', () => {
  const at = (status: string, extra: Record<string, unknown> = {}) => seedOrder({ ...acceptDave, status, ...extra }, { status: 'closed' });

  it('the assigned driver reads the order', async () => {
    await at('accepted');
    await assertSucceeds(getDoc(order(as('dave'))));
  });
  it('shop, tick items, upload the receipt', async () => {
    await at('accepted');
    await assertSucceeds(updateDoc(order(as('dave')), { status: 'shopping', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(order(as('dave')), { picked: { i1: true }, updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(order(as('dave')), {
      status: 'awaiting_payment', itemsTotalPence: 645, receipts: ['errand_receipts/dave/e1/abcdefghijklmnopqrstu.jpg'], updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(order(as('dave')), { itemsTotalPence: 640, updatedAt: serverTimestamp() }));
  });
  it('a receipt is required, and totals are capped', async () => {
    await at('shopping');
    await assertFails(updateDoc(order(as('dave')), { status: 'awaiting_payment', itemsTotalPence: 645, receipts: [] }));
    await assertFails(updateDoc(order(as('dave')), { status: 'awaiting_payment', itemsTotalPence: 50001, receipts: ['x'] }));
  });
  it('nobody but the server marks it paid', async () => {
    await at('awaiting_payment', { itemsTotalPence: 645, receipts: ['x'] });
    await assertFails(updateDoc(order(as('dave')), { status: 'paid' }));
    await assertFails(updateDoc(order(as('cora')), { status: 'paid' }));
    await assertFails(updateDoc(order(as('cora')), { payment: { status: 'paid', totalPence: 1 } }));
    await assertFails(updateDoc(order(as('dave')), { status: 'delivered' }));
  });
  it('delivered after payment', async () => {
    await at('paid', { itemsTotalPence: 645, receipts: ['x'] });
    await assertSucceeds(updateDoc(order(as('dave')), { status: 'delivered', updatedAt: serverTimestamp() }));
  });
  it('other drivers cannot touch it', async () => {
    await at('accepted');
    await assertFails(getDoc(order(as('vic'))));
    await assertFails(updateDoc(order(as('vic')), { status: 'shopping' }));
  });
  it('cancelling: buyer before shopping, driver only before shopping', async () => {
    await at('accepted');
    await assertSucceeds(updateDoc(order(as('dave')), { status: 'cancelled', cancelledBy: 'driver', updatedAt: serverTimestamp() }));
    await at('shopping');
    await assertFails(updateDoc(order(as('cora')), { status: 'cancelled', cancelledBy: 'buyer' }));
    await assertFails(updateDoc(order(as('dave')), { status: 'cancelled', cancelledBy: 'driver' }));
    await at('open');
    await assertSucceeds(updateDoc(order(as('cora')), { status: 'cancelled', cancelledBy: 'buyer', updatedAt: serverTimestamp() }));
  });
  it('nothing is ever deleted', async () => {
    await at('accepted');
    const { deleteDoc } = await import('firebase/firestore');
    await assertFails(deleteDoc(order(as('cora'))));
  });
});
