import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection, deleteDoc, doc, getDoc, getDocs, limit, query, serverTimestamp,
  setDoc, Timestamp, updateDoc, where,
} from 'firebase/firestore';
import { deleteObject, getBytes, ref, uploadBytes } from 'firebase/storage';
import { photo, validItem } from './portfolioFixtures';

// Showcase portfolios (docs/SHOWCASE_SPEC.md, phase 1): portfolio_items,
// saved workers, the retired reels/posts/photos collections, and the
// portfolio/ Storage path. Run with: npm run test:rules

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
});

const ctx = (uid: string, claims: Record<string, unknown> = {}) =>
  env.authenticatedContext(uid, { email: `${uid}@example.com`, ...claims });
const as = (uid: string, claims: Record<string, unknown> = {}) => ctx(uid, claims).firestore();
const guestCtx = (uid = 'guest1') => env.authenticatedContext(uid, { firebase: { sign_in_provider: 'anonymous' } });
const asGuest = () => guestCtx().firestore();
const anon = () => env.unauthenticatedContext().firestore();
const seed = (fn: (db: any) => Promise<unknown>) =>
  env.withSecurityRulesDisabled(async (c) => { await fn(c.firestore()); });

const seedUser = (uid: string, extra: Record<string, unknown> = {}) =>
  seed((db) => setDoc(doc(db, 'users', uid), {
    uid, email: `${uid}@example.com`, username: uid,
    createdAt: Timestamp.now(), rewardsPoints: 0, isWorker: false, ...extra,
  }));

const seedItem = (id: string, workerId = 'wanda', extra: Record<string, unknown> = {}) =>
  seed((db) => setDoc(doc(db, 'portfolio_items', id), { ...validItem(workerId, id), createdAt: Timestamp.now(), ...extra }));

const create = (db: any, id: string, data: Record<string, unknown>) => setDoc(doc(db, 'portfolio_items', id), data);

beforeEach(async () => {
  await seedUser('wanda', { isWorker: true, isWorkerMode: true }); // worker, worker mode on
  await seedUser('wes', { isWorker: true, isWorkerMode: false }); // worker, switched to user mode
  await seedUser('cora'); // customer
});

