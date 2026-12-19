/**
 * Marketplace: pure logic only (no React, no Firebase), so it is easy to test.
 *
 * Listings live in `items/{id}` (firestore.rules section 2). Sellers create
 * them in worker mode; buyers pay through Stripe Checkout (payments/), which
 * prices the bag from Firestore, so nothing here is trusted for money.
 */
import { distanceMiles, isValidLatLng, type LatLng } from '../showcase/geo';
import { outcodeFromAddress } from '../showcase/location';
import type { PublicProfile } from '../profile/publicProfile';
import { restrictedItemProblem } from '../../lib/restrictedItems';

export const CATEGORIES = ['electronics', 'furniture', 'home', 'clothing', 'books', 'sports', 'kids', 'food', 'other'] as const;
export type Category = (typeof CATEGORIES)[number];
export const CATEGORY_LABELS: Record<Category, string> = {
  electronics: 'Electronics',
  furniture: 'Furniture',
  home: 'Home & garden',
  clothing: 'Clothing',
  books: 'Books & media',
  sports: 'Sports & outdoors',
  kids: 'Kids & baby',
  food: 'Food',
  other: 'Other',
};

export const CONDITIONS = ['new', 'used_good', 'used_fair', 'parts'] as const;
export type Condition = (typeof CONDITIONS)[number];
export const CONDITION_LABELS: Record<Condition, string> = {
  new: 'New',
  used_good: 'Used, good',
  used_fair: 'Used, fair',
  parts: 'For parts',
};

/** Every status the rules allow, plus `hidden`, which support agents set. */
export type ListingStatus = 'available' | 'pending_pickup' | 'pending' | 'sold' | 'delivered' | 'deleted' | 'hidden';

export interface Listing {
  id: string;
  sellerId: string;
  title: string;
  description: string;
  price: number;
  isFree: boolean;
  category: string;
  condition: Condition | null;
  images: string[];
  status: ListingStatus;
  area: string | null;
  coords: LatLng | null;
  createdAt: Date | null;
}

export const TITLE_MIN = 3;
export const TITLE_MAX = 80;
export const DESCRIPTION_MAX = 2000;
export const PRICE_MAX = 100000;
export const MAX_LISTING_PHOTOS = 6;
/** Stripe will not take card payments under 30p (payments/lib.js priceToPence). */
export const MIN_CARD_PRICE = 0.3;
/** Delivery as the payment server charges it (payments/lib.js DELIVERY_PENCE). Keep the two in step. */
export const DELIVERY_GBP = { individual: 4.99, group: 3.5, collect: 0 } as const;
export type DeliveryMethod = keyof typeof DELIVERY_GBP;
/** payments/lib.js MAX_BAG_ITEMS */
export const MAX_BAG_ITEMS = 20;

const STATUSES: readonly ListingStatus[] = ['available', 'pending_pickup', 'pending', 'sold', 'delivered', 'deleted', 'hidden'];

