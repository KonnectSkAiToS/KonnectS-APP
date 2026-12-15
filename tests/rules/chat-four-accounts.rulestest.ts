import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection, deleteDoc, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query,
  serverTimestamp, setDoc, Timestamp, updateDoc, where,
} from 'firebase/firestore';

// Four clearly-labelled TEST accounts, emulator only (project demo-konnects).
// No production accounts, no real emails, no passwords: rules-unit-testing
// mints local emulator auth contexts. Roles match how KonnectS models people:
//   Driver  -> worker, workerType 'cab_owner'
//   Cleaner -> worker, workerType 'cleaner'
//   Seller  -> worker mode, workerType 'other' (no 'seller' value; listing
//              creation requires worker mode in firestore.rules)
//   Buyer   -> marketplace user (not a worker)
// Chat rules only require a real (non-anonymous) account, so all four roles
// must be able to send and receive direct + community chat.
const ACCOUNTS = {
  driver: {
    uid: 'test-driver', label: 'Test Driver',
    profile: { isWorker: true, isWorkerMode: true, workerType: 'cab_owner', onboardingRole: 'service_provider' },
  },
  cleaner: {
    uid: 'test-cleaner', label: 'Test Cleaner',
    profile: { isWorker: true, isWorkerMode: true, workerType: 'cleaner', onboardingRole: 'service_provider' },
  },
  seller: {
    uid: 'test-seller', label: 'Test Seller',
    profile: { isWorker: true, isWorkerMode: true, workerType: 'other', onboardingRole: 'service_provider' },
  },
  buyer: {
    uid: 'test-buyer', label: 'Test Buyer',
    profile: { isWorker: false, isWorkerMode: false, onboardingRole: 'community_member' },
  },
} as const;
type Role = keyof typeof ACCOUNTS;

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-konnects',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
afterAll(async () => { await env?.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const as = (role: Role) => {
  const a = ACCOUNTS[role];
  return env.authenticatedContext(a.uid, { email: `${a.uid}@example.com` }).firestore();
};
const anon = () => env.unauthenticatedContext().firestore();
const seed = (fn: (db: any) => Promise<unknown>) =>
  env.withSecurityRulesDisabled(async (ctx) => { await fn(ctx.firestore()); });

async function seedFourAccounts() {
  await seed(async (db) => {
    for (const a of Object.values(ACCOUNTS)) {
      await setDoc(doc(db, 'users', a.uid), {
        uid: a.uid,
        email: `${a.uid}@example.com`,
        username: a.uid,
        fullName: a.label,
        createdAt: Timestamp.now(),
        rewardsPoints: 0,
        ...a.profile,
      });
    }
  });
}

const roomIdFor = (a: Role, b: Role) => [ACCOUNTS[a].uid, ACCOUNTS[b].uid].sort().join('_');

let seq = 0;
function directMessage(from: Role, to: Role, text: string) {
  seq += 1;
  return setDoc(doc(as(from), 'chats', `test-msg-${seq}`), {
    roomId: roomIdFor(from, to),
    senderId: ACCOUNTS[from].uid,
    recipientId: ACCOUNTS[to].uid,
    participants: [ACCOUNTS[from].uid, ACCOUNTS[to].uid],
    text,
    timestamp: serverTimestamp(),
    readBy: [ACCOUNTS[from].uid],
  });
}

// Full mesh: everyone talks to everyone, both ways (Kamal, 2026-12-14).
const PAIRINGS: Array<[Role, Role]> = [
  ['driver', 'cleaner'],
  ['driver', 'seller'],
  ['driver', 'buyer'],
  ['cleaner', 'seller'],
  ['cleaner', 'buyer'],
  ['seller', 'buyer'],
];

describe('four test accounts: Driver, Cleaner, Seller, Buyer', () => {
  it('seeds all four labelled test profiles', async () => {
    await seedFourAccounts();
    for (const role of Object.keys(ACCOUNTS) as Role[]) {
      const snap = await getDoc(doc(as(role), 'users', ACCOUNTS[role].uid));
      expect(snap.exists()).toBe(true);
      expect(snap.data()?.fullName).toBe(ACCOUNTS[role].label);
    }
  });

  it.each(PAIRINGS)('%s <-> %s can chat both ways and read the thread', async (a, b) => {
    await seedFourAccounts();
    await assertSucceeds(directMessage(a, b, `Hi from ${ACCOUNTS[a].label} 👋`));
    await assertSucceeds(directMessage(b, a, `Reply from ${ACCOUNTS[b].label}`));

    for (const role of [a, b]) {
      const q = query(
        collection(as(role), 'chats'),
        where('roomId', '==', roomIdFor(a, b)),
        where('participants', 'array-contains', ACCOUNTS[role].uid),
        orderBy('timestamp', 'desc'),
        limit(50),
      );
      const snap = await getDocs(q);
      expect(snap.size).toBe(2);
    }
  });

  it('a third test account cannot read a private thread', async () => {
    await seedFourAccounts();
    await directMessage('buyer', 'seller', 'private price chat');
    const others: Role[] = ['driver', 'cleaner'];
    for (const role of others) {
      const q = query(
        collection(as(role), 'chats'),
        where('roomId', '==', roomIdFor('buyer', 'seller')),
      );
      await assertFails(getDocs(q));
    }
  });

  it('inbox query (participants + newest first) works for every role', async () => {
    await seedFourAccounts();
    for (const [a, b] of PAIRINGS) {
      await directMessage(a, b, `${ACCOUNTS[a].label} to ${ACCOUNTS[b].label}`);
    }
    // One message per pair => each account is in exactly 3 conversations.
    const expectedInbox: Record<Role, number> = { buyer: 3, seller: 3, driver: 3, cleaner: 3 };
    for (const role of Object.keys(ACCOUNTS) as Role[]) {
      const q = query(
        collection(as(role), 'chats'),
        where('participants', 'array-contains', ACCOUNTS[role].uid),
        orderBy('timestamp', 'desc'),
        limit(100),
      );
      const snap = await getDocs(q);
      expect(snap.size).toBe(expectedInbox[role]);
    }
  });

  it('all four can post and read in community chat; anonymous cannot post', async () => {
    await seedFourAccounts();
    for (const role of Object.keys(ACCOUNTS) as Role[]) {
      seq += 1;
      await assertSucceeds(setDoc(doc(as(role), 'community_chats', `test-community-${seq}`), {
        roomId: 'comm-1',
        senderId: ACCOUNTS[role].uid,
        senderName: ACCOUNTS[role].label,
        text: `Hello community from ${ACCOUNTS[role].label}`,
        timestamp: serverTimestamp(),
      }));
    }
    const snap = await getDocs(query(
      collection(as('buyer'), 'community_chats'),
      where('roomId', '==', 'comm-1'),
      orderBy('timestamp', 'desc'),
      limit(100),
    ));
    expect(snap.size).toBe(4);

    await assertFails(setDoc(doc(anon(), 'community_chats', 'anon-1'), {
      roomId: 'comm-1', senderId: 'anon', senderName: 'Anon',
      text: 'spam', timestamp: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(anon(), 'chats', 'anon-2'), {
      roomId: roomIdFor('buyer', 'seller'),
      senderId: ACCOUNTS.buyer.uid, recipientId: ACCOUNTS.seller.uid,
      participants: [ACCOUNTS.buyer.uid, ACCOUNTS.seller.uid],
      text: 'spam', timestamp: serverTimestamp(),
    }));
  });

  it('rejects empty, over-long, forged and mis-addressed messages', async () => {
    await seedFourAccounts();
    // Empty text (UI trims, but rules must not accept it either)
    await assertFails(directMessage('buyer', 'seller', ''));
    // Over the 1000-char rule cap
    await assertFails(directMessage('buyer', 'seller', 'x'.repeat(1001)));
    // Exactly at the cap is fine, emoji included
    await assertSucceeds(directMessage('buyer', 'seller', `${'x'.repeat(995)}👋`));
    // Forged sender: Buyer cannot send as Seller
    await assertFails(setDoc(doc(as('buyer'), 'chats', 'forged-1'), {
      roomId: roomIdFor('buyer', 'seller'),
      senderId: ACCOUNTS.seller.uid, recipientId: ACCOUNTS.buyer.uid,
      participants: [ACCOUNTS.seller.uid, ACCOUNTS.buyer.uid],
      text: 'forged', timestamp: serverTimestamp(),
    }));
    // Participants must be exactly sender + recipient (no eavesdropper added)
    await assertFails(setDoc(doc(as('buyer'), 'chats', 'sneaky-1'), {
      roomId: roomIdFor('buyer', 'seller'),
      senderId: ACCOUNTS.buyer.uid, recipientId: ACCOUNTS.seller.uid,
      participants: [ACCOUNTS.buyer.uid, ACCOUNTS.seller.uid, ACCOUNTS.driver.uid],
      text: 'driver can secretly read this', timestamp: serverTimestamp(),
    }));
    // Room id must match the pair (no posting into someone else's room)
    await assertFails(setDoc(doc(as('buyer'), 'chats', 'wrong-room-1'), {
      roomId: roomIdFor('seller', 'driver'),
      senderId: ACCOUNTS.buyer.uid, recipientId: ACCOUNTS.seller.uid,
      participants: [ACCOUNTS.buyer.uid, ACCOUNTS.seller.uid],
      text: 'wrong room', timestamp: serverTimestamp(),
    }));
    // Self-chat rejected
    await assertFails(setDoc(doc(as('buyer'), 'chats', 'self-1'), {
      roomId: `${ACCOUNTS.buyer.uid}_${ACCOUNTS.buyer.uid}`,
      senderId: ACCOUNTS.buyer.uid, recipientId: ACCOUNTS.buyer.uid,
      participants: [ACCOUNTS.buyer.uid, ACCOUNTS.buyer.uid],
      text: 'talking to myself', timestamp: serverTimestamp(),
    }));
    // Community: arbitrary room rejected (only comm-1/2/3 exist)
    await assertFails(setDoc(doc(as('driver'), 'community_chats', 'room-999'), {
      roomId: 'comm-999', senderId: ACCOUNTS.driver.uid, senderName: 'Test Driver',
      text: 'wrong room', timestamp: serverTimestamp(),
    }));
    // Community: empty text and forged sender rejected
    await assertFails(setDoc(doc(as('cleaner'), 'community_chats', 'empty-1'), {
      roomId: 'comm-1', senderId: ACCOUNTS.cleaner.uid, senderName: 'Test Cleaner',
      text: '', timestamp: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(as('cleaner'), 'community_chats', 'forged-2'), {
      roomId: 'comm-1', senderId: ACCOUNTS.driver.uid, senderName: 'Test Driver',
      text: 'forged', timestamp: serverTimestamp(),
    }));
  });

  it('moderation-blocked account cannot send direct or community chat', async () => {
    await seedFourAccounts();
    await seed((db) => setDoc(doc(db, 'users', ACCOUNTS.driver.uid),
      { moderationStatus: 'temp_blocked' }, { merge: true }));
    await assertFails(directMessage('driver', 'buyer', 'blocked driver'));
    await assertFails(setDoc(doc(as('driver'), 'community_chats', 'blocked-1'), {
      roomId: 'comm-1', senderId: ACCOUNTS.driver.uid, senderName: 'Test Driver',
      text: 'blocked', timestamp: serverTimestamp(),
    }));
    // Other roles are unaffected
    await assertSucceeds(directMessage('buyer', 'cleaner', 'still fine'));
  });

  it('retry with the same client message id cannot overwrite (rules: create only)', async () => {
    await seedFourAccounts();
    const ref = () => doc(as('buyer'), 'chats', 'retry-me-1');
    const data = {
      roomId: roomIdFor('buyer', 'seller'),
      senderId: ACCOUNTS.buyer.uid, recipientId: ACCOUNTS.seller.uid,
      participants: [ACCOUNTS.buyer.uid, ACCOUNTS.seller.uid],
      text: 'sent once', timestamp: serverTimestamp(),
      readBy: [ACCOUNTS.buyer.uid],
    };
    await assertSucceeds(setDoc(ref(), data));
    // A blind retry is an update and must fail; the client therefore checks
    // existence first (see chatService / ChatView) and treats "already
    // there" as success instead of showing Failed for a delivered message.
    await assertFails(setDoc(ref(), { ...data, timestamp: serverTimestamp() }));
    const snap = await getDoc(ref());
    expect(snap.data()?.text).toBe('sent once');
  });

  it('latest-first pagination: newest 50 direct / 100 community, then load older', async () => {
    await seedFourAccounts();
    const base = Date.now() - 200_000;
    await seed(async (db) => {
      const writes: Array<Promise<unknown>> = [];
      for (let i = 1; i <= 60; i += 1) {
        writes.push(setDoc(doc(db, 'chats', `page-direct-${i}`), {
          roomId: roomIdFor('buyer', 'seller'),
          senderId: i % 2 ? ACCOUNTS.buyer.uid : ACCOUNTS.seller.uid,
          recipientId: i % 2 ? ACCOUNTS.seller.uid : ACCOUNTS.buyer.uid,
          participants: [ACCOUNTS.buyer.uid, ACCOUNTS.seller.uid],
          text: `direct ${i}`,
          timestamp: Timestamp.fromMillis(base + i * 1000),
        }));
      }
      for (let i = 1; i <= 110; i += 1) {
        writes.push(setDoc(doc(db, 'community_chats', `page-community-${i}`), {
          roomId: 'comm-1',
          senderId: ACCOUNTS.driver.uid,
          senderName: 'Test Driver',
          text: `community ${i}`,
          timestamp: Timestamp.fromMillis(base + i * 1000),
        }));
      }
      await Promise.all(writes);
    });

    const directPage = (n: number) => getDocs(query(
      collection(as('buyer'), 'chats'),
      where('roomId', '==', roomIdFor('buyer', 'seller')),
      where('participants', 'array-contains', ACCOUNTS.buyer.uid),
      orderBy('timestamp', 'desc'),
      limit(n),
    ));
    const first50 = await directPage(50);
    expect(first50.size).toBe(50);
    expect(first50.docs[0].data().text).toBe('direct 60'); // newest first
    expect(first50.docs[49].data().text).toBe('direct 11');
    const all60 = await directPage(100); // "Load older" grows the limit
    expect(all60.size).toBe(60);
    expect(all60.docs[59].data().text).toBe('direct 1');

    const communityPage = (n: number) => getDocs(query(
      collection(as('cleaner'), 'community_chats'),
      where('roomId', '==', 'comm-1'),
      orderBy('timestamp', 'desc'),
      limit(n),
    ));
    const first100 = await communityPage(100);
    expect(first100.size).toBe(100);
    expect(first100.docs[0].data().text).toBe('community 110');
    const all110 = await communityPage(200);
    expect(all110.size).toBe(110);
  });

  it('realtime: recipient listener receives a new message', async () => {
    await seedFourAccounts();
    const received = new Promise<string[]>((resolve, reject) => {
      const q = query(
        collection(as('seller'), 'chats'),
        where('roomId', '==', roomIdFor('buyer', 'seller')),
        where('participants', 'array-contains', ACCOUNTS.seller.uid),
        orderBy('timestamp', 'desc'),
        limit(50),
      );
      const timer = setTimeout(() => reject(new Error('no realtime delivery within 10s')), 10_000);
      const unsub = onSnapshot(q, (snap) => {
        const texts = snap.docs.map((d) => d.data().text as string);
        if (texts.includes('realtime hello')) {
          clearTimeout(timer);
          unsub();
          resolve(texts);
        }
      }, reject);
    });
    await directMessage('buyer', 'seller', 'realtime hello');
    await expect(received).resolves.toContain('realtime hello');
  });

  it('Phase 2 unread increments, clears on read, and read tick transitions', async () => {
    await seedFourAccounts();
    await directMessage('seller', 'buyer', 'unread one');
    await directMessage('seller', 'buyer', 'unread two');
    await directMessage('driver', 'buyer', 'unread from driver');

    const unreadFor = async (role: Role) => {
      const snap = await getDocs(query(
        collection(as(role), 'chats'),
        where('recipientId', '==', ACCOUNTS[role].uid),
        orderBy('timestamp', 'desc'),
        limit(200),
      ));
      return snap.docs.filter((d) => !(d.data().readBy || []).includes(ACCOUNTS[role].uid));
    };
    expect((await unreadFor('buyer')).length).toBe(3);
    expect((await unreadFor('seller')).length).toBe(0);

    // Buyer opens the seller thread and marks both seller messages read
    // (status-only update: readBy + readAt, exactly as ChatView does).
    const sellerMsgs = (await unreadFor('buyer')).filter((d) => d.data().senderId === ACCOUNTS.seller.uid);
    expect(sellerMsgs.length).toBe(2);
    for (const d of sellerMsgs) {
      await assertSucceeds(updateDoc(doc(as('buyer'), 'chats', d.id), {
        readBy: [ACCOUNTS.seller.uid, ACCOUNTS.buyer.uid],
        readAt: serverTimestamp(),
      }));
    }
    // Unread clears for that room; driver's message is still unread.
    const remaining = await unreadFor('buyer');
    expect(remaining.length).toBe(1);
    expect(remaining[0].data().senderId).toBe(ACCOUNTS.driver.uid);
    // Sender now sees the read tick state on their message.
    const seen = await getDoc(doc(as('seller'), 'chats', sellerMsgs[0].id));
    expect(seen.data()?.readBy).toEqual(expect.arrayContaining([ACCOUNTS.seller.uid, ACCOUNTS.buyer.uid]));
    expect(seen.data()?.readAt).toBeTruthy();
  });

  it('Phase 2 read receipts cannot be forged or used to edit a message', async () => {
    await seedFourAccounts();
    await directMessage('seller', 'buyer', 'receipt guard');
    const snap = await getDocs(query(
      collection(as('buyer'), 'chats'),
      where('recipientId', '==', ACCOUNTS.buyer.uid),
    ));
    const id = snap.docs[0].id;
    const read = { readBy: [ACCOUNTS.seller.uid, ACCOUNTS.buyer.uid], readAt: serverTimestamp() };
    // Third party cannot mark it read
    await assertFails(updateDoc(doc(as('driver'), 'chats', id), read));
    await assertFails(updateDoc(doc(as('cleaner'), 'chats', id), read));
    // Sender cannot mark their own message read for the recipient
    await assertFails(updateDoc(doc(as('seller'), 'chats', id), read));
    // Recipient cannot forge a read by someone else / add a third reader
    await assertFails(updateDoc(doc(as('buyer'), 'chats', id), {
      readBy: [ACCOUNTS.seller.uid, ACCOUNTS.driver.uid], readAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(as('buyer'), 'chats', id), {
      readBy: [ACCOUNTS.seller.uid, ACCOUNTS.buyer.uid, ACCOUNTS.driver.uid], readAt: serverTimestamp(),
    }));
    // Recipient cannot edit text/participants through the status path
    await assertFails(updateDoc(doc(as('buyer'), 'chats', id), { ...read, text: 'edited' }));
    await assertFails(updateDoc(doc(as('buyer'), 'chats', id), {
      ...read, participants: [ACCOUNTS.buyer.uid, ACCOUNTS.driver.uid],
    }));
    // A new message cannot be created already read by the recipient
    await assertFails(setDoc(doc(as('seller'), 'chats', 'pre-read-1'), {
      roomId: roomIdFor('seller', 'buyer'),
      senderId: ACCOUNTS.seller.uid, recipientId: ACCOUNTS.buyer.uid,
      participants: [ACCOUNTS.seller.uid, ACCOUNTS.buyer.uid],
      text: 'already read, honest', timestamp: serverTimestamp(),
      readBy: [ACCOUNTS.seller.uid, ACCOUNTS.buyer.uid],
    }));
    // The honest recipient mark still works after all that
    await assertSucceeds(updateDoc(doc(as('buyer'), 'chats', id), read));
  });

  it('Phase 2 legacy message without readBy can be marked read', async () => {
    await seedFourAccounts();
    await seed((db) => setDoc(doc(db, 'chats', 'legacy-1'), {
      roomId: roomIdFor('cleaner', 'buyer'),
      senderId: ACCOUNTS.cleaner.uid, recipientId: ACCOUNTS.buyer.uid,
      participants: [ACCOUNTS.cleaner.uid, ACCOUNTS.buyer.uid],
      text: 'sent before Phase 2', timestamp: Timestamp.now(),
    }));
    await assertSucceeds(updateDoc(doc(as('buyer'), 'chats', 'legacy-1'), {
      readBy: [ACCOUNTS.cleaner.uid, ACCOUNTS.buyer.uid],
      readAt: serverTimestamp(),
    }));
  });
});


// Mode matrix (Kamal, 2026-12-15): "Worker - Worker - user - user can chat".
// One KonnectS account is both user and worker; isWorkerMode is only the
// current hat. Chat must work in ALL mode combinations, both ways, with no
// mode gate on starting/reading/sending/marking-read, direct or community.
//   workerA/workerB: worker mode on
//   userA:           pure user (never a worker, mode off)
//   userB:           a worker currently in user mode (isWorker stays true
//                    after toggling, exactly as toggleWorkerMode leaves it)
const MODE_ACCOUNTS = {
  workerA: {
    uid: 'test-worker-a', label: 'Test Worker A',
    profile: { isWorker: true, isWorkerMode: true, workerType: 'cleaner' },
  },
  workerB: {
    uid: 'test-worker-b', label: 'Test Worker B',
    profile: { isWorker: true, isWorkerMode: true, workerType: 'cab_owner' },
  },
  userA: {
    uid: 'test-user-a', label: 'Test User A',
    profile: { isWorker: false, isWorkerMode: false },
  },
  userB: {
    uid: 'test-user-b', label: 'Test User B',
    profile: { isWorker: true, isWorkerMode: false, workerType: 'cleaner' },
  },
} as const;
type ModeRole = keyof typeof MODE_ACCOUNTS;

const asMode = (role: ModeRole) =>
  env.authenticatedContext(MODE_ACCOUNTS[role].uid, { email: `${MODE_ACCOUNTS[role].uid}@example.com` }).firestore();

async function seedModeAccounts() {
  await seed(async (db) => {
    for (const a of Object.values(MODE_ACCOUNTS)) {
      await setDoc(doc(db, 'users', a.uid), {
        uid: a.uid,
        email: `${a.uid}@example.com`,
        username: a.uid,
        fullName: a.label,
        createdAt: Timestamp.now(),
        rewardsPoints: 0,
        ...a.profile,
      });
    }
  });
}

async function modeMessage(from: ModeRole, to: ModeRole, text: string) {
  seq += 1;
  const id = `test-mode-msg-${seq}`;
  const roomId = [MODE_ACCOUNTS[from].uid, MODE_ACCOUNTS[to].uid].sort().join('_');
  await assertSucceeds(setDoc(doc(asMode(from), 'chats', id), {
    roomId,
    senderId: MODE_ACCOUNTS[from].uid,
    recipientId: MODE_ACCOUNTS[to].uid,
    participants: [MODE_ACCOUNTS[from].uid, MODE_ACCOUNTS[to].uid],
    text,
    timestamp: serverTimestamp(),
    readBy: [MODE_ACCOUNTS[from].uid],
  }));
  return { id, roomId };
}

const MODE_PAIRINGS: Array<[ModeRole, ModeRole, string]> = [
  ['workerA', 'workerB', 'Worker-Worker'],
  ['userA', 'userB', 'User-User'],
  ['workerA', 'userB', 'Worker-User'],
  ['userA', 'workerB', 'User-Worker'],
];

describe('mode matrix: Worker-Worker, User-User, Worker-User can chat', () => {
  it.each(MODE_PAIRINGS)('%s <-> %s (%s) chat both ways, unread then Seen, third party blocked', async (a, b) => {
    await seedModeAccounts();
    const first = await modeMessage(a, b, `Hi from ${MODE_ACCOUNTS[a].label}`);
    await modeMessage(b, a, `Reply from ${MODE_ACCOUNTS[b].label}`);

    // Both can read the thread (inbox/thread query shape used by ChatView).
    for (const role of [a, b]) {
      const snap = await getDocs(query(
        collection(asMode(role), 'chats'),
        where('roomId', '==', first.roomId),
        where('participants', 'array-contains', MODE_ACCOUNTS[role].uid),
        orderBy('timestamp', 'desc'),
        limit(50),
      ));
      expect(snap.size).toBe(2);
    }

    // Unread for the recipient, then marking read flips it to Seen
    // (single-tick logic reads exactly this readBy state).
    const before = await getDoc(doc(asMode(a), 'chats', first.id));
    expect(before.data()?.readBy).toEqual([MODE_ACCOUNTS[a].uid]);
    await assertSucceeds(updateDoc(doc(asMode(b), 'chats', first.id), {
      readBy: [MODE_ACCOUNTS[a].uid, MODE_ACCOUNTS[b].uid],
      readAt: serverTimestamp(),
    }));
    const after = await getDoc(doc(asMode(a), 'chats', first.id));
    expect(after.data()?.readBy).toEqual(
      expect.arrayContaining([MODE_ACCOUNTS[a].uid, MODE_ACCOUNTS[b].uid]),
    );

    // A third account, whatever its mode, cannot read or mark the thread.
    const third = (Object.keys(MODE_ACCOUNTS) as ModeRole[]).find((r) => r !== a && r !== b)!;
    await assertFails(getDocs(query(
      collection(asMode(third), 'chats'),
      where('roomId', '==', first.roomId),
    )));
    await assertFails(updateDoc(doc(asMode(third), 'chats', first.id), {
      readBy: [MODE_ACCOUNTS[a].uid, MODE_ACCOUNTS[third].uid],
      readAt: serverTimestamp(),
    }));
  });

  it('all mode accounts can post and read in community chat', async () => {
    await seedModeAccounts();
    for (const role of Object.keys(MODE_ACCOUNTS) as ModeRole[]) {
      seq += 1;
      await assertSucceeds(setDoc(doc(asMode(role), 'community_chats', `test-mode-community-${seq}`), {
        roomId: 'comm-1',
        senderId: MODE_ACCOUNTS[role].uid,
        senderName: MODE_ACCOUNTS[role].label,
        text: `Community hello from ${MODE_ACCOUNTS[role].label}`,
        timestamp: serverTimestamp(),
      }));
    }
    for (const role of Object.keys(MODE_ACCOUNTS) as ModeRole[]) {
      const snap = await getDocs(query(
        collection(asMode(role), 'community_chats'),
        where('roomId', '==', 'comm-1'),
        orderBy('timestamp', 'desc'),
        limit(100),
      ));
      expect(snap.size).toBe(4);
    }
  });

  it('people directory: every mode can mirror its profile and list everyone', async () => {
    await seedModeAccounts();
    // Exactly the mirror ChatView writes on opening the inbox, per mode.
    for (const role of Object.keys(MODE_ACCOUNTS) as ModeRole[]) {
      const a = MODE_ACCOUNTS[role];
      await assertSucceeds(setDoc(doc(asMode(role), 'public_profiles', a.uid), {
        uid: a.uid,
        username: a.uid,
        fullName: a.label,
        isWorker: a.profile.isWorker,
        isWorkerMode: a.profile.isWorkerMode,
        ...('workerType' in a.profile ? { workerType: a.profile.workerType } : {}),
        rating: 0,
        reviewCount: 0,
        verificationStatus: '',
        isPremiumWorker: false,
        featured: false,
        updatedAt: serverTimestamp(),
      }, { merge: true }));
    }
    // Directory list (limit 100, as ChatView queries) works in both modes
    // and contains worker-mode and user-mode people alike.
    for (const role of Object.keys(MODE_ACCOUNTS) as ModeRole[]) {
      const snap = await getDocs(query(collection(asMode(role), 'public_profiles'), limit(100)));
      const ids = snap.docs.map((d) => d.id).sort();
      expect(ids).toEqual(Object.values(MODE_ACCOUNTS).map((a) => a.uid).sort());
    }
    // Mode in the directory cannot be forged either way.
    await assertFails(setDoc(doc(asMode('userA'), 'public_profiles', MODE_ACCOUNTS.userA.uid), {
      uid: MODE_ACCOUNTS.userA.uid, username: MODE_ACCOUNTS.userA.uid,
      isWorker: false, isWorkerMode: true, updatedAt: serverTimestamp(),
    }, { merge: true }));
    await assertFails(setDoc(doc(asMode('workerA'), 'public_profiles', MODE_ACCOUNTS.workerA.uid), {
      uid: MODE_ACCOUNTS.workerA.uid, username: MODE_ACCOUNTS.workerA.uid,
      isWorker: true, isWorkerMode: false, updatedAt: serverTimestamp(),
    }, { merge: true }));
  });
});


// Phase 3: typing, presence, block/report/mute. Same four accounts; every
// new collection is own-write only and expiry/forgery shapes are rejected.
describe('Phase 3 typing, presence, block, report, mute', () => {
  const typingDoc = (from: Role, to: Role, expiresInMs = 5000) => ({
    uid: ACCOUNTS[from].uid,
    roomId: roomIdFor(from, to),
    displayName: ACCOUNTS[from].label,
    participants: [ACCOUNTS[from].uid, ACCOUNTS[to].uid],
    typing: true,
    updatedAt: serverTimestamp(),
    expiresAt: Timestamp.fromMillis(Date.now() + expiresInMs),
  });

  it('direct typing: participant reads, third party cannot, forgery/expiry rejected', async () => {
    await seedFourAccounts();
    const id = `${roomIdFor('buyer', 'seller')}__${ACCOUNTS.buyer.uid}`;
    await assertSucceeds(setDoc(doc(as('buyer'), 'chat_typing', id), typingDoc('buyer', 'seller')));
    // Counterpart sees it; a third account cannot get or list direct typing.
    await assertSucceeds(getDoc(doc(as('seller'), 'chat_typing', id)));
    await assertFails(getDoc(doc(as('driver'), 'chat_typing', id)));
    await assertFails(getDocs(query(collection(as('driver'), 'chat_typing'), limit(10))));
    // Cannot write typing as someone else, or with a mismatched doc id.
    await assertFails(setDoc(doc(as('seller'), 'chat_typing', id), typingDoc('buyer', 'seller')));
    await assertFails(setDoc(doc(as('buyer'), 'chat_typing', 'wrong-id'), typingDoc('buyer', 'seller')));
    // Expiry must be in the near future: far-future and past are rejected.
    await assertFails(setDoc(doc(as('buyer'), 'chat_typing', id), typingDoc('buyer', 'seller', 10 * 60 * 1000)));
    await assertFails(setDoc(doc(as('buyer'), 'chat_typing', id), typingDoc('buyer', 'seller', -1000)));
    // Extra keys rejected; anonymous cannot type; owner can clear (delete).
    await assertFails(setDoc(doc(as('buyer'), 'chat_typing', id),
      { ...typingDoc('buyer', 'seller'), text: 'sneaky' }));
    await assertFails(setDoc(doc(anon(), 'chat_typing', id), typingDoc('buyer', 'seller')));
    await assertFails(deleteDoc(doc(as('seller'), 'chat_typing', id)));
    await assertSucceeds(deleteDoc(doc(as('buyer'), 'chat_typing', id)));
  });

  it('community typing: all four can write/read, wrong room rejected', async () => {
    await seedFourAccounts();
    for (const role of Object.keys(ACCOUNTS) as Role[]) {
      await assertSucceeds(setDoc(
        doc(as(role), 'community_typing', `comm-1__${ACCOUNTS[role].uid}`),
        {
          uid: ACCOUNTS[role].uid, roomId: 'comm-1',
          displayName: ACCOUNTS[role].label, typing: true,
          updatedAt: serverTimestamp(),
          expiresAt: Timestamp.fromMillis(Date.now() + 5000),
        },
      ));
    }
    const snap = await getDocs(query(
      collection(as('buyer'), 'community_typing'),
      where('roomId', '==', 'comm-1'), limit(50),
    ));
    expect(snap.size).toBe(4);
    await assertFails(setDoc(
      doc(as('buyer'), 'community_typing', `comm-99__${ACCOUNTS.buyer.uid}`),
      {
        uid: ACCOUNTS.buyer.uid, roomId: 'comm-99', displayName: 'Test Buyer',
        typing: true, updatedAt: serverTimestamp(),
        expiresAt: Timestamp.fromMillis(Date.now() + 5000),
      },
    ));
  });

  it('presence: self heartbeat only, signed-in read, stale expiry shape validated', async () => {
    await seedFourAccounts();
    const presence = (role: Role, expiresInMs = 75000) => ({
      uid: ACCOUNTS[role].uid, state: 'online',
      lastSeenAt: serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + expiresInMs),
    });
    await assertSucceeds(setDoc(doc(as('driver'), 'chat_presence', ACCOUNTS.driver.uid), presence('driver')));
    // Counterpart / people directory (signed-in) can read; anonymous cannot.
    await assertSucceeds(getDoc(doc(as('buyer'), 'chat_presence', ACCOUNTS.driver.uid)));
    await assertFails(getDoc(doc(anon(), 'chat_presence', ACCOUNTS.driver.uid)));
    // Cannot forge someone else's presence or claim far-future online.
    await assertFails(setDoc(doc(as('buyer'), 'chat_presence', ACCOUNTS.driver.uid), presence('driver')));
    await assertFails(setDoc(doc(as('driver'), 'chat_presence', ACCOUNTS.driver.uid),
      presence('driver', 24 * 60 * 60 * 1000)));
    await assertFails(setDoc(doc(as('driver'), 'chat_presence', ACCOUNTS.driver.uid),
      { ...presence('driver'), state: 'invisible' }));
  });

  it('block is symmetric for direct chat; unblock restores; block doc is private', async () => {
    await seedFourAccounts();
    await assertSucceeds(directMessage('seller', 'buyer', 'before block'));
    const blockId = `${ACCOUNTS.buyer.uid}__${ACCOUNTS.seller.uid}`;
    await assertSucceeds(setDoc(doc(as('buyer'), 'chat_blocks', blockId), {
      blockerId: ACCOUNTS.buyer.uid, blockedId: ACCOUNTS.seller.uid,
      createdAt: serverTimestamp(),
    }));
    // Blocked user cannot send to blocker, and blocker cannot send either
    // (symmetric until unblock). Other pairs are unaffected.
    await assertFails(directMessage('seller', 'buyer', 'hello?'));
    await assertFails(directMessage('buyer', 'seller', 'changed my mind'));
    await assertSucceeds(directMessage('driver', 'buyer', 'still fine'));
    await assertSucceeds(directMessage('seller', 'driver', 'also fine'));
    // The blocked person cannot read/list the block; only the blocker can.
    await assertFails(getDoc(doc(as('seller'), 'chat_blocks', blockId)));
    const mine = await getDocs(query(
      collection(as('buyer'), 'chat_blocks'),
      where('blockerId', '==', ACCOUNTS.buyer.uid), limit(10),
    ));
    expect(mine.size).toBe(1);
    // Cannot forge a block in someone else's name, block yourself, or
    // unblock someone else's block.
    await assertFails(setDoc(doc(as('seller'), 'chat_blocks',
      `${ACCOUNTS.driver.uid}__${ACCOUNTS.buyer.uid}`), {
      blockerId: ACCOUNTS.driver.uid, blockedId: ACCOUNTS.buyer.uid,
      createdAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(as('buyer'), 'chat_blocks',
      `${ACCOUNTS.buyer.uid}__${ACCOUNTS.buyer.uid}`), {
      blockerId: ACCOUNTS.buyer.uid, blockedId: ACCOUNTS.buyer.uid,
      createdAt: serverTimestamp(),
    }));
    await assertFails(deleteDoc(doc(as('seller'), 'chat_blocks', blockId)));
    // Unblock restores both directions.
    await assertSucceeds(deleteDoc(doc(as('buyer'), 'chat_blocks', blockId)));
    await assertSucceeds(directMessage('seller', 'buyer', 'after unblock'));
    await assertSucceeds(directMessage('buyer', 'seller', 'welcome back'));
  });

  it('report: reporter-only create/read, forgery and third-party read rejected', async () => {
    await seedFourAccounts();
    const report = {
      reporterId: ACCOUNTS.buyer.uid, reportedId: ACCOUNTS.seller.uid,
      roomId: roomIdFor('buyer', 'seller'), reason: 'spam',
      messageId: 'test-msg-1', details: 'junk links', status: 'open',
      createdAt: serverTimestamp(),
    };
    await assertSucceeds(setDoc(doc(as('buyer'), 'chat_reports', 'report-1'), report));
    await assertSucceeds(getDoc(doc(as('buyer'), 'chat_reports', 'report-1')));
    // Reported person and third parties cannot read it.
    await assertFails(getDoc(doc(as('seller'), 'chat_reports', 'report-1')));
    await assertFails(getDoc(doc(as('driver'), 'chat_reports', 'report-1')));
    // Cannot forge the reporter, report yourself, or use a bad reason/status.
    await assertFails(setDoc(doc(as('seller'), 'chat_reports', 'report-2'), report));
    await assertFails(setDoc(doc(as('buyer'), 'chat_reports', 'report-3'),
      { ...report, reportedId: ACCOUNTS.buyer.uid }));
    await assertFails(setDoc(doc(as('buyer'), 'chat_reports', 'report-4'),
      { ...report, reason: 'rude' }));
    await assertFails(setDoc(doc(as('buyer'), 'chat_reports', 'report-5'),
      { ...report, status: 'closed' }));
    // Reports are immutable for clients.
    await assertFails(updateDoc(doc(as('buyer'), 'chat_reports', 'report-1'), { status: 'closed' }));
    await assertFails(deleteDoc(doc(as('buyer'), 'chat_reports', 'report-1')));
  });

  it('mute is per-user only and isolated from the other participant', async () => {
    await seedFourAccounts();
    const roomId = roomIdFor('buyer', 'seller');
    const muteId = `${ACCOUNTS.buyer.uid}__${roomId}`;
    await assertSucceeds(setDoc(doc(as('buyer'), 'chat_mutes', muteId), {
      uid: ACCOUNTS.buyer.uid, roomId, muted: true, updatedAt: serverTimestamp(),
    }));
    // Seller cannot read, change or delete buyer's mute, and has no mute
    // of their own until they set one (isolation).
    await assertFails(getDoc(doc(as('seller'), 'chat_mutes', muteId)));
    await assertFails(setDoc(doc(as('seller'), 'chat_mutes', muteId), {
      uid: ACCOUNTS.buyer.uid, roomId, muted: false, updatedAt: serverTimestamp(),
    }));
    await assertFails(deleteDoc(doc(as('seller'), 'chat_mutes', muteId)));
    const sellerMutes = await getDocs(query(
      collection(as('seller'), 'chat_mutes'),
      where('uid', '==', ACCOUNTS.seller.uid), limit(10),
    ));
    expect(sellerMutes.size).toBe(0);
    // Muting does not block messages either way; buyer can unmute.
    await assertSucceeds(directMessage('seller', 'buyer', 'muted but delivered'));
    await assertSucceeds(setDoc(doc(as('buyer'), 'chat_mutes', muteId), {
      uid: ACCOUNTS.buyer.uid, roomId, muted: false, updatedAt: serverTimestamp(),
    }));
  });
});
