/**
 * Marketplace reads and writes. Everything here is checked again by
 * firestore.rules (items, offers, users.savedItems) and storage.rules
 * (listings/{uid}/...), and checkout prices come from the payment server.
 */
import {
  addDoc, arrayRemove, arrayUnion, collection, doc, documentId, getDoc, getDocs, limit, onSnapshot,
  orderBy, query, serverTimestamp, setDoc, updateDoc, where, type Unsubscribe,
} from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { httpsCallable } from 'firebase/functions';
import { db, functions, storage } from '../../lib/firebase';
import { sendMessageSafely } from '../../services/chatService';
import { preparePhoto } from '../showcase/photo';
import {
  coarseLocation, listingFields, offerChatMessage, parseListing,
  type DeliveryMethod, type Listing, type ListingDraft, type ListingStatus,
} from './model';

export { friendlyError, friendlyLoadError } from '../showcase/portfolioService';

/** Newest listings to read for Browse. Filtering happens on the device, so this caps reads per visit. */
const BROWSE_LIMIT = 80;
const IN_QUERY_MAX = 30;

function parseAll(docs: { id: string; data: () => unknown }[]): Listing[] {
  return docs.map((d) => parseListing(d.id, d.data())).filter((l): l is Listing => l !== null);
}

/**
 * Live listings, newest first. Status is filtered in the query (index: items
 * status + createdAt desc), so sold and deleted items don't use up the limit.
 */
export function subscribeBrowse(onData: (items: Listing[]) => void, onError: (err: unknown) => void): Unsubscribe {
  const q = query(collection(db, 'items'), where('status', '==', 'available'), orderBy('createdAt', 'desc'), limit(BROWSE_LIMIT));
  return onSnapshot(q, (snap) => onData(parseAll(snap.docs).filter((l) => l.status === 'available')), onError);
}

/** The seller's own listings, except deleted ones. */
export function subscribeMine(uid: string, onData: (items: Listing[]) => void, onError: (err: unknown) => void): Unsubscribe {
  const q = query(collection(db, 'items'), where('sellerId', '==', uid), limit(100));
  return onSnapshot(q, (snap) => {
    const items = parseAll(snap.docs).filter((l) => l.status !== 'deleted');
    items.sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
    onData(items);
  }, onError);
}

/** One listing, kept up to date (null once it is missing). */
export function subscribeListing(id: string, onData: (item: Listing | null) => void, onError: (err: unknown) => void): Unsubscribe {
  return onSnapshot(doc(db, 'items', id), (snap) => onData(snap.exists() ? parseListing(snap.id, snap.data()) : null), onError);
}

export async function getListing(id: string): Promise<Listing | null> {
  const snap = await getDoc(doc(db, 'items', id));
  return snap.exists() ? parseListing(snap.id, snap.data()) : null;
}

/** Listings by id, in the order asked for. Missing ones are left out. */
export async function getListingsByIds(ids: string[]): Promise<Listing[]> {
  const unique = [...new Set(ids.filter(Boolean))];
  const found = new Map<string, Listing>();
  for (let i = 0; i < unique.length; i += IN_QUERY_MAX) {
    const chunk = unique.slice(i, i + IN_QUERY_MAX);
    const snap = await getDocs(query(collection(db, 'items'), where(documentId(), 'in', chunk)));
    for (const l of parseAll(snap.docs)) found.set(l.id, l);
  }
  return unique.map((id) => found.get(id)).filter((l): l is Listing => Boolean(l));
}

/** A photo waiting to be uploaded, or one the listing already has. */
export type FormPhoto = { kind: 'existing'; url: string } | { kind: 'new'; file: File; preview: string };

async function uploadPhoto(uid: string, listingId: string, file: File, index: number): Promise<string> {
  const blob = await preparePhoto(file); // resized, re-encoded JPEG without EXIF/GPS
  const name = `${listingId}-${Date.now().toString(36)}-${index}.jpg`;
  const fileRef = ref(storage, `listings/${uid}/${name}`);
  await uploadBytes(fileRef, blob, { contentType: 'image/jpeg', cacheControl: 'public,max-age=31536000,immutable' });
  return getDownloadURL(fileRef);
}

