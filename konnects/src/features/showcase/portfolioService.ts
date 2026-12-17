/**
 * Firestore and Storage access for Showcase portfolios. The rules in
 * firestore.rules (section 23) and storage.rules (portfolio/) are the real
 * access control; this module only builds requests they accept.
 */
import {
  collection, deleteDoc, doc, getCountFromServer, getDoc, getDocs, limit, onSnapshot, orderBy, query,
  serverTimestamp, setDoc, updateDoc, where, type QueryConstraint,
} from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { FirebaseError } from 'firebase/app';
import { db, storage } from '../../lib/firebase';
import { cellsForRadius, type LatLng } from './geo';
import type { ResolvedArea } from './location';
import { itemTextFields, parsePortfolioItem, type PortfolioDraft, type PortfolioItem, type PortfolioPhoto } from './model';
import type { Trade } from './trades';

const ITEMS = 'portfolio_items';
export const PAGE_SIZE = 60;

function parseAll(docs: Array<{ id: string; data: () => unknown }>): PortfolioItem[] {
  return docs.map((d) => parsePortfolioItem(d.id, d.data())).filter((i): i is PortfolioItem => i !== null);
}

/** Live items for a trade (or all trades), near a point when one is given, newest first. */
export async function listNearby(opts: { trade: Trade | null; center: LatLng | null; radiusMiles: number }): Promise<PortfolioItem[]> {
  const constraints: QueryConstraint[] = [where('status', '==', 'live')];
  if (opts.trade) constraints.push(where('trade', '==', opts.trade));
  if (opts.center) {
    const { field, cells } = cellsForRadius(opts.center, opts.radiusMiles);
    constraints.push(where(field, 'in', cells));
  }
  constraints.push(orderBy('createdAt', 'desc'), limit(PAGE_SIZE));
  const snap = await getDocs(query(collection(db, ITEMS), ...constraints));
  return parseAll(snap.docs);
}

/** A worker's live items, as anyone sees them. */
export async function listWorkerItems(workerId: string): Promise<PortfolioItem[]> {
  const snap = await getDocs(query(
    collection(db, ITEMS),
    where('workerId', '==', workerId), where('status', '==', 'live'),
    orderBy('createdAt', 'desc'), limit(PAGE_SIZE),
  ));
  return parseAll(snap.docs);
}

/** The signed-in worker's own items. */
export async function listMyItems(uid: string): Promise<PortfolioItem[]> {
  const snap = await getDocs(query(collection(db, ITEMS), where('workerId', '==', uid), orderBy('createdAt', 'desc'), limit(100)));
  return parseAll(snap.docs);
}

export async function countMyLiveItems(uid: string): Promise<number> {
  const snap = await getCountFromServer(query(collection(db, ITEMS), where('workerId', '==', uid), where('status', '==', 'live')));
  return snap.data().count;
}

/** One item, or null if it does not exist or is not visible to the caller. */
export async function getPortfolioItem(id: string): Promise<PortfolioItem | null> {
  try {
    const snap = await getDoc(doc(db, ITEMS, id));
    return snap.exists() ? parsePortfolioItem(snap.id, snap.data()) : null;
  } catch (err) {
    if (err instanceof FirebaseError && err.code === 'permission-denied') return null;
    throw err;
  }
}

export interface NewItemMedia {
  photos: Blob[];
  before: Blob | null;
  after: Blob | null;
}

async function uploadPhoto(path: string, blob: Blob): Promise<PortfolioPhoto> {
  const fileRef = ref(storage, path);
  await uploadBytes(fileRef, blob, { contentType: 'image/jpeg', cacheControl: 'public,max-age=31536000,immutable' });
  return { path, url: await getDownloadURL(fileRef) };
}

async function deletePaths(paths: string[]) {
  await Promise.all(paths.map((p) => deleteObject(ref(storage, p)).catch((err) => {
    if (!(err instanceof FirebaseError && err.code === 'storage/object-not-found')) {
      console.warn('[showcase] could not delete', p, err);
    }
  })));
}

/** A completed booking the new item shows ("This was a KonnectS job"). */
export interface JobLink {
  bookingId: string;
  customerId: string;
}

/**
 * Uploads the (already prepared) photos, then writes the item. If anything
 * fails, the photos uploaded so far are deleted again so nothing is orphaned.
 * With a job link the item's ID is the booking ID and it waits for the
 * customer's approval ('pending_consent') instead of going live.
 */
export async function createPortfolioItem(
  uid: string,
  draft: PortfolioDraft & { trade: Trade; area: ResolvedArea },
  media: NewItemMedia,
  onProgress?: (done: number, total: number) => void,
  job?: JobLink | null,
): Promise<string> {
  const itemRef = job ? doc(db, ITEMS, job.bookingId) : doc(collection(db, ITEMS));
  const base = `portfolio/${uid}/${itemRef.id}`;
  const jobs: Array<{ key: 'photo' | 'before' | 'after'; path: string; blob: Blob }> = [
    ...(media.before && media.after
      ? [{ key: 'before' as const, path: `${base}/before.jpg`, blob: media.before }, { key: 'after' as const, path: `${base}/after.jpg`, blob: media.after }]
      : []),
    ...media.photos.map((blob, n) => ({ key: 'photo' as const, path: `${base}/${n}.jpg`, blob })),
  ];
  const uploaded: string[] = [];
  const photos: PortfolioPhoto[] = [];
  let before: PortfolioPhoto | null = null;
  let after: PortfolioPhoto | null = null;

  try {
    onProgress?.(0, jobs.length);
    for (const job of jobs) {
      const result = await uploadPhoto(job.path, job.blob);
      uploaded.push(job.path);
      if (job.key === 'before') before = result;
      else if (job.key === 'after') after = result;
      else photos.push(result);
      onProgress?.(uploaded.length, jobs.length);
    }
    await setDoc(itemRef, {
      ...itemTextFields(draft),
      workerId: uid,
      photos,
      ...(before && after ? { before, after } : {}),
      ...(job ? { bookingId: job.bookingId, customerId: job.customerId, status: 'pending_consent' } : { status: 'live' }),
      createdAt: serverTimestamp(),
    });
    return itemRef.id;
  } catch (err) {
    await deletePaths(uploaded);
    throw err;
  }
}

