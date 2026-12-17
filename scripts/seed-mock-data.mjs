#!/usr/bin/env node
/**
 * Seeds the LOCAL Firebase emulators with mock workers, customers and
 * Showcase portfolios, plus the reviews, bookings and saved workers that tie
 * them together. The data itself is in scripts/mock-data/data.mjs.
 *
 * Safety:
 * - Refuses to run unless MOCK_DATA_EMULATOR=1 is set.
 * - Talks only to the 127.0.0.1 emulator ports (Auth 9099, Firestore 8085,
 *   Storage 9199) of project demo-konnects. It cannot reach production.
 * - Every account shares the password in MOCK_DATA_PASSWORD. Choose one in
 *   your shell; never commit it or reuse it anywhere real.
 *
 * It writes with security rules disabled, the way an admin or a Cloud
 * Function would, because clients cannot set trust fields (rating,
 * reviewCount, verified) or backdate createdAt. Every document still has the
 * shape the app and firestore.rules expect. IDs are fixed, so running it
 * again overwrites the same mock data instead of adding copies.
 *
 * Usage (from the repo root):
 *   npm run emulators:start                          # terminal 1
 *   MOCK_DATA_EMULATOR=1 MOCK_DATA_PASSWORD='<choose one>' \
 *     npm run seed:mock                              # terminal 2
 *   cd konnects && VITE_USE_FIREBASE_EMULATORS=true npm run dev
 *
 * Restarting the emulators wipes the data; run the seed again.
 */
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, Timestamp } from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  AREAS, BOOKINGS, CUSTOMERS, PORTFOLIO, REVIEWS, SAVED_WORKERS, TRADE_STYLE, WORKERS,
} from './mock-data/data.mjs';
import { placeholderPhoto } from './mock-data/placeholderPhoto.mjs';

const PROJECT = 'demo-konnects';
const HOST = '127.0.0.1';
const PORTS = { auth: 9099, firestore: 8085, storage: 9199 };
const BUCKET = `${PROJECT}.appspot.com`; // the bucket the app uses under emulators (konnects/src/lib/firebase.ts)

if (process.env.MOCK_DATA_EMULATOR !== '1') {
  console.error('Refusing: set MOCK_DATA_EMULATOR=1 (local emulators only, never production).');
  process.exit(1);
}
const password = process.env.MOCK_DATA_PASSWORD;
if (!password || password.length < 8) {
  console.error('Refusing: set MOCK_DATA_PASSWORD (8+ characters, emulator only, never committed).');
  process.exit(1);
}

// ---------- helpers ----------

// Same algorithm as encodeGeohash in konnects/src/features/showcase/geo.ts.
// Inlined because Node 22 cannot import that .ts file without a build step.
const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';
function encodeGeohash(lat, lng, precision) {
  let latMin = -90, latMax = 90, lngMin = -180, lngMax = 180;
  let hash = '', bit = 0, ch = 0, even = true;
  while (hash.length < precision) {
    if (even) {
      const mid = (lngMin + lngMax) / 2;
      if (lng >= mid) { ch = (ch << 1) | 1; lngMin = mid; } else { ch <<= 1; lngMax = mid; }
    } else {
      const mid = (latMin + latMax) / 2;
      if (lat >= mid) { ch = (ch << 1) | 1; latMin = mid; } else { ch <<= 1; latMax = mid; }
    }
    even = !even;
    if (++bit === 5) { hash += BASE32[ch]; bit = 0; ch = 0; }
  }
  return hash;
}
// tests/rules/portfolioFixtures.ts uses geohash "gcpuu" for SW11.
if (encodeGeohash(AREAS.SW11.lat, AREAS.SW11.lng, 5) !== 'gcpuu') throw new Error('Geohash self-check failed');

const now = Date.now();
const DAY = 24 * 60 * 60 * 1000;
/** A timestamp `days` days ago, nudged by `minutes` so items made the same day still sort. */
const ago = (days, minutes = 0) => Timestamp.fromMillis(now - days * DAY - minutes * 60 * 1000);

