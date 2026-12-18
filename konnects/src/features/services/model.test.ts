import { describe, expect, it } from 'vitest';
import type { PublicProfile } from '../profile/publicProfile';
import {
  NO_FILTERS, categoryCounts, categoryOf, filterWorkers, formatRate, hasActiveFilters, matchesSearch, roleLabel, sortWorkers, trustScore,
} from './model';

const worker = (over: Partial<PublicProfile> & { uid: string }): PublicProfile => ({
  username: over.uid,
  fullName: over.uid,
  avatarUrl: null,
  workerType: 'other',
  isWorker: true,
  rating: 0,
  reviewCount: 0,
  verified: false,
  hourlyRate: null,
  vehicle: null,
  ...over,
});

const priya = worker({ uid: 'priya', fullName: 'Priya Shah', workerType: 'plumber', rating: 4.9, reviewCount: 30, verified: true, hourlyRate: 45 });
const tom = worker({ uid: 'tom', fullName: 'Tom Okafor', workerType: 'electrician', rating: 4.6, reviewCount: 8, verified: true, hourlyRate: 50 });
const megan = worker({ uid: 'megan', fullName: 'Megan Price', workerType: 'cleaner', rating: 5, reviewCount: 1, hourlyRate: 18 });
const dan = worker({ uid: 'dan', fullName: 'Daniel Kowalski', workerType: 'other' });
const all = [dan, megan, tom, priya];

describe('categoryOf / roleLabel', () => {
  it('maps known worker types and treats anything else as other', () => {
    expect(categoryOf('plumber')).toBe('plumber');
    expect(categoryOf('astronaut')).toBe('other');
    expect(categoryOf(null)).toBe('other');
    expect(categoryOf('all')).toBe('other');
    expect(roleLabel('cab_owner')).toBe('Driver');
  });
});

describe('matchesSearch', () => {
  it('matches names, category labels and trade keywords', () => {
    expect(matchesSearch(priya, 'priya')).toBe(true);
    expect(matchesSearch(priya, 'Plumbing')).toBe(true);
    expect(matchesSearch(priya, 'find a plumber')).toBe(true);
    expect(matchesSearch(priya, 'boil')).toBe(true);
    expect(matchesSearch(priya, 'electrician')).toBe(false);
    expect(matchesSearch(tom, '  ')).toBe(true);
  });

  it('does not let a short fragment match every keyword', () => {
    expect(matchesSearch(priya, 'xz')).toBe(false);
    expect(matchesSearch(megan, 'cleaning service')).toBe(true);
    expect(matchesSearch(dan, 'cleaning service')).toBe(false);
  });
});

describe('filterWorkers', () => {
  it('returns everyone with no filters', () => {
    expect(filterWorkers(all, NO_FILTERS)).toHaveLength(4);
    expect(hasActiveFilters(NO_FILTERS)).toBe(false);
  });

  it('filters by category, verification and rating', () => {
    expect(filterWorkers(all, { ...NO_FILTERS, category: 'cleaner' })).toEqual([megan]);
    expect(filterWorkers(all, { ...NO_FILTERS, verifiedOnly: true }).map((w) => w.uid)).toEqual(['tom', 'priya']);
    expect(filterWorkers(all, { ...NO_FILTERS, minRating: 4.8 }).map((w) => w.uid)).toEqual(['megan', 'priya']);
  });

  it('never lets an unreviewed worker pass a rating filter', () => {
    const noReviews = worker({ uid: 'x', rating: 5, reviewCount: 0 });
    expect(filterWorkers([noReviews], { ...NO_FILTERS, minRating: 4 })).toEqual([]);
  });
});

describe('sortWorkers', () => {
  it('recommends verified, well-reviewed workers first', () => {
    expect(sortWorkers(all, 'recommended').map((w) => w.uid)).toEqual(['priya', 'tom', 'megan', 'dan']);
  });

  it('does not let one 5-star review outrank many strong reviews', () => {
    expect(trustScore({ rating: 5, reviewCount: 1, verified: false })).toBeLessThan(trustScore({ rating: 4.8, reviewCount: 40, verified: false }));
  });

  it('sorts by rating with unreviewed workers last', () => {
    expect(sortWorkers(all, 'rating').map((w) => w.uid)).toEqual(['megan', 'priya', 'tom', 'dan']);
  });

  it('sorts by price with no listed rate last', () => {
    expect(sortWorkers(all, 'price').map((w) => w.uid)).toEqual(['megan', 'priya', 'tom', 'dan']);
  });

  it('does not change the input array', () => {
    const input = [...all];
    sortWorkers(input, 'rating');
    expect(input).toEqual(all);
  });
});

describe('categoryCounts', () => {
  it('counts everyone under all and skips empty categories', () => {
    const counts = categoryCounts(all);
    expect(counts.get('all')).toBe(4);
    expect(counts.get('plumber')).toBe(1);
    expect(counts.has('doctor')).toBe(false);
  });
});

describe('formatRate', () => {
  it('formats whole and fractional pounds and hides missing rates', () => {
    expect(formatRate(45)).toBe('£45/hr');
    expect(formatRate(17.5)).toBe('£17.50/hr');
    expect(formatRate(null)).toBeNull();
    expect(formatRate(0)).toBeNull();
  });
});
