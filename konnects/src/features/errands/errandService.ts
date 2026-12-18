/**
 * Firestore, Storage and payment calls for Shop & Drop. Every write has a
 * matching rule in firestore.rules ("Shop & Drop") and a test in
 * tests/rules/errands.rulestest.ts.
 */
import {
  collection, collectionGroup, doc, limit, onSnapshot, orderBy, query, serverTimestamp,
  setDoc, updateDoc, where, writeBatch, type FirestoreError,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { httpsCallable } from 'firebase/functions';
import { db, functions, storage } from '../../lib/firebase';
import {
  areaOf, platformFeePence, roundCoord, type ErrandItem, type ErrandListing, type ErrandOrder, type ErrandPlace,
  type ErrandQuote, type QuotePrices,
} from './model';

const orders = () => collection(db, 'errand_orders');
const toOrder = (id: string, d: Record<string, unknown>) => ({ id, ...d } as ErrandOrder);

type Err = (err: FirestoreError) => void;

export function watchMyErrands(uid: string, onData: (o: ErrandOrder[]) => void, onError: Err) {
  const q = query(orders(), where('buyerId', '==', uid), orderBy('createdAt', 'desc'), limit(10));
  return onSnapshot(q, (s) => onData(s.docs.map((d) => toOrder(d.id, d.data()))), onError);
}

export function watchDriverErrands(uid: string, onData: (o: ErrandOrder[]) => void, onError: Err) {
  const q = query(orders(), where('driverId', '==', uid), orderBy('createdAt', 'desc'), limit(10));
  return onSnapshot(q, (s) => onData(s.docs.map((d) => toOrder(d.id, d.data()))), onError);
}

export function watchErrand(id: string, onData: (o: ErrandOrder | null) => void, onError: Err) {
  return onSnapshot(doc(db, 'errand_orders', id), (s) => onData(s.exists() ? toOrder(s.id, s.data()) : null), onError);
}

/** Open listings for approved drivers, oldest first. */
export function watchOpenListings(onData: (l: ErrandListing[]) => void, onError: Err) {
  const q = query(collection(db, 'errand_listings'), where('status', '==', 'open'), orderBy('createdAt', 'asc'), limit(30));
  return onSnapshot(q, (s) => onData(s.docs.map((d) => ({ id: d.id, ...d.data() } as ErrandListing))), onError);
}

export function watchQuotes(orderId: string, onData: (q: ErrandQuote[]) => void, onError: Err) {
  return onSnapshot(collection(db, 'errand_orders', orderId, 'errand_quotes'), (s) => onData(s.docs.map((d) => d.data() as ErrandQuote)), onError);
}

/** This driver's quotes on any order, with the order id, newest first. */
export function watchMyQuotes(uid: string, onData: (q: (ErrandQuote & { orderId: string })[]) => void, onError: Err) {
  const q = query(collectionGroup(db, 'errand_quotes'), where('driverId', '==', uid), orderBy('createdAt', 'desc'), limit(20));
  return onSnapshot(q, (s) => onData(s.docs.map((d) => ({ ...(d.data() as ErrandQuote), orderId: d.ref.parent.parent?.id ?? '' }))), onError);
}

export interface NewErrand {
  buyerId: string;
  buyerName: string;
  store: ErrandPlace;
  dropoff: ErrandPlace;
  items: ErrandItem[];
  itemsEstimatePence: number;
  notes: string;
}

const placeData = (p: ErrandPlace): ErrandPlace => ({
  name: p.name.trim().slice(0, 120), address: p.address.trim().slice(0, 300), lat: p.lat, lng: p.lng,
});

/** The order and its anonymised listing, in one batch (the rules check they match). */
export async function postErrand(e: NewErrand): Promise<string> {
  const ref = doc(orders());
  const store = placeData(e.store);
  const dropoff = placeData(e.dropoff);
  const items = e.items.map((i) => ({ id: i.id, name: i.name.trim().slice(0, 80), qty: i.qty, note: i.note.trim().slice(0, 120) }));
  const b = writeBatch(db);
  b.set(ref, {
    buyerId: e.buyerId, buyerName: e.buyerName.slice(0, 100), store, dropoff, items,
    itemsEstimatePence: e.itemsEstimatePence, notes: e.notes.trim().slice(0, 500), status: 'open', createdAt: serverTimestamp(),
  });
  b.set(doc(db, 'errand_listings', ref.id), {
    buyerId: e.buyerId, storeName: store.name, storeArea: areaOf(store.address), storeLat: store.lat, storeLng: store.lng,
    dropoffArea: areaOf(dropoff.address), dropoffLat: roundCoord(dropoff.lat), dropoffLng: roundCoord(dropoff.lng),
    itemCount: items.length, itemsEstimatePence: e.itemsEstimatePence, status: 'open', createdAt: serverTimestamp(),
  });
  await b.commit();
  return ref.id;
}

export async function sendQuote(listing: ErrandListing, driverId: string, driverName: string, prices: QuotePrices, note: string, existing: boolean) {
  const ref = doc(db, 'errand_orders', listing.id, 'errand_quotes', driverId);
  const fields = { ...prices, note: note.trim().slice(0, 300), status: 'offered' as const };
  if (existing) {
    await updateDoc(ref, { ...fields, updatedAt: serverTimestamp() });
  } else {
    await setDoc(ref, {
      driverId, driverName: driverName.slice(0, 100), ...fields,
      storeName: listing.storeName, dropoffArea: listing.dropoffArea, createdAt: serverTimestamp(),
    });
  }
}

export const withdrawQuote = (orderId: string, driverId: string) =>
  updateDoc(doc(db, 'errand_orders', orderId, 'errand_quotes', driverId), { status: 'withdrawn', updatedAt: serverTimestamp() });

/** The buyer picks a driver: prices are copied from the quote, and the listing closes. */
export async function acceptQuote(orderId: string, q: ErrandQuote) {
  const b = writeBatch(db);
  b.update(doc(db, 'errand_orders', orderId), {
    status: 'accepted', driverId: q.driverId, driverName: q.driverName,
    quote: {
      travelAllowancePence: q.travelAllowancePence, timeBlockPence: q.timeBlockPence, timeBlocks: q.timeBlocks,
      driverCommissionPence: q.driverCommissionPence,
      platformFeePence: platformFeePence(q.travelAllowancePence + q.timeBlockPence * q.timeBlocks + q.driverCommissionPence),
    },
    updatedAt: serverTimestamp(),
  });
  b.update(doc(db, 'errand_listings', orderId), { status: 'closed' });
  await b.commit();
}

export async function cancelAsBuyer(order: ErrandOrder) {
  const b = writeBatch(db);
  b.update(doc(db, 'errand_orders', order.id), { status: 'cancelled', cancelledBy: 'buyer', updatedAt: serverTimestamp() });
  if (order.status === 'open') b.update(doc(db, 'errand_listings', order.id), { status: 'closed' });
  await b.commit();
}

export const cancelAsDriver = (orderId: string) =>
  updateDoc(doc(db, 'errand_orders', orderId), { status: 'cancelled', cancelledBy: 'driver', updatedAt: serverTimestamp() });

export const setErrandStatus = (orderId: string, status: 'shopping' | 'delivered') =>
  updateDoc(doc(db, 'errand_orders', orderId), { status, updatedAt: serverTimestamp() });

export const setPicked = (orderId: string, picked: Record<string, boolean>) =>
  updateDoc(doc(db, 'errand_orders', orderId), { picked, updatedAt: serverTimestamp() });

// ---------- Receipts ----------

export const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
const RECEIPT_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'application/pdf': 'pdf',
};

