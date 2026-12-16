/**
 * Firestore access for direct quote requests. Every write here matches one
 * branch of the bookings rules in firestore.rules; tests in
 * tests/rules/quotes.rulestest.ts.
 */
import {
  addDoc, collection, deleteField, doc, getDocs, limit, onSnapshot, orderBy, query,
  serverTimestamp, Timestamp, updateDoc, where,
} from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { buildQuoteRequest, parseQuoteRequest, quoteState, type QuoteRequest } from './model';

const BOOKINGS = 'bookings';

type NewRequest = Parameters<typeof buildQuoteRequest>[0];

export async function createQuoteRequest(input: Omit<NewRequest, 'now'>): Promise<string> {
  const { requestExpiresAt, ...fields } = buildQuoteRequest({ ...input, now: new Date() });
  const ref = await addDoc(collection(db, BOOKINGS), {
    ...fields,
    requestExpiresAt: Timestamp.fromDate(requestExpiresAt),
    createdAt: serverTimestamp(),
  });
  return ref.id;
}

/** A request from this customer to this worker that is still waiting for a reply, if any. */
export async function findWaitingRequest(customerId: string, workerId: string): Promise<QuoteRequest | null> {
  const snap = await getDocs(query(
    collection(db, BOOKINGS),
    where('customerId', '==', customerId),
    where('requestedWorkerId', '==', workerId),
    where('status', '==', 'requested'),
    limit(5),
  ));
  const now = new Date();
  return snap.docs
    .map((d) => parseQuoteRequest(d.id, d.data()))
    .find((q): q is QuoteRequest => q !== null && quoteState(q, now) === 'waiting') ?? null;
}

const byNewest = (a: QuoteRequest, b: QuoteRequest) =>
  // A just-written doc has no server time yet: it is the newest.
  (b.createdAt?.getTime() ?? Infinity) - (a.createdAt?.getTime() ?? Infinity);

/** Live list of the customer's Showcase quote requests, newest first. */
export function subscribeMyQuoteRequests(
  customerId: string,
  onData: (list: QuoteRequest[]) => void,
  onError: (err: unknown) => void,
): () => void {
  const q = query(collection(db, BOOKINGS), where('customerId', '==', customerId), where('origin', '==', 'showcase'), limit(100));
  return onSnapshot(q, (snap) => {
    onData(snap.docs.map((d) => parseQuoteRequest(d.id, d.data())).filter((r): r is QuoteRequest => r !== null).sort(byNewest));
  }, onError);
}

/** Live list of requests sent to this worker that are waiting for them or for the customer. */
export function subscribeIncomingRequests(
  workerId: string,
  onData: (list: QuoteRequest[]) => void,
  onError: (err: unknown) => void,
): () => void {
  const q = query(
    collection(db, BOOKINGS),
    where('requestedWorkerId', '==', workerId),
    where('status', 'in', ['requested', 'negotiating']),
    orderBy('createdAt', 'desc'),
    limit(50),
  );
  return onSnapshot(q, (snap) => {
    onData(snap.docs.map((d) => parseQuoteRequest(d.id, d.data())).filter((r): r is QuoteRequest => r !== null));
  }, onError);
}

// ---------- worker actions ----------

export function acceptRequest(id: string, workerId: string, estimatedTime = '') {
  return updateDoc(doc(db, BOOKINGS, id), {
    workerId,
    status: 'accepted',
    ...(estimatedTime.trim() ? { estimatedCompletionTime: estimatedTime.trim() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function counterRequest(id: string, workerId: string, price: number, estimatedTime = '') {
  if (!(price > 0)) throw new Error('A counter-offer needs a price.');
  return updateDoc(doc(db, BOOKINGS, id), {
    workerId,
    status: 'negotiating',
    suggestedPrice: price,
    ...(estimatedTime.trim() ? { estimatedCompletionTime: estimatedTime.trim() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export function declineRequest(id: string, reason = '') {
  return updateDoc(doc(db, BOOKINGS, id), {
    status: 'declined',
    ...(reason.trim() ? { declineReason: reason.trim() } : {}),
    updatedAt: serverTimestamp(),
  });
}

// ---------- customer actions ----------

export function cancelRequest(id: string) {
  return updateDoc(doc(db, BOOKINGS, id), { status: 'cancelled', updatedAt: serverTimestamp() });
}

/** Sends a declined or unanswered request to the open job board for any worker to take. */
export function repostRequest(id: string) {
  return updateDoc(doc(db, BOOKINGS, id), {
    status: 'pending',
    requestedWorkerId: deleteField(),
    requestExpiresAt: deleteField(),
    declineReason: deleteField(),
    updatedAt: serverTimestamp(),
  });
}

export function acceptCounter(id: string) {
  return updateDoc(doc(db, BOOKINGS, id), { status: 'accepted', updatedAt: serverTimestamp() });
}

export function declineCounter(id: string) {
  return updateDoc(doc(db, BOOKINGS, id), { status: 'cancelled', updatedAt: serverTimestamp() });
}
