/**
 * Portfolio items: the shape stored in `portfolio_items/{itemId}`, form
 * validation, and ranking for the nearby grid. Pure functions only.
 *
 * An item never carries the worker's name, avatar, rating or badges: those
 * are read from `public_profiles/{workerId}`, which the rules keep in step
 * with the worker's real account, so they cannot be invented per item.
 */
import { decodeGeohash, distanceMiles, GEOHASH_PATTERN, type LatLng } from './geo';
import { OUTCODE_PATTERN, type ResolvedArea } from './location';
import { isTrade, type Trade } from './trades';

// Limits. The *_MAX values must stay in step with firestore.rules.
export const MAX_PHOTOS = 6;
export const MAX_EXTRA_PHOTOS_WITH_PAIR = MAX_PHOTOS - 2;
export const MAX_LIVE_ITEMS_PER_WORKER = 50;
export const TITLE_MAX = 80;
export const CAPTION_MAX = 500;
export const DETAIL_MAX = 40;
export const RADIUS_OPTIONS = [5, 10, 25] as const;
export type RadiusMiles = (typeof RADIUS_OPTIONS)[number];
export const DEFAULT_RADIUS: RadiusMiles = 10;

export interface PortfolioPhoto {
  path: string;
  url: string;
}

/**
 * live: anyone can see it. pending_consent: a KonnectS job waiting for its
 * customer to approve. declined_by_customer / removed_by_customer: the
 * customer said no (a Cloud Function then deletes the photos). hidden: taken
 * down by an admin (phase 4).
 */
export type PortfolioStatus = 'live' | 'pending_consent' | 'declined_by_customer' | 'removed_by_customer' | 'hidden';
const STATUSES: readonly PortfolioStatus[] = ['live', 'pending_consent', 'declined_by_customer', 'removed_by_customer', 'hidden'];
/** States whose photos are (or are about to be) deleted. */
const PHOTOS_GONE: readonly PortfolioStatus[] = ['declined_by_customer', 'removed_by_customer'];

export interface PortfolioItem {
  id: string;
  workerId: string;
  trade: Trade;
  title: string;
  caption: string;
  photos: PortfolioPhoto[];
  before: PortfolioPhoto | null;
  after: PortfolioPhoto | null;
  area: string;
  outcode: string;
  geohash5: string;
  timeTaken: string;
  priceRange: string;
  /** Set on a "KonnectS job": the completed booking it shows (also the item's ID) and that booking's customer. */
  bookingId: string | null;
  customerId: string | null;
  status: PortfolioStatus;
  createdAt: Date | null;
}

function parsePhoto(value: unknown): PortfolioPhoto | null {
  if (!value || typeof value !== 'object') return null;
  const { path, url } = value as Record<string, unknown>;
  return typeof path === 'string' && typeof url === 'string' && path && url ? { path, url } : null;
}

function toDate(value: unknown): Date | null {
  if (value instanceof Date) return value;
  if (value && typeof value === 'object' && typeof (value as { toDate?: unknown }).toDate === 'function') {
    try {
      return (value as { toDate: () => Date }).toDate();
    } catch {
      return null;
    }
  }
  return null;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** Reads a Firestore document defensively. Anything unusable becomes null and is skipped. */
export function parsePortfolioItem(id: string, data: unknown): PortfolioItem | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (typeof d.workerId !== 'string' || !d.workerId || !isTrade(d.trade)) return null;
  if (typeof d.status !== 'string' || !(STATUSES as readonly string[]).includes(d.status)) return null;
  const status = d.status as PortfolioStatus;
  if (typeof d.geohash5 !== 'string' || d.geohash5.length !== 5 || !GEOHASH_PATTERN.test(d.geohash5)) return null;
  const photos = Array.isArray(d.photos) ? d.photos.map(parsePhoto).filter((p): p is PortfolioPhoto => p !== null) : [];
  const before = parsePhoto(d.before);
  const after = parsePhoto(d.after);
  const pair = before && after ? { before, after } : { before: null, after: null };
  if (photos.length === 0 && !pair.before && !PHOTOS_GONE.includes(status)) return null;
  const bookingId = typeof d.bookingId === 'string' && d.bookingId ? d.bookingId : null;
  const customerId = typeof d.customerId === 'string' && d.customerId ? d.customerId : null;
  return {
    id,
    workerId: d.workerId,
    trade: d.trade,
    title: str(d.title),
    caption: str(d.caption),
    photos,
    ...pair,
    area: str(d.area),
    outcode: str(d.outcode),
    geohash5: d.geohash5,
    timeTaken: str(d.timeTaken),
    priceRange: str(d.priceRange),
    bookingId: bookingId && customerId ? bookingId : null,
    customerId: bookingId && customerId ? customerId : null,
    status,
    createdAt: toDate(d.createdAt),
  };
}

/**
 * "Verified job": linked to a KonnectS booking that its customer confirmed
 * was done, and approved by that customer for showing. The rules only let an
 * item with a booking go live through the customer, so this is not a claim
 * the worker can make alone.
 */
export function isVerifiedJob(item: Pick<PortfolioItem, 'bookingId' | 'status'>): boolean {
  return item.bookingId !== null && item.status === 'live';
}