function toDate(v: unknown): Date | null {
  if (!v) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  const o = v as { toDate?: () => Date; seconds?: number };
  if (typeof o.toDate === 'function') return o.toDate();
  if (typeof o.seconds === 'number') return new Date(o.seconds * 1000);
  if (typeof v === 'string' || typeof v === 'number') {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/** A Firestore `items` document as the UI uses it, or null if it is not a usable listing. */
export function parseListing(id: string, data: unknown): Listing | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (typeof d.sellerId !== 'string' || !d.sellerId) return null;
  if (typeof d.title !== 'string' || !d.title.trim()) return null;
  const price = typeof d.price === 'number' && Number.isFinite(d.price) && d.price >= 0 ? d.price : 0;
  const loc = d.location as Record<string, unknown> | undefined;
  const address = loc && typeof loc.address === 'string' ? loc.address : '';
  return {
    id,
    sellerId: d.sellerId,
    title: d.title.trim(),
    description: typeof d.description === 'string' ? d.description : '',
    price,
    isFree: d.isFree === true || price === 0,
    category: typeof d.category === 'string' && d.category ? d.category.toLowerCase() : 'other',
    condition: (CONDITIONS as readonly string[]).includes(d.condition as string) ? (d.condition as Condition) : null,
    images: Array.isArray(d.images) ? d.images.filter((u): u is string => typeof u === 'string' && /^(https:|data:image\/)/.test(u)) : [],
    status: STATUSES.includes(d.status as ListingStatus) ? (d.status as ListingStatus) : 'available',
    area: areaLabel(address),
    coords: isValidLatLng(loc) ? { lat: loc.lat as number, lng: loc.lng as number } : null,
    createdAt: toDate(d.createdAt),
  };
}

/**
 * A short, public place name: the postcode district if there is one, else the
 * first part of the address without a number in it (a town, not a street).
 */
export function areaLabel(address: string | null | undefined): string | null {
  if (!address) return null;
  const outcode = outcodeFromAddress(address);
  if (outcode) return outcode;
  const place = address.split(',').map((p) => p.trim()).find((p) => p && !/\d/.test(p));
  return place ? place.slice(0, 40) : null;
}

/**
 * Where a new listing says it is. Only the area name and coordinates rounded
 * to about 1 km are stored, never the seller's street address.
 */
export function coarseLocation(loc: { lat?: unknown; lng?: unknown; address?: unknown } | null | undefined) {
  if (!loc || !isValidLatLng(loc)) return null;
  const address = (loc as { address?: unknown }).address;
  const area = areaLabel(typeof address === 'string' ? address : null);
  return {
    address: area ?? 'UK',
    lat: Math.round(loc.lat * 100) / 100,
    lng: Math.round(loc.lng * 100) / 100,
  };
}

export function categoryLabel(category: string): string {
  return (CATEGORY_LABELS as Record<string, string>)[category] ?? category.charAt(0).toUpperCase() + category.slice(1);
}

export const money = (n: number) => `£${Number.isInteger(n) ? n.toLocaleString('en-GB') : n.toFixed(2)}`;

export function priceLabel(listing: Pick<Listing, 'isFree' | 'price'>): string {
  return listing.isFree ? 'Free' : money(listing.price);
}

/** Card payment works for priced items of 30p or more; free items are arranged in chat. */
export function canPayByCard(listing: Pick<Listing, 'isFree' | 'price'>): boolean {
  return !listing.isFree && listing.price >= MIN_CARD_PRICE;
}

export function isBuyable(listing: Pick<Listing, 'status'>): boolean {
  return listing.status === 'available';
}

/** What a status means to people, or null for a live listing. */
export function statusLabel(status: ListingStatus): string | null {
  switch (status) {
    case 'available': return null;
    case 'pending':
    case 'pending_pickup': return 'Reserved';
    case 'sold':
    case 'delivered': return 'Sold';
    case 'hidden': return 'Hidden by support';
    case 'deleted': return 'Deleted';
  }
}

export function postedLabel(date: Date | null, now: Date = new Date()): string | null {
  if (!date) return null;
  const mins = Math.max(0, Math.round((now.getTime() - date.getTime()) / 60000));
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return days === 1 ? 'Yesterday' : `${days} days ago`;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(date);
}

export function distanceText(miles: number | null): string | null {
  if (miles === null) return null;
  if (miles < 1) return 'Under 1 mi';
  return `${Math.round(miles)} mi`;
}

// ---------------------------------------------------------------------------
// Browse: filtering and sorting
// ---------------------------------------------------------------------------

export const SORTS = ['newest', 'nearest', 'price_asc', 'price_desc'] as const;
export type SortOrder = (typeof SORTS)[number];
export const SORT_LABELS: Record<SortOrder, string> = {
  newest: 'Newest first',
  nearest: 'Nearest first',
  price_asc: 'Price: low to high',
  price_desc: 'Price: high to low',
};

export interface BrowseFilters {
  query: string;
  category: string | null;
  condition: Condition | null;
  minPrice: number | null;
  maxPrice: number | null;
  freeOnly: boolean;
  verifiedOnly: boolean;
  /** Sellers with at least this rating (and some reviews). */
  minRating: number | null;
  /** Only listings within this many miles of `center`. Ignored without a center. */
  radiusMiles: number | null;
}

export const NO_FILTERS: BrowseFilters = {
  query: '', category: null, condition: null, minPrice: null, maxPrice: null,
  freeOnly: false, verifiedOnly: false, minRating: null, radiusMiles: null,
};

export interface RankedListing extends Listing {
  distanceMiles: number | null;
}

/** How many filters (beyond search and category) are switched on, for the "Filters" badge. */
export function activeFilterCount(f: BrowseFilters): number {
  return [f.condition !== null, f.minPrice !== null || f.maxPrice !== null, f.freeOnly, f.verifiedOnly].filter(Boolean).length;
}

export function filterListings(
  listings: Listing[],
  f: BrowseFilters,
  ctx: { sellers: Map<string, PublicProfile | null>; center: LatLng | null },
): RankedListing[] {
  const words = f.query.toLowerCase().split(/\s+/).filter(Boolean);
  const out: RankedListing[] = [];
  for (const l of listings) {
    const distance = ctx.center && l.coords ? distanceMiles(ctx.center, l.coords) : null;
    if (words.length) {
      const hay = `${l.title} ${l.description} ${categoryLabel(l.category)} ${l.area ?? ''}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) continue;
    }
    if (f.category && l.category !== f.category) continue;
    if (f.condition && l.condition !== f.condition) continue;
    if (f.freeOnly && !l.isFree) continue;
    if (f.minPrice !== null && l.price < f.minPrice) continue;
    if (f.maxPrice !== null && l.price > f.maxPrice) continue;
    const seller = ctx.sellers.get(l.sellerId) ?? null;
    if (f.verifiedOnly && !seller?.verified) continue;
    if (f.minRating !== null && !(seller && seller.reviewCount > 0 && seller.rating >= f.minRating)) continue;
    if (ctx.center && f.radiusMiles !== null && (distance === null || distance > f.radiusMiles)) continue;
    out.push({ ...l, distanceMiles: distance });
  }
  return out;
}

export function sortListings(listings: RankedListing[], order: SortOrder): RankedListing[] {
  const time = (l: Listing) => l.createdAt?.getTime() ?? 0;
  const copy = [...listings];
  switch (order) {
    case 'price_asc': return copy.sort((a, b) => a.price - b.price || time(b) - time(a));
    case 'price_desc': return copy.sort((a, b) => b.price - a.price || time(b) - time(a));
    case 'nearest': return copy.sort((a, b) => (a.distanceMiles ?? Infinity) - (b.distanceMiles ?? Infinity) || time(b) - time(a));
    default: return copy.sort((a, b) => time(b) - time(a));
  }
}

// ---------------------------------------------------------------------------
// Bag
// ---------------------------------------------------------------------------

export interface BagCheck {
  /** Why the bag cannot be paid yet, or null if it can. */
  problem: string | null;
  /** Items that cannot be bought any more and should be removed. */
  unavailable: string[];
}

/** Mirrors the payment server's checks (payments/lib.js bagCheckout) so people see problems before paying. */
export function checkBag(items: Listing[], buyerId: string | null): BagCheck {
  const unavailable = items.filter((i) => !isBuyable(i) || !canPayByCard(i) || i.sellerId === buyerId).map((i) => i.id);
  if (items.length === 0) return { problem: 'Your bag is empty.', unavailable };
  if (unavailable.length) {
    return { problem: unavailable.length === 1 ? 'One item can no longer be bought. Remove it to continue.' : `${unavailable.length} items can no longer be bought. Remove them to continue.`, unavailable };
  }
  if (items.length > MAX_BAG_ITEMS) return { problem: `You can pay for up to ${MAX_BAG_ITEMS} items at a time.`, unavailable };
  if (new Set(items.map((i) => i.sellerId)).size > 1) {
    return { problem: 'Your bag has items from different sellers. Pay for one seller at a time: remove the other items, pay, then add them back.', unavailable };
  }
  return { problem: null, unavailable };
}

export function bagTotals(items: Pick<Listing, 'price'>[], method: DeliveryMethod) {
  const subtotal = Math.round(items.reduce((sum, i) => sum + i.price, 0) * 100) / 100;
  const delivery = items.length ? DELIVERY_GBP[method] : 0;
  return { subtotal, delivery, total: Math.round((subtotal + delivery) * 100) / 100 };
}

/** Adds an id to the front of the bag, once. */
export function addToBagIds(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids : [...ids, id].slice(-MAX_BAG_ITEMS * 2);
}

// ---------------------------------------------------------------------------
// Sell form
// ---------------------------------------------------------------------------

export interface ListingDraft {
  title: string;
  description: string;
  price: string;
  isFree: boolean;
  category: string;
  condition: Condition;
}

/** Whole pounds, or pounds and up to two digits of pence. */
const PENCE_PATTERN = /^\d+(\.\d{1,2})?$/;

export type ListingErrors = Partial<Record<'title' | 'description' | 'price' | 'photos', string>>;

export function validateListingDraft(d: ListingDraft, photoCount: number): ListingErrors {
  const errors: ListingErrors = {};
  const title = d.title.trim();
  if (title.length < TITLE_MIN) errors.title = 'Give your item a short title, like "Oak dining table".';
  else if (title.length > TITLE_MAX) errors.title = `Keep the title under ${TITLE_MAX} characters.`;
  if (d.description.length > DESCRIPTION_MAX) errors.description = `Keep the description under ${DESCRIPTION_MAX} characters.`;
  if (!errors.title) {
    const restricted = restrictedItemProblem(d.title, d.description);
    if (restricted) errors.title = restricted;
  }
  if (!d.isFree) {
    const raw = d.price.trim();
    const n = Number(raw);
    if (raw === '' || !Number.isFinite(n)) errors.price = 'Enter a price, or mark the item as free.';
    else if (!PENCE_PATTERN.test(raw)) errors.price = 'Use pounds and pence, like 12.50.';
    else if (n < MIN_CARD_PRICE) errors.price = 'The lowest price is 30p. For less, mark the item as free.';
    else if (n > PRICE_MAX) errors.price = `The highest price is ${money(PRICE_MAX)}.`;
  }
  if (photoCount === 0) errors.photos = 'Add at least one photo of the real item.';
  else if (photoCount > MAX_LISTING_PHOTOS) errors.photos = `Add up to ${MAX_LISTING_PHOTOS} photos.`;
  return errors;
}

/** The text fields written to `items`, matching what the rules accept. */
export function listingFields(d: ListingDraft) {
  const price = d.isFree ? 0 : Math.round(Number(d.price) * 100) / 100;
  return {
    title: d.title.trim(),
    description: d.description.trim(),
    price,
    isFree: price === 0,
    category: (CATEGORIES as readonly string[]).includes(d.category) ? d.category : 'other',
    condition: d.condition,
  };
}

export function draftFromListing(l: Listing): ListingDraft {
  return {
    title: l.title,
    description: l.description,
    price: l.isFree ? '' : String(l.price),
    isFree: l.isFree,
    category: (CATEGORIES as readonly string[]).includes(l.category) ? l.category : 'other',
    condition: l.condition ?? 'used_good',
  };
}

// ---------------------------------------------------------------------------
// Offers
// ---------------------------------------------------------------------------

/** A message for the buyer, or null if the amount can be offered. */
export function offerProblem(amount: string, asking: number): string | null {
  const raw = amount.trim();
  const n = Number(raw);
  if (raw === '' || !Number.isFinite(n) || n <= 0) return 'Enter how much you would like to pay.';
  if (!PENCE_PATTERN.test(raw)) return 'Use pounds and pence, like 12.50.';
  if (n >= asking) return `That is not below the asking price of ${money(asking)}. Add the item to your bag instead.`;
  return null;
}

/** Suggested offers: 90% and 80% of the asking price, rounded to whole pounds when it is over £10. */
export function offerSuggestions(asking: number): number[] {
  const round = (n: number) => (asking >= 10 ? Math.round(n) : Math.round(n * 100) / 100);
  return [...new Set([round(asking * 0.9), round(asking * 0.8)])].filter((n) => n > 0 && n < asking);
}

/** What the seller reads in chat. Offers are only seen there, so this is the offer. */
export function offerChatMessage(listing: Pick<Listing, 'title' | 'price'>, amount: number, note: string): string {
  const base = `Offer: ${money(amount)} for "${listing.title}" (asking ${money(listing.price)}).`;
  const extra = note.trim();
  return (extra ? `${base} ${extra}` : base).slice(0, 1000);
}

// ---------------------------------------------------------------------------
// Recently viewed (shown on Home)
// ---------------------------------------------------------------------------

export const RECENTLY_VIEWED_KEY = 'urbanNet_recentlyViewed';

export interface RecentlyViewed {
  id: string;
  title: string;
  /** null for free items. */
  price: number | null;
  image: string | null;
  timestamp: string;
}

export function addRecentlyViewed(list: unknown, l: Listing, now: Date = new Date()): RecentlyViewed[] {
  const prev = Array.isArray(list) ? (list as RecentlyViewed[]).filter((x) => x && typeof x.id === 'string' && x.id !== l.id) : [];
  const image = l.images[0] && l.images[0].startsWith('https:') ? l.images[0] : null;
  return [{ id: l.id, title: l.title, price: l.isFree ? null : l.price, image, timestamp: now.toISOString() }, ...prev].slice(0, 4);
}