export interface ItemTextEdit {
  trade: Trade;
  title: string;
  caption: string;
  timeTaken: string;
  priceRange: string;
}

/** Edits the text of an item. Empty optional fields are left as empty strings, which the rules allow. */
export async function updatePortfolioText(id: string, edit: ItemTextEdit): Promise<void> {
  await updateDoc(doc(db, ITEMS, id), {
    trade: edit.trade,
    title: edit.title.trim(),
    caption: edit.caption.trim(),
    timeTaken: edit.timeTaken.trim(),
    priceRange: edit.priceRange.trim(),
    updatedAt: serverTimestamp(),
  });
}

/** Deletes the item first (so it disappears at once), then its photos. */
export async function deletePortfolioItem(item: PortfolioItem): Promise<void> {
  await deleteDoc(doc(db, ITEMS, item.id));
  const paths = [...item.photos, item.before, item.after].filter((p): p is PortfolioPhoto => p !== null).map((p) => p.path);
  await deletePaths(paths);
}

// ---------- the customer's side of a KonnectS job ----------

/** Items about the signed-in customer's jobs, in every state, newest first. */
export async function listItemsAboutMyJobs(uid: string): Promise<PortfolioItem[]> {
  const snap = await getDocs(query(collection(db, ITEMS), where('customerId', '==', uid), orderBy('createdAt', 'desc'), limit(100)));
  return parseAll(snap.docs);
}

/** Live list of items waiting for this customer's approval. */
export function subscribeItemsAwaitingMyApproval(uid: string, onData: (items: PortfolioItem[]) => void, onError: (err: unknown) => void): () => void {
  return onSnapshot(
    query(collection(db, ITEMS), where('customerId', '==', uid), where('status', '==', 'pending_consent')),
    (snap) => onData(parseAll(snap.docs)),
    onError,
  );
}

export type CustomerDecision = 'approve' | 'decline' | 'remove';
const DECISION_STATUS = { approve: 'live', decline: 'declined_by_customer', remove: 'removed_by_customer' } as const;

/**
 * Customer: approve photos of their job, decline them, or remove approved ones.
 * Declining or removing hides the item at once; a Cloud Function then deletes the photos.
 */
export async function decideOnJobItem(itemId: string, decision: CustomerDecision): Promise<void> {
  await updateDoc(doc(db, ITEMS, itemId), { status: DECISION_STATUS[decision], updatedAt: serverTimestamp() });
}

// ---------- saved workers ----------

export async function listSavedWorkerIds(uid: string): Promise<string[]> {
  const snap = await getDocs(query(collection(db, 'users', uid, 'saved_workers'), orderBy('createdAt', 'desc'), limit(200)));
  return snap.docs.map((d) => d.id);
}

export async function saveWorker(uid: string, workerId: string): Promise<void> {
  await setDoc(doc(db, 'users', uid, 'saved_workers', workerId), { createdAt: serverTimestamp() });
}

export async function unsaveWorker(uid: string, workerId: string): Promise<void> {
  await deleteDoc(doc(db, 'users', uid, 'saved_workers', workerId));
}

// ---------- errors ----------

/** A message fit to show the user for a failed Firestore or Storage call. */
export function friendlyError(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (err instanceof FirebaseError) {
    switch (err.code) {
      case 'permission-denied':
        return "You don't have permission to do that. Check you're signed in and in worker mode.";
      // Storage does not look at worker mode, so the advice above would be wrong here.
      case 'storage/unauthorized':
        return 'Your photos could not be uploaded. Please try again later.';
      case 'unavailable':
      case 'deadline-exceeded':
      case 'storage/retry-limit-exceeded':
        return 'Connection problem. Check your internet and try again.';
      case 'storage/quota-exceeded':
      case 'resource-exhausted':
        return 'We are busy right now. Please try again in a few minutes.';
      case 'failed-precondition':
        return 'This list is still being set up. Please try again in a few minutes.';
      default:
        return fallback;
    }
  }
  if (err instanceof Error && err.message && !/firebase|internal/i.test(err.message)) return err.message;
  return fallback;
}

/**
 * Like friendlyError, for a failed read (a list or page that would not load).
 * Reading is open to everyone signed in, guests included, so "check you're in
 * worker mode" would be wrong advice: show the screen's own message instead.
 */
export function friendlyLoadError(err: unknown, fallback: string): string {
  if (err instanceof FirebaseError && err.code === 'permission-denied') return fallback;
  return friendlyError(err, fallback);
}