export function receiptProblem(file: { type: string; size: number }): string | null {
  if (!RECEIPT_TYPES[file.type]) return 'Use a photo (JPG, PNG, WebP, HEIC) or a PDF.';
  if (file.size <= 0) return 'That file is empty.';
  if (file.size > MAX_RECEIPT_BYTES) return 'Receipts must be under 10 MB.';
  return null;
}

function randomName(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Uploads one receipt; returns its storage path. The random name keeps it private (see storage.rules). */
export async function uploadReceipt(driverId: string, orderId: string, file: File): Promise<string> {
  const ext = RECEIPT_TYPES[file.type];
  const path = `errand_receipts/${driverId}/${orderId}/${randomName()}.${ext}`;
  await uploadBytes(ref(storage, path), file, { contentType: file.type });
  return path;
}

export const receiptUrl = (path: string) => getDownloadURL(ref(storage, path));

/** Receipt total and receipts, together: the order then waits for the customer to pay. */
export const submitReceipt = (orderId: string, itemsTotalPence: number, receipts: string[], picked: Record<string, boolean>) =>
  updateDoc(doc(db, 'errand_orders', orderId), {
    status: 'awaiting_payment', itemsTotalPence, receipts: receipts.slice(0, 5), picked, updatedAt: serverTimestamp(),
  });

// ---------- Payment (payments/index.js createErrandCheckoutSession) ----------

const createErrandCheckoutSession = httpsCallable<{ orderId: string; returnUrl: string }, { url: string }>(functions, 'createErrandCheckoutSession');

export async function startErrandCheckout(orderId: string, returnUrl: string): Promise<string> {
  const { data } = await createErrandCheckoutSession({ orderId, returnUrl });
  return data.url;
}

/** A message a person can act on, for a failed write or payment start. */
export function errandErrorMessage(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  const msg = (err as { message?: string })?.message || '';
  if (code.startsWith('functions/')) {
    if (code.endsWith('not-found') && !msg.includes('order')) return 'Card payments are not switched on yet. Please try again later.';
    if (code.endsWith('unavailable')) return 'Connection problem. Check your internet and try again.';
    if (!msg || msg === 'internal') return 'Something went wrong starting the payment. Please try again.';
    return msg;
  }
  if (code === 'permission-denied') return 'This order has changed. The latest status is shown.';
  if (code === 'unavailable') return "You're offline. Check your connection and try again.";
  return 'Something went wrong. Check your connection and try again.';
}