describe('portfolio_items: create', () => {
  it('lets a worker in worker mode post photos of their own work', async () => {
    await assertSucceeds(create(as('wanda'), 'i1', validItem('wanda', 'i1')));
  });

  it('accepts a before/after pair with up to 4 extra photos', async () => {
    await assertSucceeds(create(as('wanda'), 'i1', validItem('wanda', 'i1', {
      photos: [1, 2, 3, 4].map((n) => photo('wanda', 'i1', n)),
      before: photo('wanda', 'i1', 8), after: photo('wanda', 'i1', 9),
    })));
    await assertSucceeds(create(as('wanda'), 'i2', validItem('wanda', 'i2', {
      photos: [], before: photo('wanda', 'i2', 8), after: photo('wanda', 'i2', 9),
    })));
  });

  it('accepts up to 6 photos and the optional details', async () => {
    await assertSucceeds(create(as('wanda'), 'i1', validItem('wanda', 'i1', {
      photos: [0, 1, 2, 3, 4, 5].map((n) => photo('wanda', 'i1', n)),
      timeTaken: '2 days', priceRange: '£2,000 to £3,000', updatedAt: serverTimestamp(),
    })));
  });

  it('blocks customers, user mode, guests, signed-out visitors and blocked accounts', async () => {
    await assertFails(create(as('cora'), 'i1', validItem('cora', 'i1')));
    await assertFails(create(as('wes'), 'i1', validItem('wes', 'i1')));
    await seedUser('guest1', { isWorker: true, isWorkerMode: true });
    await assertFails(create(asGuest(), 'i1', validItem('guest1', 'i1')));
    await assertFails(create(anon(), 'i1', validItem('wanda', 'i1')));
    await seedUser('bob', { isWorker: true, isWorkerMode: true, moderationStatus: 'temp_blocked' });
    await assertFails(create(as('bob'), 'i1', validItem('bob', 'i1')));
  });

  it('blocks posting as someone else or with photos from another folder', async () => {
    await assertFails(create(as('wanda'), 'i1', validItem('wes', 'i1')));
    await assertFails(create(as('wanda'), 'i1', validItem('wanda', 'i1', { photos: [photo('wes', 'i1')] })));
    await assertFails(create(as('wanda'), 'i1', validItem('wanda', 'i1', { photos: [photo('wanda', 'other')] })));
    await assertFails(create(as('wanda'), 'i1', validItem('wanda', 'i1', {
      photos: [{ path: 'portfolio/wanda/i1/0.jpg', url: 'https://evil.example.com/x.jpg' }],
    })));
    await assertFails(create(as('wanda'), 'i1', validItem('wanda', 'i1', {
      photos: [{ path: 'portfolio/wanda/i1/../../x.jpg', url: photo('wanda', 'i1').url }],
    })));
  });

  it('rejects invented trust fields such as names, ratings and badges', async () => {
    for (const extra of [{ workerName: 'Wanda' }, { workerRating: 5 }, { workerBadge: 'Verified Pro' }, { verified: true }, { bookingId: 'b1' }]) {
      await assertFails(create(as('wanda'), 'i1', validItem('wanda', 'i1', extra)));
    }
  });

  it('rejects any status other than live', async () => {
    for (const status of ['hidden', 'pending_consent', '']) {
      await assertFails(create(as('wanda'), 'i1', validItem('wanda', 'i1', { status })));
    }
  });

  it('rejects bad media counts and half a before/after pair', async () => {
    await assertFails(create(as('wanda'), 'i1', validItem('wanda', 'i1', { photos: [] })));
    await assertFails(create(as('wanda'), 'i1', validItem('wanda', 'i1', {
      photos: [0, 1, 2, 3, 4, 5, 6].map((n) => photo('wanda', 'i1', n)),
    })));
    await assertFails(create(as('wanda'), 'i1', validItem('wanda', 'i1', { before: photo('wanda', 'i1', 8) })));
    await assertFails(create(as('wanda'), 'i1', validItem('wanda', 'i1', {
      photos: [1, 2, 3, 4, 5].map((n) => photo('wanda', 'i1', n)),
      before: photo('wanda', 'i1', 8), after: photo('wanda', 'i1', 9),
    })));
  });

  it('rejects bad text, trades, districts and geohashes', async () => {
    const bad = [
      { title: '' },
      { title: 'x'.repeat(81) },
      { caption: 'x'.repeat(501) },
      { priceRange: 'x'.repeat(41) },
      { trade: 'astrology' },
      { area: 'x'.repeat(41) },
      { outcode: 'SW11 1AA' },
      { geohash5: 'zzzzz' }, // does not extend geo4
      { geo4: 'gcpa', geohash5: 'gcpau' }, // 'a' is not a geohash character
      { createdAt: Timestamp.fromDate(new Date('2020-01-01')) },
    ];
    for (const extra of bad) {
      await assertFails(create(as('wanda'), 'i1', validItem('wanda', 'i1', extra)));
    }
  });
});

describe('portfolio_items: read', () => {
  it('lets anyone signed in, guests included, read live items but not signed-out visitors', async () => {
    await seedItem('i1');
    await assertSucceeds(getDoc(doc(as('cora'), 'portfolio_items', 'i1')));
    await assertSucceeds(getDoc(doc(asGuest(), 'portfolio_items', 'i1')));
    await assertFails(getDoc(doc(anon(), 'portfolio_items', 'i1')));
  });

  it('allows the nearby query only when it asks for live items', async () => {
    await seedItem('i1');
    await assertSucceeds(getDocs(query(collection(asGuest(), 'portfolio_items'),
      where('status', '==', 'live'), where('trade', '==', 'plumbing'), where('geo4', 'in', ['gcpu', 'gcpv']), limit(60))));
    await assertFails(getDocs(query(collection(as('cora'), 'portfolio_items'), limit(60))));
  });

  it("lets a worker list all their own items, but not another worker's non-live ones", async () => {
    await seedItem('i1', 'wanda', { status: 'hidden' });
    await assertSucceeds(getDocs(query(collection(as('wanda'), 'portfolio_items'), where('workerId', '==', 'wanda'))));
    await assertFails(getDoc(doc(as('cora'), 'portfolio_items', 'i1')));
    await assertSucceeds(getDoc(doc(as('root', { admin: true }), 'portfolio_items', 'i1')));
  });
});

