import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, query, serverTimestamp,
  setDoc, Timestamp, updateDoc, writeBatch,
} from 'firebase/firestore';
import { validItem } from './portfolioFixtures';

// Covers the launch rules additions: onboarding fields on /users, contact
// preferences, activity_logs appends, the
// items title limit, and the support-portal grants the portal sign-in needs.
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

const as = (uid: string, claims: Record<string, unknown> = {}) =>
  env.authenticatedContext(uid, { email: `${uid}@example.com`, ...claims }).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const seed = (fn: (db: any) => Promise<unknown>) =>
  env.withSecurityRulesDisabled(async (ctx) => { await fn(ctx.firestore()); });

const seedUser = (uid: string, extra: Record<string, unknown> = {}) =>
  seed((db) => setDoc(doc(db, 'users', uid), {
    uid, email: `${uid}@example.com`, username: uid,
    createdAt: Timestamp.now(), rewardsPoints: 10, isWorker: false, ...extra,
  }));

// ================= SIGN-UP + ONBOARDING =================
describe('sign-up and onboarding fields', () => {
  it('accepts the live sign-up profile create (hasCompletedOnboarding: false)', async () => {
    await assertSucceeds(setDoc(doc(as('alice'), 'users', 'alice'), {
      uid: 'alice', email: 'alice@example.com', username: 'alice',
      firstName: 'Alice', lastName: '', fullName: 'Alice',
      rewardsPoints: 0, carbonSavingsKg: 0, earnedBadges: [],
      referralCode: 'ABC123', isWorker: false,
      hasCompletedOnboarding: false, createdAt: serverTimestamp(),
    }));
  });

  it('rejects a sign-up create carrying an unverified mobile number', async () => {
    // The root app stores mobileNumber only after SMS verification, so a
    // create carrying an unverified number is rejected (the accepted
    // create above omits it).
    await assertFails(setDoc(doc(as('alice'), 'users', 'alice'), {
      uid: 'alice', email: 'alice@example.com', username: 'alice',
      firstName: 'Alice', lastName: '', fullName: 'Alice',
      dateOfBirth: '', gender: '', mobileNumber: '+447700900123',
      rewardsPoints: 0, carbonSavingsKg: 0, earnedBadges: [],
      referralCode: 'ABC123', isWorker: false,
      hasCompletedOnboarding: false, createdAt: serverTimestamp(),
    }));
  });

  it('rejects a sign-up create with a malformed mobile number', async () => {
    await assertFails(setDoc(doc(as('alice'), 'users', 'alice'), {
      uid: 'alice', email: 'alice@example.com', username: 'alice',
      mobileNumber: 'not-a-number',
      rewardsPoints: 0, carbonSavingsKg: 0, earnedBadges: [],
      referralCode: 'ABC123', isWorker: false,
      hasCompletedOnboarding: false, createdAt: serverTimestamp(),
    }));
  });

  it('lets the owner set the mobile number only after SMS verification', async () => {
    await seedUser('alice');
    await assertFails(updateDoc(doc(as('alice'), 'users', 'alice'), {
      mobileNumber: '+447700900123',
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(as('alice', { phone_number: '+447700900123' }), 'users', 'alice'), {
      mobileNumber: '+447700900123',
      updatedAt: serverTimestamp(),
    }));
  });

  it('lets the owner save onboarding choices', async () => {
    await seedUser('alice', { hasCompletedOnboarding: false });
    await assertSucceeds(updateDoc(doc(as('alice'), 'users', 'alice'), {
      onboardingRole: 'service_provider',
      neighborhood: { name: 'Hoxton', radiusKm: 5 },
      hasCompletedOnboarding: true,
      updatedAt: serverTimestamp(),
    }));
  });

  it('rejects an unknown onboarding role', async () => {
    await seedUser('alice', { hasCompletedOnboarding: false });
    await assertFails(updateDoc(doc(as('alice'), 'users', 'alice'), {
      onboardingRole: 'superuser',
      neighborhood: { name: 'Hoxton', radiusKm: 5 },
      hasCompletedOnboarding: true,
      updatedAt: serverTimestamp(),
    }));
  });

  it('rejects completing onboarding without a role and neighborhood', async () => {
    await seedUser('alice', { hasCompletedOnboarding: false });
    await assertFails(updateDoc(doc(as('alice'), 'users', 'alice'), {
      hasCompletedOnboarding: true,
      updatedAt: serverTimestamp(),
    }));
  });

  it('rejects an out-of-range neighborhood radius', async () => {
    await seedUser('alice', { hasCompletedOnboarding: false });
    await assertFails(updateDoc(doc(as('alice'), 'users', 'alice'), {
      onboardingRole: 'community_member',
      neighborhood: { name: 'Hoxton', radiusKm: 500 },
      hasCompletedOnboarding: true,
      updatedAt: serverTimestamp(),
    }));
  });

  it('does not let another user write onboarding fields', async () => {
    await seedUser('alice', { hasCompletedOnboarding: false });
    await assertFails(updateDoc(doc(as('bob'), 'users', 'alice'), {
      onboardingRole: 'community_member',
      neighborhood: { name: 'Hoxton', radiusKm: 5 },
      hasCompletedOnboarding: true,
      updatedAt: serverTimestamp(),
    }));
  });

  it('accepts valid contact preferences and rejects malformed ones', async () => {
    await seedUser('alice');
    await assertSucceeds(updateDoc(doc(as('alice'), 'users', 'alice'), {
      contactPreferences: {
        preferredMethod: 'email', serviceUpdates: true,
        communityUpdates: false, productNews: false,
      },
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(as('alice'), 'users', 'alice'), {
      contactPreferences: { preferredMethod: 'pigeon' },
      updatedAt: serverTimestamp(),
    }));
  });
});

// ================= ACTIVITY LOGS =================
describe('activity_logs', () => {
  it('lets signed-in users append but only admins read', async () => {
    await assertSucceeds(addDoc(collection(as('wanda'), 'activity_logs'), {
      actorUid: 'wanda', action: 'reel_published', timestamp: serverTimestamp(),
    }));
    await assertFails(getDocs(collection(as('wanda'), 'activity_logs')));
    await assertSucceeds(getDocs(collection(as('root', { admin: true }), 'activity_logs')));
    await assertFails(addDoc(collection(anon(), 'activity_logs'), { action: 'x' }));
  });
});

// ================= ITEMS TITLE LIMIT =================
describe('items title limit', () => {
  it('accepts a 150-character listing title', async () => {
    await seedUser('alice', { isWorkerMode: true });
    await assertSucceeds(addDoc(collection(as('alice'), 'items'), {
      sellerId: 'alice', title: 'x'.repeat(150), price: 10, isFree: false,
      status: 'available', createdAt: serverTimestamp(),
    }));
  });
});

// ================= NORMAL USER vs WORKER =================
// A normal user (isWorkerMode false or missing) may view, buy and book only.
// A worker (isWorkerMode true) may sell, post showcase content and take
// service jobs, but may not buy or book until they switch back.
describe('normal user vs worker', () => {
  const item = (sellerId: string) => ({
    sellerId, title: 'Chair', price: 5, isFree: false, status: 'available', createdAt: serverTimestamp(),
  });

  beforeEach(async () => {
    await seedUser('cora'); // normal user, never a worker
    await seedUser('wes', { isWorker: true, isWorkerMode: false }); // worker profile, switched to user mode
    await seedUser('wanda', { isWorker: true, isWorkerMode: true }); // worker mode on
    await seed((db) => setDoc(doc(db, 'items', 'i1'), {
      sellerId: 'wanda', title: 'Bike', price: 100, isFree: false, status: 'available', createdAt: Timestamp.now(),
    }));
    await seed((db) => setDoc(doc(db, 'portfolio_items', 'p1'), { ...validItem('wanda', 'p1'), createdAt: Timestamp.now() }));
    await seed((db) => setDoc(doc(db, 'bookings', 'b1'), {
      customerId: 'cora', serviceType: 'cleaning', status: 'pending', createdAt: Timestamp.now(),
    }));
  });

  it('blocks a normal user from selling an item', async () => {
    await assertFails(addDoc(collection(as('cora'), 'items'), item('cora')));
    await assertFails(addDoc(collection(as('wes'), 'items'), item('wes')));
  });

  it('lets a worker sell an item', async () => {
    await assertSucceeds(addDoc(collection(as('wanda'), 'items'), item('wanda')));
  });

  it('blocks a normal user from posting portfolio work', async () => {
    for (const uid of ['cora', 'wes']) {
      await assertFails(setDoc(doc(as(uid), 'portfolio_items', `n-${uid}`), validItem(uid, `n-${uid}`)));
    }
  });

  it('lets a worker post portfolio work', async () => {
    await assertSucceeds(setDoc(doc(as('wanda'), 'portfolio_items', 'p2'), validItem('wanda', 'p2')));
  });

  it('lets a normal user view, buy and book: read items and portfolios, make offers, book services', async () => {
    for (const uid of ['cora', 'wes']) {
      await assertSucceeds(getDoc(doc(as(uid), 'items', 'i1')));
      await assertSucceeds(getDoc(doc(as(uid), 'portfolio_items', 'p1')));
      await assertSucceeds(addDoc(collection(as(uid), 'offers'), {
        itemId: 'i1', sellerId: 'wanda', buyerId: uid, offerPrice: 50, status: 'pending', createdAt: serverTimestamp(),
      }));
      await assertSucceeds(addDoc(collection(as(uid), 'bookings'), {
        customerId: uid, serviceType: 'cleaning', status: 'pending', createdAt: serverTimestamp(),
      }));
    }
  });

  it('blocks a normal user from taking a service job, but not a worker', async () => {
    await assertFails(updateDoc(doc(as('wes'), 'bookings', 'b1'), { workerId: 'wes', status: 'accepted', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(as('wanda'), 'bookings', 'b1'), { workerId: 'wanda', status: 'accepted', updatedAt: serverTimestamp() }));
  });

  it('blocks a worker from buying or booking until they switch back to user mode', async () => {
    const offer = () => ({ itemId: 'i1', sellerId: 'wanda', buyerId: 'will', offerPrice: 50, status: 'pending', createdAt: serverTimestamp() });
    const booking = () => ({ customerId: 'will', serviceType: 'ride', status: 'pending', createdAt: serverTimestamp() });
    await seedUser('will', { isWorker: true, isWorkerMode: true });
    await assertFails(addDoc(collection(as('will'), 'offers'), offer()));
    await assertFails(addDoc(collection(as('will'), 'bookings'), booking()));
    // Viewing still works in worker mode.
    await assertSucceeds(getDoc(doc(as('will'), 'items', 'i1')));
    await assertSucceeds(getDoc(doc(as('will'), 'portfolio_items', 'p1')));
    // Switch back to user mode, then buying and booking work.
    await assertSucceeds(updateDoc(doc(as('will'), 'users', 'will'), { isWorkerMode: false }));
    await assertSucceeds(addDoc(collection(as('will'), 'offers'), offer()));
    await assertSucceeds(addDoc(collection(as('will'), 'bookings'), booking()));
  });

  it('lets a user switch worker mode on and off', async () => {
    await assertSucceeds(updateDoc(doc(as('cora'), 'users', 'cora'), { isWorkerMode: true, isWorker: true, workerType: 'cleaner', updatedAt: serverTimestamp() }));
    await assertSucceeds(addDoc(collection(as('cora'), 'items'), item('cora')));
    await assertSucceeds(updateDoc(doc(as('cora'), 'users', 'cora'), { isWorkerMode: false }));
    await assertFails(addDoc(collection(as('cora'), 'items'), item('cora')));
  });

  it('still lets a seller who switched to user mode mark their own listing sold', async () => {
    await seed((db) => updateDoc(doc(db, 'users', 'wanda'), { isWorkerMode: false }));
    await assertSucceeds(updateDoc(doc(as('wanda'), 'items', 'i1'), { status: 'sold' }));
  });
});

// ================= SUPPORT PORTAL GRANTS =================
describe('support portal access', () => {
  const seedAgent = (uid: string) =>
    seed((db) => setDoc(doc(db, 'support_agents', uid), { email: `${uid}@example.com` }));

  it('lets an agent read their own support_agents doc (portal sign-in check)', async () => {
    await seedAgent('nataraj');
    await assertSucceeds(getDoc(doc(as('nataraj'), 'support_agents', 'nataraj')));
    await assertFails(getDoc(doc(as('mallory'), 'support_agents', 'nataraj')));
    await assertFails(getDocs(collection(as('nataraj'), 'support_agents')));
  });

  it('lets a user open a ticket and an agent resolve it with an audit entry', async () => {
    await seedAgent('nataraj');
    const ticketRef = doc(as('alice'), 'support_tickets', 't1');
    await assertSucceeds(setDoc(ticketRef, {
      userId: 'alice', status: 'Open', kind: 'bug', createdAt: serverTimestamp(),
    }));

    const db = as('nataraj');
    const batch = writeBatch(db);
    batch.set(doc(db, 'support_audit_logs', 'log1'), {
      agentId: 'nataraj', targetUserId: 'alice', actionTaken: 'resolve_ticket',
      reason: 'Fixed', timestamp: serverTimestamp(),
    });
    batch.update(doc(db, 'support_tickets', 't1'), {
      status: 'Resolved', lastSupportAuditId: 'log1', updatedAt: serverTimestamp(),
    });
    await assertSucceeds(batch.commit());
  });

  it('blocks an agent ticket update without the audit entry', async () => {
    await seedAgent('nataraj');
    await seed((db) => setDoc(doc(db, 'support_tickets', 't1'), {
      userId: 'alice', status: 'Open', kind: 'bug', createdAt: Timestamp.now(),
    }));
    await assertFails(updateDoc(doc(as('nataraj'), 'support_tickets', 't1'), {
      status: 'Resolved', updatedAt: serverTimestamp(),
    }));
  });
});

// ================= EMAIL VERIFICATION FLAG (PR #33 parity) =================
describe('email verification flag', () => {
  const profile = (extra: Record<string, unknown> = {}) => ({
    uid: 'alice', email: 'alice@example.com', username: 'alice',
    firstName: 'Alice', lastName: '', fullName: 'Alice',
    rewardsPoints: 0, carbonSavingsKg: 0, earnedBadges: [],
    referralCode: 'ABC123', isWorker: false,
    hasCompletedOnboarding: false, createdAt: serverTimestamp(), ...extra,
  });

  it('accepts an email sign-up create carrying requiresEmailVerification: true', async () => {
    await assertSucceeds(setDoc(doc(as('alice'), 'users', 'alice'),
      profile({ requiresEmailVerification: true })));
  });

  it('rejects a non-boolean requiresEmailVerification', async () => {
    await assertFails(setDoc(doc(as('alice'), 'users', 'alice'),
      profile({ requiresEmailVerification: 'yes' })));
  });

  it('does not let a user clear the flag by update', async () => {
    await seedUser('alice', { requiresEmailVerification: true });
    await assertFails(updateDoc(doc(as('alice'), 'users', 'alice'), {
      requiresEmailVerification: false, updatedAt: serverTimestamp(),
    }));
  });
});

// ================= GUEST (ANONYMOUS) BROWSING =================
// Guests use Firebase Anonymous Auth: they may READ public surfaces but
// every write requires a real, non-anonymous account (isRealUser()).
describe('guest browsing (anonymous auth)', () => {
  const asGuest = (uid = 'guest1') =>
    env.authenticatedContext(uid, { firebase: { sign_in_provider: 'anonymous' } }).firestore();

  it('lets a guest read marketplace items and the worker directory', async () => {
    await seed((db) => setDoc(doc(db, 'items', 'item1'), {
      sellerId: 'alice', title: 'Bike', price: 50, isFree: false,
      status: 'available', createdAt: Timestamp.now(),
    }));
    await seed((db) => setDoc(doc(db, 'public_profiles', 'alice'), {
      uid: 'alice', username: 'alice', displayName: 'Alice',
    }));
    await assertSucceeds(getDoc(doc(asGuest(), 'items', 'item1')));
    await assertSucceeds(getDocs(query(collection(asGuest(), 'public_profiles'), limit(50))));
  });

  it('blocks a guest from creating a profile', async () => {
    await assertFails(setDoc(doc(asGuest(), 'users', 'guest1'), {
      uid: 'guest1', email: 'guest1@example.com', username: 'guest1',
      rewardsPoints: 0, carbonSavingsKg: 0, earnedBadges: [],
      referralCode: 'GST123', isWorker: false,
      hasCompletedOnboarding: false, createdAt: serverTimestamp(),
    }));
  });

  it('blocks a guest from creating a listing even with a seeded profile', async () => {
    await seedUser('guest1');
    await assertFails(addDoc(collection(asGuest(), 'items'), {
      sellerId: 'guest1', title: 'Guest bike', price: 10, isFree: false,
      status: 'available', createdAt: serverTimestamp(),
    }));
  });

  it('blocks guest offers, chats, bookings, SOS, reviews and tickets', async () => {
    await seedUser('guest1');
    await assertFails(addDoc(collection(asGuest(), 'offers'), {
      buyerId: 'guest1', sellerId: 'alice', itemId: 'item1', amount: 5,
      status: 'pending', createdAt: serverTimestamp(),
    }));
    await assertFails(addDoc(collection(asGuest(), 'chats'), {
      senderId: 'guest1', recipientId: 'alice', text: 'hi',
      timestamp: serverTimestamp(),
    }));
    await assertFails(addDoc(collection(asGuest(), 'bookings'), {
      customerId: 'guest1', serviceType: 'cleaner', status: 'pending',
      createdAt: serverTimestamp(),
    }));
    await assertFails(addDoc(collection(asGuest(), 'sos_alerts'), {
      userId: 'guest1', status: 'active', createdAt: serverTimestamp(),
    }));
    await assertFails(addDoc(collection(asGuest(), 'reviews'), {
      userId: 'guest1', providerId: 'alice', rating: 5, comment: 'great',
      createdAt: serverTimestamp(),
    }));
    await assertFails(addDoc(collection(asGuest(), 'support_tickets'), {
      userId: 'guest1', status: 'Open', kind: 'bug', createdAt: serverTimestamp(),
    }));
  });

  // The guest tab is explore-only. Each write below is valid for a real
  // signed-in account in the right mode (checked first), so the only
  // thing stopping the guest is that the session is anonymous.
  it('blocks a guest from every action, even with a worker-mode profile', async () => {
    await seedUser('guest1', { isWorker: true, isWorkerMode: true });
    await seedUser('wanda', { isWorker: true, isWorkerMode: true });
    await seedUser('alice');
    await seedUser('bea');
    await seed(async (db) => {
      await setDoc(doc(db, 'items', 'item1'), { sellerId: 'alice', title: 'Bike', price: 50, isFree: false, status: 'available', createdAt: Timestamp.now() });
      await setDoc(doc(db, 'bookings', 'b1'), { customerId: 'alice', serviceType: 'cleaning', status: 'pending', createdAt: Timestamp.now() });
      await setDoc(doc(db, 'discussions', 'd1'), { authorId: 'alice', title: 'Hi', content: 'x', replies: [], reactions: 0, createdAt: Timestamp.now() });
      await setDoc(doc(db, 'community_pulse', 'p1'), { supportersCount: 0, rsvpedUsers: [] });
    });

    const writes: Array<[string, (db: any, uid: string) => Promise<unknown>]> = [
      ['sell an item', (db, uid) => addDoc(collection(db, 'items'), { sellerId: uid, title: 'Chair', price: 5, isFree: false, status: 'available', createdAt: serverTimestamp() })],
      ['make an offer', (db, uid) => addDoc(collection(db, 'offers'), { itemId: 'item1', sellerId: 'alice', buyerId: uid, offerPrice: 40, status: 'pending', createdAt: serverTimestamp() })],
      ['book a service', (db, uid) => addDoc(collection(db, 'bookings'), { customerId: uid, serviceType: 'cleaning', status: 'pending', createdAt: serverTimestamp() })],
      ['send a message', (db, uid) => addDoc(collection(db, 'chats'), { senderId: uid, recipientId: 'alice', participants: [uid, 'alice'], text: 'hi', roomId: `${uid}_alice`, timestamp: serverTimestamp() })],
      ['post portfolio work', (db, uid) => setDoc(doc(db, 'portfolio_items', `g-${uid}`), validItem(uid, `g-${uid}`))],
      ['save a worker', (db, uid) => setDoc(doc(db, 'users', uid, 'saved_workers', 'alice'), { createdAt: serverTimestamp() })],
      ['start a discussion', (db, uid) => addDoc(collection(db, 'discussions'), { authorId: uid, title: 'Q', content: 'x', createdAt: serverTimestamp() })],
      ['comment on a discussion', (db, uid) => updateDoc(doc(db, 'discussions', 'd1'), { replies: [{ authorId: uid, text: 'hi' }] })],
      ['react to a discussion', (db) => updateDoc(doc(db, 'discussions', 'd1'), { reactions: 1 })],
      ['chat in the community', (db, uid) => addDoc(collection(db, 'community_chats'), { senderId: uid, senderName: 'Test User', roomId: 'comm-1', text: 'hi', timestamp: serverTimestamp() })],
      ['support a pulse item', (db) => updateDoc(doc(db, 'community_pulse', 'p1'), { supportersCount: 1 })],
      ['take a service job', (db, uid) => updateDoc(doc(db, 'bookings', 'b1'), { workerId: uid, status: 'accepted', updatedAt: serverTimestamp() })],
      ['report a safety alert', (db, uid) => addDoc(collection(db, 'safety_alerts'), { userId: uid, title: 'x', description: 'y', category: 'hazard', durationMinutes: 30, radiusMiles: 1, locationName: 'East Ham', reporterName: 'Test', resolved: false, createdAt: serverTimestamp() })],
      ['send feedback', (db, uid) => addDoc(collection(db, 'feedback'), { userId: uid, subject: 's', description: 'd' })],
      ['edit their profile', (db, uid) => updateDoc(doc(db, 'users', uid), { bio: 'hello' })],
      ['publish a public profile', (db, uid) => setDoc(doc(db, 'public_profiles', uid), { uid, username: uid, isWorker: true })],
    ];

    // Buying and booking are user-mode actions, so a normal user proves those.
    const userModeOnly = new Set(['make an offer', 'book a service']);
    for (const [what, write] of writes) {
      const uid = userModeOnly.has(what) ? 'bea' : 'wanda';
      await assertSucceeds(write(as(uid), uid));
    }
    for (const [what, write] of writes) {
      await assertFails(write(asGuest(), 'guest1')).catch((err) => {
        throw new Error(`guest was allowed to ${what}: ${err.message}`);
      });
    }
  });
});

// ================= PAYOUTS (Stripe Connect) =================
// payout_accounts is written only by the payment server. The app can read its own doc and nothing else.
describe('payout_accounts', () => {
  beforeEach(async () => {
    await seed((db) => setDoc(doc(db, 'payout_accounts', 'wanda'), {
      stripeAccountId: 'acct_test_1', status: 'onboarding', chargesEnabled: false, payoutsEnabled: false,
    }));
  });

  it('lets a worker read their own payout status', async () => {
    await assertSucceeds(getDoc(doc(as('wanda'), 'payout_accounts', 'wanda')));
  });

  it('hides it from everyone else', async () => {
    await assertFails(getDoc(doc(as('bea'), 'payout_accounts', 'wanda')));
    await assertFails(getDoc(doc(anon(), 'payout_accounts', 'wanda')));
  });

  it('never lets the app write it, not even the owner', async () => {
    await assertFails(updateDoc(doc(as('wanda'), 'payout_accounts', 'wanda'), { payoutsEnabled: true, status: 'active' }));
    await assertFails(setDoc(doc(as('bea'), 'payout_accounts', 'bea'), { stripeAccountId: 'acct_fake', status: 'active' }));
    await assertFails(deleteDoc(doc(as('wanda'), 'payout_accounts', 'wanda')));
  });
});

// wallets/{uid} (seller balance) and its transactions are written only by the payment server.
describe('wallets', () => {
  beforeEach(async () => {
    await seed(async (db) => {
      await setDoc(doc(db, 'wallets', 'wanda'), { pendingBalance: 1000, availableBalance: 500, currency: 'gbp', livemode: false });
      await setDoc(doc(db, 'wallets', 'wanda', 'transactions', 'sale_cs_1'), { type: 'sale_credit', orderId: 'cs_1', amount: 1000, currency: 'gbp', status: 'held_no_bank' });
    });
  });

  it('lets a seller read their own balance and ledger', async () => {
    await assertSucceeds(getDoc(doc(as('wanda'), 'wallets', 'wanda')));
    await assertSucceeds(getDoc(doc(as('wanda'), 'wallets', 'wanda', 'transactions', 'sale_cs_1')));
    await assertSucceeds(getDocs(collection(as('wanda'), 'wallets', 'wanda', 'transactions')));
  });

  it('hides them from everyone else', async () => {
    await assertFails(getDoc(doc(as('bea'), 'wallets', 'wanda')));
    await assertFails(getDocs(collection(as('bea'), 'wallets', 'wanda', 'transactions')));
    await assertFails(getDoc(doc(anon(), 'wallets', 'wanda')));
  });

  it('never lets the app change a balance or the ledger, not even the owner', async () => {
    await assertFails(updateDoc(doc(as('wanda'), 'wallets', 'wanda'), { availableBalance: 999999 }));
    await assertFails(setDoc(doc(as('bea'), 'wallets', 'bea'), { availableBalance: 100 }));
    await assertFails(deleteDoc(doc(as('wanda'), 'wallets', 'wanda')));
    await assertFails(setDoc(doc(as('wanda'), 'wallets', 'wanda', 'transactions', 'fake'), { type: 'sale_credit', amount: 100 }));
    await assertFails(updateDoc(doc(as('wanda'), 'wallets', 'wanda', 'transactions', 'sale_cs_1'), { amount: 999999 }));
  });
});
