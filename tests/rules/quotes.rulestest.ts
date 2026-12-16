import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  addDoc, collection, deleteField, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp,
  setDoc, Timestamp, updateDoc, where,
} from 'firebase/firestore';
import { validItem } from './portfolioFixtures';

// Direct quote requests from Showcase (docs/SHOWCASE_SPEC.md, phase 2):
// a customer asks one worker for a quote; only that worker may accept,
// counter or decline before it expires; the customer may cancel, accept a
// counter-offer, or repost a declined/unanswered request to the job board.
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

const HOUR = 60 * 60 * 1000;
const in48h = () => Timestamp.fromMillis(Date.now() + 48 * HOUR);

/** What the app sends when a customer asks a worker for a quote. */
const newRequest = (customerId: string, workerId: string, extra: Record<string, unknown> = {}) => ({
  customerId,
  serviceType: 'Plumbing',
  trade: 'plumbing',
  status: 'requested',
  description: 'Leaking kitchen tap, needs a new cartridge.',
  requestedWorkerId: workerId,
  origin: 'showcase',
  outcode: 'SW11',
  timing: 'week',
  requestExpiresAt: in48h(),
  createdAt: serverTimestamp(),
  ...extra,
});

/** A request already stored, as the rules would have accepted it. */
const seedRequest = (id: string, workerId = 'wanda', extra: Record<string, unknown> = {}) =>
  seed((db) => setDoc(doc(db, 'bookings', id), {
    ...newRequest('cora', workerId), createdAt: Timestamp.now(), ...extra,
  }));

const ref = (db: any, id: string) => doc(db, 'bookings', id);

beforeEach(async () => {
  await env.clearFirestore();
  await seedUser('cora'); // customer
  await seedUser('dan'); // another customer, not a worker
  await seedUser('wanda', { isWorker: true, isWorkerMode: true });
  await seedUser('will', { isWorker: true, isWorkerMode: true });
  await seedUser('wes', { isWorker: true, isWorkerMode: false }); // worker currently in customer mode
  await seed((db) => setDoc(doc(db, 'portfolio_items', 'p1'), { ...validItem('wanda', 'p1'), createdAt: Timestamp.now() }));
  await seed((db) => setDoc(doc(db, 'portfolio_items', 'p2'), { ...validItem('will', 'p2'), createdAt: Timestamp.now() }));
});

describe('creating a quote request', () => {
  it('lets a customer ask a worker, with or without the portfolio item it came from', async () => {
    await assertSucceeds(addDoc(collection(as('cora'), 'bookings'), newRequest('cora', 'wanda', { sourceItemId: 'p1' })));
    await assertSucceeds(addDoc(collection(as('cora'), 'bookings'), newRequest('cora', 'wanda', { suggestedPrice: 120 })));
  });

  it('only allows asking a worker, never yourself or a customer', async () => {
    await assertFails(addDoc(collection(as('cora'), 'bookings'), newRequest('cora', 'dan')));
    await assertFails(addDoc(collection(as('wes'), 'bookings'), newRequest('wes', 'wes')));
    await assertFails(addDoc(collection(as('cora'), 'bookings'), newRequest('cora', 'nobody')));
  });

  it("rejects linking another worker's portfolio item", async () => {
    await assertFails(addDoc(collection(as('cora'), 'bookings'), newRequest('cora', 'wanda', { sourceItemId: 'p2' })));
    await assertFails(addDoc(collection(as('cora'), 'bookings'), newRequest('cora', 'wanda', { sourceItemId: 'missing' })));
  });

  it('needs a 48-hour expiry', async () => {
    await assertFails(addDoc(collection(as('cora'), 'bookings'), newRequest('cora', 'wanda', { requestExpiresAt: Timestamp.fromMillis(Date.now() + HOUR) })));
    await assertFails(addDoc(collection(as('cora'), 'bookings'), newRequest('cora', 'wanda', { requestExpiresAt: Timestamp.fromMillis(Date.now() + 7 * 24 * HOUR) })));
  });

  it('rejects bad or extra fields', async () => {
    const bad = [
      { description: 'Too short' },
      { description: 'x'.repeat(1001) },
      { timing: 'yesterday' },
      { outcode: 'SW11 1AA' },
      { trade: 'astrology' },
      { suggestedPrice: -5 },
      { workerId: 'wanda' }, // cannot pre-assign
      { address: '12 Lavender Hill' }, // only the district is shared
      { origin: 'elsewhere' },
    ];
    for (const extra of bad) {
      await assertFails(addDoc(collection(as('cora'), 'bookings'), newRequest('cora', 'wanda', extra)));
    }
  });

  it('keeps open jobs and direct requests apart', async () => {
    const { requestedWorkerId: _drop, ...noWorker } = newRequest('cora', 'wanda');
    await assertFails(addDoc(collection(as('cora'), 'bookings'), noWorker));
    await assertFails(addDoc(collection(as('cora'), 'bookings'), newRequest('cora', 'wanda', { status: 'pending' })));
    await assertFails(addDoc(collection(as('cora'), 'bookings'), newRequest('cora', 'wanda', { status: 'declined' })));
  });

  it('blocks worker mode, guests and requests on behalf of others', async () => {
    await assertFails(addDoc(collection(as('will'), 'bookings'), newRequest('will', 'wanda')));
    await assertFails(addDoc(collection(asGuest(), 'bookings'), newRequest('guest1', 'wanda')));
    await assertFails(addDoc(collection(as('dan'), 'bookings'), newRequest('cora', 'wanda')));
  });
});

