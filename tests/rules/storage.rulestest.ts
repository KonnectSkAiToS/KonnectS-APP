import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteObject, getBytes, ref, uploadBytes } from 'firebase/storage';

// Storage paths not covered elsewhere: profile_pictures/{uid}
// (konnects/src/features/profile/profilePhoto.ts), listing photo limits and
// deletes, and the deny-by-default catch-all. Portfolio, verification and
// seller ID paths are covered in portfolio/verification/seller-compliance
// tests. Run with: npm run test:rules

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-konnects',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
    storage: { rules: readFileSync('storage.rules', 'utf8') },
  });
});
afterAll(async () => { await env?.cleanup(); });
beforeEach(async () => { await env.clearStorage(); });

const ctx = (uid: string, claims: Record<string, unknown> = {}) =>
  env.authenticatedContext(uid, { email: `${uid}@example.com`, ...claims });
const guest = (uid = 'sam') =>
  env.authenticatedContext(uid, { firebase: { sign_in_provider: 'anonymous' } });
const signedOut = () => env.unauthenticatedContext();
const img = (bytes = 1024) => new Uint8Array(bytes).fill(1);

describe('storage: profile pictures', () => {
  const pic = (uid: string, c = ctx(uid)) => ref(c.storage(), `profile_pictures/${uid}`);

  it('lets the owner upload, replace, read and delete their own picture', async () => {
    await assertSucceeds(uploadBytes(pic('sam'), img(), { contentType: 'image/jpeg' }));
    await assertSucceeds(uploadBytes(pic('sam'), img(), { contentType: 'image/png' }));
    await assertSucceeds(getBytes(pic('sam', ctx('cora')))); // signed-in people see avatars
    await assertSucceeds(deleteObject(pic('sam')));
  });

  it('blocks other users, guests, signed-out visitors and bad files', async () => {
    await assertSucceeds(uploadBytes(pic('sam'), img(), { contentType: 'image/jpeg' }));
    await assertFails(uploadBytes(pic('sam', ctx('mallory')), img(), { contentType: 'image/jpeg' }));
    await assertFails(deleteObject(pic('sam', ctx('mallory'))));
    await assertFails(uploadBytes(pic('sam', guest('sam')), img(), { contentType: 'image/jpeg' }));
    await assertFails(deleteObject(pic('sam', guest('sam'))));
    await assertFails(uploadBytes(pic('sam', signedOut()), img(), { contentType: 'image/jpeg' }));
    await assertFails(getBytes(pic('sam', signedOut())));
    await assertFails(uploadBytes(pic('sam'), img(), { contentType: 'image/svg+xml' }));
    await assertFails(uploadBytes(pic('sam'), new Uint8Array(0), { contentType: 'image/jpeg' }));
    await assertFails(uploadBytes(pic('sam'), img(5 * 1024 * 1024 + 1), { contentType: 'image/jpeg' }));
  });
});

describe('storage: marketplace listing photos (limits and deletes)', () => {
  const file = (name: string, c = ctx('sam')) => ref(c.storage(), `listings/sam/${name}`);

  it('blocks oversized files and odd names; only the owner deletes', async () => {
    await assertSucceeds(uploadBytes(file('a.jpg'), img(), { contentType: 'image/jpeg' }));
    await assertFails(uploadBytes(file('big.jpg'), img(5 * 1024 * 1024), { contentType: 'image/jpeg' }));
    await assertFails(uploadBytes(file('a b.jpg'), img(), { contentType: 'image/jpeg' }));
    await assertFails(deleteObject(file('a.jpg', ctx('mallory'))));
    await assertFails(deleteObject(file('a.jpg', guest('sam'))));
    await assertSucceeds(deleteObject(file('a.jpg')));
  });
});

describe('storage: everything else is denied', () => {
  it('denies unknown and over-nested paths to everyone, admins included', async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      await uploadBytes(ref(c.storage(), 'misc/sam/x.jpg'), img(), { contentType: 'image/jpeg' });
    });
    for (const c of [ctx('sam'), ctx('boss', { admin: true }), guest('sam'), signedOut()]) {
      await assertFails(getBytes(ref(c.storage(), 'misc/sam/x.jpg')));
      await assertFails(uploadBytes(ref(c.storage(), 'misc/sam/y.jpg'), img(), { contentType: 'image/jpeg' }));
      await assertFails(deleteObject(ref(c.storage(), 'misc/sam/x.jpg')));
    }
    await assertFails(uploadBytes(
      ref(ctx('sam').storage(), 'portfolio/sam/i1/sub/0.jpg'), img(), { contentType: 'image/jpeg' }));
    await assertFails(uploadBytes(
      ref(ctx('sam').storage(), 'verifications/sam/identity/sub/1.jpg'), img(), { contentType: 'image/jpeg' }));
    await assertFails(uploadBytes(
      ref(signedOut().storage(), 'listings/sam/a.jpg'), img(), { contentType: 'image/jpeg' }));
  });
});