describe('portfolio_items: update and delete', () => {
  beforeEach(async () => { await seedItem('i1'); });

  it('lets the owner edit the content', async () => {
    await assertSucceeds(updateDoc(doc(as('wanda'), 'portfolio_items', 'i1'), {
      title: 'Bathroom refit', caption: 'Updated', trade: 'carpentry', updatedAt: serverTimestamp(),
    }));
  });

  it('needs a fresh updatedAt and a still-valid item', async () => {
    await assertFails(updateDoc(doc(as('wanda'), 'portfolio_items', 'i1'), { title: 'No timestamp' }));
    await assertFails(updateDoc(doc(as('wanda'), 'portfolio_items', 'i1'), { title: '', updatedAt: serverTimestamp() }));
  });

  it('never lets the owner change who it belongs to, its status or when it was made', async () => {
    for (const change of [{ workerId: 'wes' }, { status: 'hidden' }, { createdAt: serverTimestamp() }]) {
      await assertFails(updateDoc(doc(as('wanda'), 'portfolio_items', 'i1'), { ...change, updatedAt: serverTimestamp() }));
    }
  });

  it("blocks editing someone else's item", async () => {
    await assertFails(updateDoc(doc(as('cora'), 'portfolio_items', 'i1'), { title: 'Mine now', updatedAt: serverTimestamp() }));
  });

  it('lets the owner or an admin delete, nobody else', async () => {
    await assertFails(deleteDoc(doc(as('cora'), 'portfolio_items', 'i1')));
    await assertSucceeds(deleteDoc(doc(as('wanda'), 'portfolio_items', 'i1')));
    await seedItem('i2');
    await assertSucceeds(deleteDoc(doc(as('root', { admin: true }), 'portfolio_items', 'i2')));
  });
});

describe('saved workers', () => {
  const saved = (db: any, owner: string, worker: string) => doc(db, 'users', owner, 'saved_workers', worker);

  it('lets a customer save, list and remove workers', async () => {
    await assertSucceeds(setDoc(saved(as('cora'), 'cora', 'wanda'), { createdAt: serverTimestamp() }));
    await assertSucceeds(getDocs(collection(as('cora'), 'users', 'cora', 'saved_workers')));
    await assertSucceeds(deleteDoc(saved(as('cora'), 'cora', 'wanda')));
  });

  it("keeps a customer's saved list private", async () => {
    await seed((db) => setDoc(doc(db, 'users', 'cora', 'saved_workers', 'wanda'), { createdAt: Timestamp.now() }));
    await assertFails(getDocs(collection(as('wanda'), 'users', 'cora', 'saved_workers')));
    await assertFails(setDoc(saved(as('wanda'), 'cora', 'wes'), { createdAt: serverTimestamp() }));
  });

  it('rejects saving yourself, extra fields and guests', async () => {
    await assertFails(setDoc(saved(as('cora'), 'cora', 'cora'), { createdAt: serverTimestamp() }));
    await assertFails(setDoc(saved(as('cora'), 'cora', 'wanda'), { createdAt: serverTimestamp(), note: 'x' }));
    await assertFails(setDoc(saved(asGuest(), 'guest1', 'wanda'), { createdAt: serverTimestamp() }));
  });
});