const workerUid = (key) => `mock-worker-${key}`;
const customerUid = (key) => `mock-customer-${key}`;
const emailFor = (key) => `mock-${key}@example.com`;
const usernameFor = (p) => `${p.firstName}_${p.lastName}`.toLowerCase();
const fullNameFor = (p) => `${p.firstName} ${p.lastName}`;
const byKey = (list) => Object.fromEntries(list.map((p) => [p.key, p]));
const workers = byKey(WORKERS);
const customers = byKey(CUSTOMERS);

// Ofcom reserves 07700 900000-900999 for drama use, so these can never reach a real person.
// Real accounts must prove a number by SMS (firestore.rules), or the app shows the "Add your
// mobile number" prompt. The seed writes with rules off, so mock accounts skip that prompt.
const mobiles = Object.fromEntries([...WORKERS, ...CUSTOMERS].map((p, i) => [p.key, `+447700900${String(100 + i)}`]));

function area(outcode) {
  const a = AREAS[outcode];
  if (!a) throw new Error(`Unknown district ${outcode}`);
  const geohash5 = encodeGeohash(a.lat, a.lng, 5);
  return { ...a, outcode, geohash5, geo4: geohash5.slice(0, 4), geo3: geohash5.slice(0, 3) };
}

// ---------- Auth emulator (admin REST API, "owner" token works only on the emulator) ----------