/** What the worker (or customer) is told about an item that is not simply live. Null when it is. */
export function statusNote(item: Pick<PortfolioItem, 'status'>, viewer: 'worker' | 'customer'): string | null {
  switch (item.status) {
    case 'pending_consent':
      return viewer === 'worker' ? 'Waiting for the customer to approve' : 'Waiting for your approval';
    case 'declined_by_customer':
      return viewer === 'worker' ? 'The customer chose not to publish this. Its photos were deleted.' : 'You chose not to publish this. Its photos were deleted.';
    case 'removed_by_customer':
      return viewer === 'worker' ? 'The customer removed this. Its photos were deleted.' : 'You removed this. Its photos were deleted.';
    case 'hidden':
      return 'Hidden by KonnectS';
    default:
      return null;
  }
}

/** The photo to show on a card: the "after" shot of a pair, else the first photo. */
export function coverPhoto(item: Pick<PortfolioItem, 'photos' | 'after'>): PortfolioPhoto | null {
  return item.after ?? item.photos[0] ?? null;
}

export interface PortfolioDraft {
  trade: Trade | '';
  title: string;
  caption: string;
  timeTaken: string;
  priceRange: string;
  photoCount: number;
  hasBefore: boolean;
  hasAfter: boolean;
  area: ResolvedArea | null;
}

export type DraftErrors = Partial<Record<'trade' | 'title' | 'caption' | 'photos' | 'area' | 'timeTaken' | 'priceRange', string>>;

export type TextDraft = Pick<PortfolioDraft, 'trade' | 'title' | 'caption' | 'timeTaken' | 'priceRange'>;

/** The text checks shared by posting and editing. */
export function validateText(draft: TextDraft): DraftErrors {
  const errors: DraftErrors = {};
  if (!draft.trade) errors.trade = 'Choose the trade this job was for.';
  const title = draft.title.trim();
  if (!title) errors.title = 'Give the job a short title.';
  else if (title.length > TITLE_MAX) errors.title = `Keep the title under ${TITLE_MAX} characters.`;
  if (draft.caption.trim().length > CAPTION_MAX) errors.caption = `Keep the description under ${CAPTION_MAX} characters.`;
  if (draft.timeTaken.trim().length > DETAIL_MAX) errors.timeTaken = `Keep this under ${DETAIL_MAX} characters.`;
  if (draft.priceRange.trim().length > DETAIL_MAX) errors.priceRange = `Keep this under ${DETAIL_MAX} characters.`;
  return errors;
}

export function validateDraft(draft: PortfolioDraft): DraftErrors {
  const errors = validateText(draft);
  if (draft.hasBefore !== draft.hasAfter) {
    errors.photos = draft.hasBefore ? 'Add the "after" photo too, or remove the "before" photo.' : 'Add the "before" photo too, or remove the "after" photo.';
  } else if (draft.hasBefore) {
    if (draft.photoCount > MAX_EXTRA_PHOTOS_WITH_PAIR) errors.photos = `With a before/after pair you can add up to ${MAX_EXTRA_PHOTOS_WITH_PAIR} more photos.`;
  } else if (draft.photoCount === 0) {
    errors.photos = 'Add at least one photo of the finished work.';
  } else if (draft.photoCount > MAX_PHOTOS) {
    errors.photos = `You can add up to ${MAX_PHOTOS} photos.`;
  }
  if (!draft.area) errors.area = 'Add the postcode district where you did the job.';
  return errors;
}

/** The text fields of a new item as they are written to Firestore (photos, status and timestamps are added by the service). */
export function itemTextFields(draft: PortfolioDraft & { trade: Trade; area: ResolvedArea }) {
  if (!OUTCODE_PATTERN.test(draft.area.outcode)) throw new Error('Invalid district');
  const fields: Record<string, string> = {
    trade: draft.trade,
    title: draft.title.trim(),
    caption: draft.caption.trim(),
    area: draft.area.area,
    outcode: draft.area.outcode,
    geohash5: draft.area.geohash5,
    geo4: draft.area.geo4,
    geo3: draft.area.geo3,
  };
  if (draft.timeTaken.trim()) fields.timeTaken = draft.timeTaken.trim();
  if (draft.priceRange.trim()) fields.priceRange = draft.priceRange.trim();
  return fields;
}

export interface RankedItem extends PortfolioItem {
  /** Approximate distance from the viewer to the centre of the item's area cell; null without a viewer location. */
  distanceMiles: number | null;
}

const DISTANCE_BANDS = [5, 10, 25];
const band = (miles: number | null) => {
  if (miles === null) return 0;
  const i = DISTANCE_BANDS.findIndex((limit) => miles <= limit);
  return i === -1 ? DISTANCE_BANDS.length : i;
};

/**
 * Adds distances, drops items outside the radius and sorts: verified jobs
 * first, then nearer distance band, then newest.
 */
export function rankItems(items: PortfolioItem[], viewer: LatLng | null, radiusMiles: number): RankedItem[] {
  const ranked: RankedItem[] = items.map((item) => ({
    ...item,
    distanceMiles: viewer ? distanceMiles(viewer, decodeGeohash(item.geohash5).center) : null,
  }));
  return ranked
    .filter((item) => item.distanceMiles === null || item.distanceMiles <= radiusMiles)
    .sort((a, b) =>
      Number(isVerifiedJob(b)) - Number(isVerifiedJob(a)) ||
      band(a.distanceMiles) - band(b.distanceMiles) ||
      (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0),
    );
}

export function distanceLabel(miles: number | null): string | null {
  if (miles === null) return null;
  if (miles < 1) return 'Under 1 mi away';
  return `About ${Math.round(miles)} mi away`;
}
