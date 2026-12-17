/**
 * Firestore access for finishing jobs and reviewing workers. firestore.rules
 * (bookings and reviews) is the real access control; this module only builds
 * requests the rules accept.
 */
import {
  collection, deleteField, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc,
  updateDoc, where,
} from 'firebase/firestore';
import { FirebaseError } from 'firebase/app';
import { db } from '../../lib/firebase';
import { buildJobReview, parseJob, parseJobReview, type Job, type JobReview, type ReviewDraft } from './model';

const BOOKINGS = 'bookings';
const REVIEWS = 'reviews';

function parseAll(docs: Array<{ id: string; data: () => unknown }>): Job[] {
  return docs.map((d) => parseJob(d.id, d.data())).filter((j): j is Job => j !== null);
}

// ---------- worker ----------

/** The worker's jobs in progress: accepted, or marked done and waiting for the customer. Newest first. */
export function subscribeWorkerActiveJobs(uid: string, onData: (jobs: Job[]) => void, onError: (err: unknown) => void): () => void {
  return onSnapshot(
    query(collection(db, BOOKINGS), where('workerId', '==', uid), where('status', 'in', ['accepted', 'work_done']), orderBy('createdAt', 'desc'), limit(50)),
    (snap) => onData(parseAll(snap.docs)),
    onError,
  );
}

/** The worker's completed jobs, newest first. */
export async function listWorkerCompletedJobs(uid: string): Promise<Job[]> {
  const snap = await getDocs(query(collection(db, BOOKINGS), where('workerId', '==', uid), where('status', '==', 'completed'), orderBy('createdAt', 'desc'), limit(50)));
  return parseAll(snap.docs);
}

/** Worker: "I've finished this job." The customer is then asked to confirm. */
export async function markJobDone(bookingId: string): Promise<void> {
  await updateDoc(doc(db, BOOKINGS, bookingId), { status: 'work_done', workDoneAt: serverTimestamp(), updatedAt: serverTimestamp() });
}

/** Either side: "It isn't finished after all." Back to accepted. */
export async function reopenJob(bookingId: string): Promise<void> {
  await updateDoc(doc(db, BOOKINGS, bookingId), { status: 'accepted', workDoneAt: deleteField(), updatedAt: serverTimestamp() });
}

// ---------- customer ----------

/** Customer: "Yes, the job is done." This is what makes a booking 'completed'. */
export async function confirmJobDone(bookingId: string): Promise<void> {
  await updateDoc(doc(db, BOOKINGS, bookingId), { status: 'completed', completedAt: serverTimestamp(), updatedAt: serverTimestamp() });
}

/** Reviews this customer has written for jobs, as a live set of booking IDs. */
export function subscribeMyReviewedBookingIds(uid: string, onData: (ids: Set<string>) => void, onError: (err: unknown) => void): () => void {
  return onSnapshot(
    query(collection(db, REVIEWS), where('userId', '==', uid), limit(500)),
    (snap) => onData(new Set(snap.docs.map((d) => d.data().bookingId).filter((id): id is string => typeof id === 'string'))),
    onError,
  );
}

/** Writes the one review a customer may leave for a completed job. Its ID is the booking ID. */
export async function createJobReview(job: Pick<Job, 'id' | 'workerId'>, uid: string, draft: ReviewDraft, reviewerName: string): Promise<void> {
  await setDoc(doc(db, REVIEWS, job.id), { ...buildJobReview(job, uid, draft, reviewerName), createdAt: serverTimestamp() });
}

// ---------- reading reviews ----------

/** The review left for a booking, or null if there is none (or it cannot be read). */
export async function getJobReview(bookingId: string): Promise<JobReview | null> {
  try {
    const snap = await getDoc(doc(db, REVIEWS, bookingId));
    return snap.exists() ? parseJobReview(snap.id, snap.data()) : null;
  } catch (err) {
    if (err instanceof FirebaseError && err.code === 'permission-denied') return null;
    throw err;
  }
}

/** Job reviews about a worker, keyed by booking ID. */
export async function listWorkerJobReviews(workerId: string): Promise<Map<string, JobReview>> {
  const snap = await getDocs(query(collection(db, REVIEWS), where('providerId', '==', workerId), limit(200)));
  const map = new Map<string, JobReview>();
  for (const d of snap.docs) {
    const review = parseJobReview(d.id, d.data());
    if (review) map.set(review.bookingId, review);
  }
  return map;
}