describe('who can see a request', () => {
  beforeEach(async () => { await seedRequest('q1'); });

  it('shows it to the customer and the requested worker only', async () => {
    await assertSucceeds(getDoc(ref(as('cora'), 'q1')));
    await assertSucceeds(getDoc(ref(as('wanda'), 'q1')));
    await assertFails(getDoc(ref(as('will'), 'q1')));
    await assertFails(getDoc(ref(as('dan'), 'q1')));
  });

  it("still lets workers load the job board, without other workers' requests", async () => {
    await seed((db) => setDoc(doc(db, 'bookings', 'open1'), { customerId: 'dan', serviceType: 'cleaning', status: 'pending', createdAt: Timestamp.now() }));
    await assertSucceeds(getDocs(query(collection(as('will'), 'bookings'), where('status', 'in', ['pending', 'accepted']))));
  });

  it('lets a worker list the requests sent to them (the dashboard query)', async () => {
    await assertSucceeds(getDocs(query(collection(as('wanda'), 'bookings'),
      where('requestedWorkerId', '==', 'wanda'), where('status', 'in', ['requested', 'negotiating']), orderBy('createdAt', 'desc'), limit(50))));
    await assertFails(getDocs(query(collection(as('will'), 'bookings'), where('requestedWorkerId', '==', 'wanda'))));
  });
});

describe('the customer queries the app runs', () => {
  beforeEach(async () => { await seedRequest('q1'); });

  it('lists their own Showcase requests and checks for a waiting one', async () => {
    await assertSucceeds(getDocs(query(collection(as('cora'), 'bookings'), where('customerId', '==', 'cora'), where('origin', '==', 'showcase'), limit(100))));
    await assertSucceeds(getDocs(query(collection(as('cora'), 'bookings'),
      where('customerId', '==', 'cora'), where('requestedWorkerId', '==', 'wanda'), where('status', '==', 'requested'), limit(5))));
    await assertFails(getDocs(query(collection(as('dan'), 'bookings'), where('customerId', '==', 'cora'), where('origin', '==', 'showcase'))));
  });
});

