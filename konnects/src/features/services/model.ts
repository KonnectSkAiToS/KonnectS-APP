/**
 * Services directory: pure logic for listing workers from public_profiles.
 *
 * A worker's public profile carries name, avatar, worker type, rating,
 * review count, ID verification and an optional hourly rate. It carries no
 * location or availability, so nothing here filters or sorts by distance or
 * "free today": the screen must not promise what the data cannot back.
 */
import type { PublicProfile } from '../profile/publicProfile';

/** Same values as `WorkerType` in src/types, plus 'all'. */
export const CATEGORY_IDS = ['all', 'plumber', 'electrician', 'cleaner', 'mechanic', 'doctor', 'cab_owner', 'security', 'other'] as const;
export type CategoryId = (typeof CATEGORY_IDS)[number];

export const CATEGORY_LABELS: Record<CategoryId, string> = {
  all: 'All',
  plumber: 'Plumbing',
  electrician: 'Electrical',
  cleaner: 'Cleaning',
  mechanic: 'Mechanics',
  doctor: 'Healthcare',
  cab_owner: 'Drivers',
  security: 'Security',
  other: 'Other services',
};

/** What a worker of each type is called on a card. */
export const ROLE_LABELS: Record<Exclude<CategoryId, 'all'>, string> = {
  plumber: 'Plumber',
  electrician: 'Electrician',
  cleaner: 'Cleaner',
  mechanic: 'Mechanic',
  doctor: 'Healthcare professional',
  cab_owner: 'Driver',
  security: 'Security',
  other: 'Local professional',
};

/** Words people search with, so "find a plumber" or "boiler" match plumbers. */
const KEYWORDS: Record<Exclude<CategoryId, 'all'>, string[]> = {
  plumber: ['plumber', 'plumbing', 'leak', 'boiler', 'pipe', 'drain', 'bathroom', 'radiator'],
  electrician: ['electrician', 'electrical', 'electric', 'wiring', 'lighting', 'fuse', 'socket'],
  cleaner: ['cleaner', 'cleaning', 'clean', 'domestic', 'housekeeping', 'tenancy'],
  mechanic: ['mechanic', 'garage', 'car repair', 'mot', 'tyre', 'brakes'],
  doctor: ['doctor', 'gp', 'health', 'healthcare', 'medical', 'nurse', 'physio'],
  cab_owner: ['driver', 'cab', 'taxi', 'chauffeur', 'airport'],
  security: ['security', 'guard', 'locksmith', 'locks', 'alarm', 'cctv'],
  other: ['handyman', 'carpenter', 'painter', 'decorator', 'gardener'],
};

/** Unknown or missing worker types count as "other". */
export function categoryOf(workerType: string | null | undefined): Exclude<CategoryId, 'all'> {
  return workerType && workerType !== 'all' && (CATEGORY_IDS as readonly string[]).includes(workerType)
    ? (workerType as Exclude<CategoryId, 'all'>)
    : 'other';
}

export function isCategoryId(value: unknown): value is CategoryId {
  return typeof value === 'string' && (CATEGORY_IDS as readonly string[]).includes(value);
}

export function roleLabel(workerType: string | null | undefined): string {
  return ROLE_LABELS[categoryOf(workerType)];
}

export function matchesSearch(worker: PublicProfile, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const cat = categoryOf(worker.workerType);
  const haystack = [worker.fullName, worker.username, CATEGORY_LABELS[cat], ROLE_LABELS[cat]].map((s) => s.toLowerCase());
  if (haystack.some((s) => s.includes(q))) return true;
  // Keyword match both ways: "boil" finds "boiler", "find a plumber" contains "plumber".
  return KEYWORDS[cat].some((k) => (q.length >= 3 && k.includes(q)) || q.includes(k));
}

export type SortKey = 'recommended' | 'rating' | 'price';
export const SORT_LABELS: Record<SortKey, string> = {
  recommended: 'Recommended',
  rating: 'Highest rated',
  price: 'Lowest price',
};

export interface DirectoryFilters {
  category: CategoryId;
  query: string;
  verifiedOnly: boolean;
  /** Minimum star rating, or null for any. Only workers with reviews can meet one. */
  minRating: number | null;
}

export const NO_FILTERS: DirectoryFilters = { category: 'all', query: '', verifiedOnly: false, minRating: null };

export function hasActiveFilters(f: DirectoryFilters): boolean {
  return f.category !== 'all' || f.query.trim() !== '' || f.verifiedOnly || f.minRating !== null;
}

/**
 * A rating that does not let one 5-star review beat fifty 4.8s: the average
 * is pulled toward 4.0 by the equivalent of three extra reviews.
 */
export function trustScore(w: Pick<PublicProfile, 'rating' | 'reviewCount' | 'verified'>): number {
  const prior = 4;
  const weight = 3;
  const n = Math.max(0, w.reviewCount);
  const rated = n > 0 ? (w.rating * n + prior * weight) / (n + weight) : 0;
  return (w.verified ? 10 : 0) + rated;
}

const byName = (a: PublicProfile, b: PublicProfile) => a.fullName.localeCompare(b.fullName);

export function sortWorkers(workers: PublicProfile[], sort: SortKey): PublicProfile[] {
  const list = [...workers];
  switch (sort) {
    case 'rating':
      return list.sort((a, b) =>
        Number(b.reviewCount > 0) - Number(a.reviewCount > 0) ||
        b.rating - a.rating ||
        b.reviewCount - a.reviewCount ||
        byName(a, b));
    case 'price':
      // Workers without a listed rate go last: "lowest price" should not lead with unknowns.
      return list.sort((a, b) =>
        (a.hourlyRate ?? Infinity) - (b.hourlyRate ?? Infinity) ||
        trustScore(b) - trustScore(a) ||
        byName(a, b));
    default:
      return list.sort((a, b) => trustScore(b) - trustScore(a) || byName(a, b));
  }
}

export function filterWorkers(workers: PublicProfile[], f: DirectoryFilters): PublicProfile[] {
  return workers.filter((w) =>
    (f.category === 'all' || categoryOf(w.workerType) === f.category) &&
    (!f.verifiedOnly || w.verified) &&
    (f.minRating === null || (w.reviewCount > 0 && w.rating >= f.minRating)) &&
    matchesSearch(w, f.query));
}

/** How many workers each category has, for the chips. Categories with none are left out. */
export function categoryCounts(workers: PublicProfile[]): Map<CategoryId, number> {
  const counts = new Map<CategoryId, number>([['all', workers.length]]);
  for (const w of workers) {
    const c = categoryOf(w.workerType);
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return counts;
}

export function formatRate(rate: number | null): string | null {
  if (rate === null || !Number.isFinite(rate) || rate <= 0) return null;
  return `£${Number.isInteger(rate) ? rate : rate.toFixed(2)}/hr`;
}