async function resolvePhotos(uid: string, listingId: string, photos: FormPhoto[]): Promise<string[]> {
  const urls: string[] = [];
  for (let i = 0; i < photos.length; i++) {
    const p = photos[i];
    urls.push(p.kind === 'existing' ? p.url : await uploadPhoto(uid, listingId, p.file, i));
  }
  return urls;
}

/** Removes uploaded files a seller took off a listing. Best effort: a leftover file is not worth failing over. */
async function deleteRemovedPhotos(uid: string, before: string[], after: string[]) {
  const ownPrefix = `/o/listings%2F${encodeURIComponent(uid)}%2F`;
  for (const url of before) {
    if (after.includes(url) || !url.includes(ownPrefix)) continue;
    try { await deleteObject(ref(storage, url)); } catch (err) { console.warn('[marketplace] could not delete old photo', err); }
  }
}

export async function createListing(args: {
  uid: string;
  draft: ListingDraft;
  photos: FormPhoto[];
  profileLocation: { lat?: unknown; lng?: unknown; address?: unknown } | null | undefined;
}): Promise<string> {
  const itemRef = doc(collection(db, 'items'));
  const images = await resolvePhotos(args.uid, itemRef.id, args.photos);
  const location = coarseLocation(args.profileLocation);
  await setDoc(itemRef, {
    ...listingFields(args.draft),
    images,
    sellerId: args.uid,
    status: 'available',
    createdAt: serverTimestamp(),
    ...(location ? { location } : {}),
  });
  return itemRef.id;
}

export async function updateListing(args: { uid: string; listing: Listing; draft: ListingDraft; photos: FormPhoto[] }): Promise<void> {
  const images = await resolvePhotos(args.uid, args.listing.id, args.photos);
  await updateDoc(doc(db, 'items', args.listing.id), { ...listingFields(args.draft), images, updatedAt: serverTimestamp() });
  await deleteRemovedPhotos(args.uid, args.listing.images, images);
}

export async function setListingStatus(id: string, status: Extract<ListingStatus, 'available' | 'pending_pickup' | 'sold' | 'deleted'>): Promise<void> {
  await updateDoc(doc(db, 'items', id), { status, updatedAt: serverTimestamp() });
}

export async function setSaved(uid: string, itemId: string, saved: boolean): Promise<void> {
  await updateDoc(doc(db, 'users', uid), {
    savedItems: saved ? arrayUnion(itemId) : arrayRemove(itemId),
    updatedAt: serverTimestamp(),
  });
}

/**
 * Sends an offer. The `offers` record keeps the history; the seller reads and
 * answers the offer in chat, so the chat message is what makes it real.
 */
export async function sendOffer(args: { listing: Listing; buyerId: string; buyerName: string; amount: number; note: string }): Promise<void> {
  const { listing, buyerId, amount } = args;
  await addDoc(collection(db, 'offers'), {
    itemId: listing.id,
    itemTitle: listing.title,
    sellerId: listing.sellerId,
    buyerId,
    buyerDisplayName: args.buyerName,
    offerPrice: amount,
    originalPrice: listing.price,
    status: 'pending',
    createdAt: serverTimestamp(),
  });
  const sent = await sendMessageSafely(buyerId, listing.sellerId, offerChatMessage(listing, amount, args.note));
  if (!sent) throw new Error('Your offer was saved, but the message to the seller did not send. Message them from the listing.');
}

const createCheckoutSession = httpsCallable<
  { itemIds: string[]; shipping: DeliveryMethod; returnUrl: string },
  { url: string }
>(functions, 'createCheckoutSession');

/** Starts Stripe Checkout and returns its page. The server re-checks every item and sets every price. */
export async function startCheckout(itemIds: string[], shipping: DeliveryMethod, returnUrl: string): Promise<string> {
  const { data } = await createCheckoutSession({ itemIds, shipping, returnUrl });
  return data.url;
}

/** A message for a failed checkout start. */
export function checkoutErrorMessage(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  const msg = (err as { message?: string })?.message || '';
  if (code.endsWith('not-found') && !msg.includes('item')) return 'Card payments are not switched on yet. Please try again later.';
  if (code.endsWith('unavailable')) return 'Connection problem. Check your internet and try again.';
  if (!msg || msg === 'internal') return 'Something went wrong starting the payment. Please try again.';
  return msg;
}