describe('retired showcase collections', () => {
  it('are locked for reading and writing', async () => {
    await seed((db) => setDoc(doc(db, 'worker_reels', 'r1'), { workerId: 'wanda', title: 'Old', createdAt: Timestamp.now() }));
    await assertFails(getDoc(doc(as('wanda'), 'worker_reels', 'r1')));
    for (const name of ['worker_reels', 'worker_posts', 'work_photos']) {
      await assertFails(setDoc(doc(as('wanda'), name, 'x'), { workerId: 'wanda', createdAt: serverTimestamp() }));
    }
  });
});

describe('storage: portfolio photos', () => {
  const jpeg = (bytes = 1024) => new Uint8Array(bytes).fill(1);
  const upload = (c: ReturnType<typeof ctx>, path: string, data = jpeg(), contentType = 'image/jpeg') =>
    uploadBytes(ref(c.storage(), path), data, { contentType });

  it('lets a real account upload a JPEG or WebP to its own folder', async () => {
    await assertSucceeds(upload(ctx('wanda'), 'portfolio/wanda/i1/0.jpg'));
    await assertSucceeds(upload(ctx('wanda'), 'portfolio/wanda/i1/1.webp', jpeg(), 'image/webp'));
  });

  it("blocks other folders, other types, big files, odd names and guests", async () => {
    await assertFails(upload(ctx('wanda'), 'portfolio/wes/i1/0.jpg'));
    await assertFails(upload(ctx('wanda'), 'portfolio/wanda/i1/0.png', jpeg(), 'image/png'));
    await assertFails(upload(ctx('wanda'), 'portfolio/wanda/i1/0.jpg', jpeg(), 'image/svg+xml'));
    await assertFails(upload(ctx('wanda'), 'portfolio/wanda/i1/0.jpg', jpeg(2 * 1024 * 1024 + 1)));
    await assertFails(upload(ctx('wanda'), 'portfolio/wanda/i1/a b.jpg'));
    await assertFails(upload(guestCtx('guest1'), 'portfolio/guest1/i1/0.jpg'));
  });

  // Overwriting an existing file is an `update` in production, which the rule
  // never allows (plus `resource == null` on create). The Storage emulator
  // evaluates such an upload as a fresh create, so it cannot be tested here.

  it('lets signed-in people read and only the owner delete', async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      await uploadBytes(ref(c.storage(), 'portfolio/wanda/i1/0.jpg'), jpeg(), { contentType: 'image/jpeg' });
    });
    await assertSucceeds(getBytes(ref(guestCtx('guest1').storage(), 'portfolio/wanda/i1/0.jpg')));
    await assertFails(getBytes(ref(env.unauthenticatedContext().storage(), 'portfolio/wanda/i1/0.jpg')));
    await assertFails(deleteObject(ref(ctx('cora').storage(), 'portfolio/wanda/i1/0.jpg')));
    await assertSucceeds(deleteObject(ref(ctx('wanda').storage(), 'portfolio/wanda/i1/0.jpg')));
  });
});

describe('storage: marketplace listing photos', () => {
  const img = (bytes = 1024) => new Uint8Array(bytes).fill(1);
  const upload = (c: ReturnType<typeof ctx>, path: string, contentType = 'image/jpeg', data = img()) =>
    uploadBytes(ref(c.storage(), path), data, { contentType });

  it('lets a real account upload a JPEG, PNG or WebP to its own folder', async () => {
    await assertSucceeds(upload(ctx('sam'), 'listings/sam/a.jpg'));
    await assertSucceeds(upload(ctx('sam'), 'listings/sam/b.png', 'image/png'));
    await assertSucceeds(upload(ctx('sam'), 'listings/sam/c.webp', 'image/webp'));
  });

  it('blocks guests, SVG, empty files and other folders', async () => {
    await assertFails(upload(guestCtx('guest1'), 'listings/guest1/a.jpg'));
    await assertFails(upload(ctx('sam'), 'listings/sam/x.svg', 'image/svg+xml'));
    await assertFails(upload(ctx('sam'), 'listings/sam/empty.jpg', 'image/jpeg', new Uint8Array(0)));
    await assertFails(upload(ctx('sam'), 'listings/other/a.jpg'));
  });
});