async function authAdmin(path, body) {
  const res = await fetch(`http://${HOST}:${PORTS.auth}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, message: json?.error?.message ?? '' };
}

/** Creates the account with a fixed uid, or resets its name and password if it is already there. */
async function upsertAuthUser(uid, email, displayName) {
  const account = { localId: uid, email, password, displayName, emailVerified: true };
  const created = await authAdmin('accounts', account);
  if (created.ok) return;
  if (!/DUPLICATE_LOCAL_ID|EMAIL_EXISTS/.test(created.message)) {
    throw new Error(`Auth emulator refused ${email}: ${created.message || 'is it running on port 9099?'}`);
  }
  const updated = await authAdmin('accounts:update', account);
  if (!updated.ok) throw new Error(`Auth emulator could not update ${email}: ${updated.message}`);
}

// ---------- documents ----------

function userDoc(uid, person, extra) {
  const a = area(person.outcode);
  return {
    uid,
    email: emailFor(person.key),
    username: usernameFor(person),
    firstName: person.firstName,
    lastName: person.lastName,
    fullName: fullNameFor(person),
    displayName: fullNameFor(person),
    mobileNumber: mobiles[person.key],
    rewardsPoints: person.rewardsPoints ?? 0,
    referralCode: `MOCK${person.key.toUpperCase()}`,
    hasCompletedOnboarding: true,
    hasCompletedTour: true,
    requiresEmailVerification: false,
    neighborhood: { name: a.name, radiusKm: 5 },
    // District centre only, never a street address.
    location: { lat: a.lat, lng: a.lng, address: `${a.name}, ${a.outcode}` },
    createdAt: ago(person.joinedDaysAgo),
    updatedAt: ago(0),
    ...extra,
  };
}

/** Mirrors publicProfileFields() in konnects/src/features/profile/publicProfile.ts. */
function publicProfileDoc(user) {
  const fields = {
    uid: user.uid,
    username: user.username,
    fullName: user.fullName,
    isWorker: Boolean(user.isWorker),
    isWorkerMode: Boolean(user.isWorkerMode),
    rating: user.rating || 0,
    reviewCount: user.reviewCount || 0,
    verificationStatus: user.verificationStatus || '',
    isPremiumWorker: Boolean(user.isPremiumWorker),
    featured: Boolean(user.featured),
    updatedAt: ago(0),
  };
  if (user.workerType) fields.workerType = user.workerType;
  if (user.isWorker && user.hourlyRate > 0) fields.hourlyRate = user.hourlyRate;
  return fields;
}

/** The checks firestore.rules makes on a portfolio item (section 23), so bad mock data fails here, not in the app. */
function assertValidItem(id, item) {
  const fail = (why) => { throw new Error(`Portfolio item ${id}: ${why}`); };
  if (!TRADE_STYLE[item.trade]) fail(`unknown trade ${item.trade}`);
  if (item.title.length < 1 || item.title.length > 80) fail('title must be 1-80 characters');
  if (item.caption.length > 500) fail('caption over 500 characters');
  if (item.timeTaken.length > 40 || item.priceRange.length > 40) fail('timeTaken/priceRange over 40 characters');
  if (item.area.length < 2 || item.area.length > 40) fail('area must be 2-40 characters');
  if (!/^[A-Z]{1,2}[0-9][A-Z0-9]?$/.test(item.outcode)) fail('bad outcode');
  const hasPair = Boolean(item.before && item.after);
  if (hasPair ? item.photos.length > 4 : item.photos.length < 1 || item.photos.length > 6) {
    fail('needs 1-6 photos, or a before/after pair plus up to 4');
  }
}

// ---------- run ----------

const env = await initializeTestEnvironment({
  projectId: PROJECT,
  firestore: { host: HOST, port: PORTS.firestore },
  storage: { host: HOST, port: PORTS.storage },
});

const summary = [];
try {
  // Accounts first, so a missing Auth emulator stops the run before anything is written.
  for (const w of WORKERS) await upsertAuthUser(workerUid(w.key), emailFor(w.key), fullNameFor(w));
  for (const c of CUSTOMERS) await upsertAuthUser(customerUid(c.key), emailFor(c.key), fullNameFor(c));

  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const storage = ctx.storage(`gs://${BUCKET}`);

    // Reviews, and the rating each worker gets from them.
    const ratings = {};
    for (const [workerKey, reviews] of Object.entries(REVIEWS)) {
      for (const [customerKey, rating, comment, daysAgo] of reviews) {
        const customer = customers[customerKey];
        await setDoc(doc(db, 'reviews', `mock-review-${workerKey}-${customerKey}`), {
          providerId: workerUid(workerKey),
          userId: customerUid(customerKey),
          reviewerName: usernameFor(customer),
          rating,
          comment,
          isVerified: true,
          createdAt: ago(daysAgo),
        });
      }
      const total = reviews.reduce((sum, r) => sum + r[1], 0);
      ratings[workerKey] = { rating: Math.round((total / reviews.length) * 10) / 10, reviewCount: reviews.length };
    }

    // Workers.
    for (const w of WORKERS) {
      const uid = workerUid(w.key);
      const user = userDoc(uid, w, {
        onboardingRole: 'service_provider',
        isWorker: true,
        isWorkerMode: w.isWorkerMode ?? true,
        workerType: w.workerType,
        ...(w.verificationStatus ? { verificationStatus: w.verificationStatus } : {}),
        rating: ratings[w.key]?.rating ?? 0,
        reviewCount: ratings[w.key]?.reviewCount ?? 0,
        hourlyRate: w.hourlyRate,
        skills: w.skills,
        bio: w.bio,
        availabilityStatus: w.availabilityStatus,
        isOnline: false,
        isPremiumWorker: Boolean(w.isPremiumWorker),
        featured: Boolean(w.featured),
      });
      await setDoc(doc(db, 'users', uid), user);
      await setDoc(doc(db, 'public_profiles', uid), publicProfileDoc(user));
      await setDoc(doc(db, 'login_index', `u_${encodeURIComponent(user.username)}`), { uid, username: user.username });
      summary.push({ name: user.fullName, role: `worker (${w.trade}${user.isWorkerMode ? '' : ', in customer mode'})`, email: user.email, uid });
    }

    // Customers and the workers they saved.
    for (const c of CUSTOMERS) {
      const uid = customerUid(c.key);
      const user = userDoc(uid, c, { onboardingRole: 'community_member', isWorker: false, isWorkerMode: false });
      await setDoc(doc(db, 'users', uid), user);
      await setDoc(doc(db, 'public_profiles', uid), publicProfileDoc(user));
      await setDoc(doc(db, 'login_index', `u_${encodeURIComponent(user.username)}`), { uid, username: user.username });
      for (const [i, workerKey] of (SAVED_WORKERS[c.key] ?? []).entries()) {
        await setDoc(doc(db, 'users', uid, 'saved_workers', workerUid(workerKey)), { createdAt: ago(5 + i) });
      }
      summary.push({ name: user.fullName, role: 'customer', email: user.email, uid });
    }

    // Showcase portfolio items, with placeholder photos uploaded to Storage.
    let itemCount = 0;
    let photoCount = 0;
    for (const [workerKey, items] of Object.entries(PORTFOLIO)) {
      const w = workers[workerKey];
      const uid = workerUid(workerKey);
      const a = area(w.outcode);
      for (const [n, spec] of items.entries()) {
        const id = `mock-${workerKey}-${spec.slug}`;
        const trade = spec.trade ?? w.trade;
        const style = TRADE_STYLE[trade];
        const upload = async (file, kind, index) => {
          const path = `portfolio/${uid}/${id}/${file}`;
          const bytes = placeholderPhoto({ color: style.color, trade: style.label, kind, index, seed: path });
          const fileRef = ref(storage, path);
          await uploadBytes(fileRef, bytes, { contentType: 'image/jpeg', cacheControl: 'public,max-age=31536000,immutable' });
          photoCount++;
          return { path, url: await getDownloadURL(fileRef) };
        };
        const pair = spec.pair
          ? { before: await upload('before.jpg', 'before'), after: await upload('after.jpg', 'after') }
          : {};
        const photos = [];
        for (let i = 0; i < (spec.photos ?? 0); i++) photos.push(await upload(`${i}.jpg`, 'photo', i + 1));
        const item = {
          workerId: uid,
          trade,
          title: spec.title,
          caption: spec.caption ?? '',
          photos,
          ...pair,
          area: a.area,
          outcode: a.outcode,
          geohash5: a.geohash5,
          geo4: a.geo4,
          geo3: a.geo3,
          timeTaken: spec.timeTaken ?? '',
          priceRange: spec.priceRange ?? '',
          status: 'live',
          createdAt: ago(spec.daysAgo, n),
        };
        assertValidItem(id, item);
        await setDoc(doc(db, 'portfolio_items', id), item);
        itemCount++;
      }
    }

    // Bookings between customers and workers, in every status.
    for (const b of BOOKINGS) {
      const customer = customers[b.customer];
      const a = area(customer.outcode);
      const createdAt = ago(b.daysAgo, 30);
      await setDoc(doc(db, 'bookings', `mock-booking-${b.slug}`), {
        customerId: customerUid(b.customer),
        ...(b.worker ? { workerId: workerUid(b.worker) } : {}),
        serviceType: b.serviceType,
        status: b.status,
        description: b.description,
        location: { lat: a.lat, lng: a.lng, address: `${a.name}, ${a.outcode}` },
        ...(b.price !== undefined ? { price: b.price } : {}),
        ...(b.suggestedPrice !== undefined ? { suggestedPrice: b.suggestedPrice } : {}),
        expiresAt: Timestamp.fromMillis(createdAt.toMillis() + DAY),
        createdAt,
        updatedAt: ago(Math.max(0, b.daysAgo - 1)),
      });
    }

    const reviewCount = Object.values(REVIEWS).reduce((sum, r) => sum + r.length, 0);
    const savedCount = Object.values(SAVED_WORKERS).reduce((sum, s) => sum + s.length, 0);
    console.log(`Seeded ${WORKERS.length} workers, ${CUSTOMERS.length} customers, ${itemCount} Showcase items (${photoCount} photos), ` +
      `${reviewCount} reviews, ${BOOKINGS.length} bookings and ${savedCount} saved workers.`);
  });
} finally {
  await env.cleanup();
}

console.table(summary);
console.log('Sign in with any email above and the MOCK_DATA_PASSWORD you chose. All data is in the local emulators only (demo-konnects).');
process.exit(0);
