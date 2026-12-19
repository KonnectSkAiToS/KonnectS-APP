import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
let env: RulesTestEnvironment;
beforeAll(async () => { env = await initializeTestEnvironment({ projectId: 'demo-konnects', firestore: { rules: readFileSync('firestore.rules', 'utf8') } }); });
afterAll(async () => { await env?.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });
const as = (uid: string) => env.authenticatedContext(uid, { email: `${uid}@example.com` }).firestore();
const seed = (fn: (db: any) => Promise<unknown>) => env.withSecurityRulesDisabled(async c => { await fn(c.firestore()); });
const PICK = 'p'.repeat(48), DEL = 'd'.repeat(48);
async function setup(extra: Record<string, unknown> = {}) {
  await seed(async db => {
    for (const uid of ['buyer', 'seller', 'driver']) await setDoc(doc(db, 'users', uid), { uid, email: `${uid}@e.com`, username: uid, isWorker: uid === 'driver', isWorkerMode: uid === 'driver' });
    await setDoc(doc(db, 'orders', 'o1'), { buyerId: 'buyer', sellerId: 'seller', status: 'paid', fulfilmentStatus: 'paid', fulfilmentMethod: 'delivery', grossAmount: 1000, ...extra });
    await setDoc(doc(db, 'order_codes', 'o1_pickup'), { orderId: 'o1', side: 'pickup', ownerUid: 'seller', code: PICK });
    await setDoc(doc(db, 'order_codes', 'o1_delivery'), { orderId: 'o1', side: 'delivery', ownerUid: 'buyer', code: DEL });
  });
}
describe('order tracking + QR handover', () => {
  it('codes are private to their side', async () => {
    await setup();
    await assertSucceeds(getDoc(doc(as('seller'), 'order_codes', 'o1_pickup')));
    await assertFails(getDoc(doc(as('buyer'), 'order_codes', 'o1_pickup')));
    await assertFails(getDoc(doc(as('seller'), 'order_codes', 'o1_delivery')));
    await assertFails(getDoc(doc(as('driver'), 'order_codes', 'o1_delivery')));
  });
  it('only seller accepts; client cannot fake refund', async () => {
    await setup();
    await assertFails(updateDoc(doc(as('buyer'), 'orders', 'o1'), { status: 'refunded' }));
    await assertFails(updateDoc(doc(as('driver'), 'orders', 'o1'), { fulfilmentStatus: 'accepted', acceptedBy: 'driver', acceptedName: 'D', acceptedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(as('seller'), 'orders', 'o1'), { fulfilmentStatus: 'accepted', acceptedBy: 'seller', acceptedName: 'S', acceptedAt: serverTimestamp() }));
  });
  it('delivery claim, pickup scan, delivery scan', async () => {
    await setup({ fulfilmentStatus: 'accepted', acceptedBy: 'seller' });
    await assertSucceeds(updateDoc(doc(as('driver'), 'orders', 'o1'), { deliveryBy: 'driver', deliveryName: 'D', deliveryClaimedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(as('driver'), 'orders', 'o1'), { fulfilmentStatus: 'out_for_delivery', pickedUpAt: serverTimestamp(), pickupCodeProof: 'wrong' }));
    await assertSucceeds(updateDoc(doc(as('driver'), 'orders', 'o1'), { fulfilmentStatus: 'out_for_delivery', pickedUpAt: serverTimestamp(), pickupCodeProof: PICK }));
    await assertFails(updateDoc(doc(as('seller'), 'orders', 'o1'), { fulfilmentStatus: 'delivered', deliveredAt: serverTimestamp(), deliveryCodeProof: DEL }));
    await assertSucceeds(updateDoc(doc(as('driver'), 'orders', 'o1'), { fulfilmentStatus: 'delivered', deliveredAt: serverTimestamp(), deliveryCodeProof: DEL }));
  });
  it('collection: seller scans buyer QR, no delivery claim', async () => {
    await setup({ fulfilmentStatus: 'accepted', fulfilmentMethod: 'collection' });
    await assertFails(updateDoc(doc(as('driver'), 'orders', 'o1'), { deliveryBy: 'driver', deliveryName: 'D', deliveryClaimedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(as('seller'), 'orders', 'o1'), { fulfilmentStatus: 'delivered', deliveredAt: serverTimestamp(), deliveryCodeProof: DEL }));
  });
});