describe('the requested worker', () => {
  beforeEach(async () => { await seedRequest('q1'); });

  it('can accept as themselves', async () => {
    await assertSucceeds(updateDoc(ref(as('wanda'), 'q1'), { workerId: 'wanda', status: 'accepted', updatedAt: serverTimestamp() }));
  });

  it('can counter with a price, and must give one', async () => {
    await assertFails(updateDoc(ref(as('wanda'), 'q1'), { workerId: 'wanda', status: 'negotiating', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(ref(as('wanda'), 'q1'), {
      workerId: 'wanda', status: 'negotiating', suggestedPrice: 140, estimatedCompletionTime: '2 hours', updatedAt: serverTimestamp(),
    }));
  });

  it('can decline with an optional reason', async () => {
    await assertSucceeds(updateDoc(ref(as('wanda'), 'q1'), { status: 'declined', declineReason: 'Fully booked this week.', updatedAt: serverTimestamp() }));
  });

  it('cannot accept for someone else or change other fields', async () => {
    await assertFails(updateDoc(ref(as('wanda'), 'q1'), { workerId: 'will', status: 'accepted', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref(as('wanda'), 'q1'), { workerId: 'wanda', status: 'accepted', description: 'changed', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref(as('wanda'), 'q1'), { workerId: 'wanda', status: 'completed', updatedAt: serverTimestamp() }));
  });

  it('must be in worker mode to accept, but can decline from customer mode', async () => {
    await seedRequest('q2', 'wes');
    await assertFails(updateDoc(ref(as('wes'), 'q2'), { workerId: 'wes', status: 'accepted', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(ref(as('wes'), 'q2'), { status: 'declined', updatedAt: serverTimestamp() }));
  });

  it('cannot accept once the request has expired', async () => {
    await seedRequest('old', 'wanda', { requestExpiresAt: Timestamp.fromMillis(Date.now() - HOUR) });
    await assertFails(updateDoc(ref(as('wanda'), 'old'), { workerId: 'wanda', status: 'accepted', updatedAt: serverTimestamp() }));
  });
});

describe('other workers', () => {
  beforeEach(async () => { await seedRequest('q1'); });

  it('cannot accept, counter or decline a request sent to someone else', async () => {
    await assertFails(updateDoc(ref(as('will'), 'q1'), { workerId: 'will', status: 'accepted', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref(as('will'), 'q1'), { workerId: 'will', status: 'negotiating', suggestedPrice: 1, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref(as('will'), 'q1'), { status: 'declined', updatedAt: serverTimestamp() }));
  });
});

describe('the customer', () => {
  it('can cancel a waiting request', async () => {
    await seedRequest('q1');
    await assertSucceeds(updateDoc(ref(as('cora'), 'q1'), { status: 'cancelled', updatedAt: serverTimestamp() }));
  });

  it('cannot fake an acceptance, change the worker or edit a waiting request', async () => {
    await seedRequest('q1');
    await assertFails(updateDoc(ref(as('cora'), 'q1'), { status: 'accepted', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref(as('cora'), 'q1'), { requestedWorkerId: 'will', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref(as('cora'), 'q1'), { description: 'Actually a whole new kitchen please', updatedAt: serverTimestamp() }));
  });

  it('can repost a declined request to the open job board, where any worker can take it', async () => {
    await seedRequest('q1', 'wanda', { status: 'declined', declineReason: 'Busy' });
    await assertSucceeds(updateDoc(ref(as('cora'), 'q1'), {
      status: 'pending', requestedWorkerId: deleteField(), requestExpiresAt: deleteField(), declineReason: deleteField(), updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(getDoc(ref(as('will'), 'q1')));
    await assertSucceeds(updateDoc(ref(as('will'), 'q1'), { workerId: 'will', status: 'accepted', updatedAt: serverTimestamp() }));
  });

  it('can repost an unanswered request only after it expires', async () => {
    const repost = { status: 'pending', requestedWorkerId: deleteField(), requestExpiresAt: deleteField(), updatedAt: serverTimestamp() };
    await seedRequest('fresh');
    await assertFails(updateDoc(ref(as('cora'), 'fresh'), repost));
    await seedRequest('old', 'wanda', { requestExpiresAt: Timestamp.fromMillis(Date.now() - HOUR) });
    await assertSucceeds(updateDoc(ref(as('cora'), 'old'), repost));
  });

  it('must remove the worker when reposting', async () => {
    await seedRequest('q1', 'wanda', { status: 'declined' });
    await assertFails(updateDoc(ref(as('cora'), 'q1'), { status: 'pending', updatedAt: serverTimestamp() }));
  });

  it('can accept or turn down a counter-offer', async () => {
    await seedRequest('q1', 'wanda', { status: 'negotiating', workerId: 'wanda', suggestedPrice: 140 });
    await assertSucceeds(updateDoc(ref(as('cora'), 'q1'), { status: 'accepted', updatedAt: serverTimestamp() }));
    await seedRequest('q2', 'wanda', { status: 'negotiating', workerId: 'wanda', suggestedPrice: 140 });
    await assertSucceeds(updateDoc(ref(as('cora'), 'q2'), { status: 'cancelled', updatedAt: serverTimestamp() }));
  });

  it('cannot turn an ordinary booking into a direct request', async () => {
    await seed((db) => setDoc(doc(db, 'bookings', 'b1'), { customerId: 'cora', serviceType: 'cleaning', status: 'pending', createdAt: Timestamp.now() }));
    await assertFails(updateDoc(ref(as('cora'), 'b1'), { status: 'requested', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref(as('cora'), 'b1'), { status: 'declined', updatedAt: serverTimestamp() }));
  });

  it("cannot act on someone else's request", async () => {
    await seedRequest('q1');
    await assertFails(updateDoc(ref(as('dan'), 'q1'), { status: 'cancelled', updatedAt: serverTimestamp() }));
  });
});
