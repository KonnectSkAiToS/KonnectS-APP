import { describe, expect, it } from 'vitest';
import { buildArea } from './location';
import {
  coverPhoto, distanceLabel, isVerifiedJob, itemTextFields, parsePortfolioItem, rankItems, statusNote, validateDraft,
  type PortfolioDraft, type PortfolioItem,
} from './model';

const AREA = buildArea('SW11', 'Wandsworth', { lat: 51.4645, lng: -0.1636 });
const photo = (n: number) => ({ path: `portfolio/w1/i1/${n}.jpg`, url: `https://firebasestorage.googleapis.com/${n}` });

const draft = (over: Partial<PortfolioDraft> = {}): PortfolioDraft => ({
  trade: 'plumbing', title: 'New bathroom suite', caption: '', timeTaken: '', priceRange: '',
  photoCount: 1, hasBefore: false, hasAfter: false, area: AREA, ...over,
});

describe('validateDraft', () => {
  it('accepts a complete draft', () => {
    expect(validateDraft(draft())).toEqual({});
  });
  it('needs a trade, a title, an area and at least one photo', () => {
    const errors = validateDraft(draft({ trade: '', title: '  ', area: null, photoCount: 0 }));
    expect(Object.keys(errors).sort()).toEqual(['area', 'photos', 'title', 'trade']);
  });
  it('limits photos to 6, or 4 extra with a before/after pair', () => {
    expect(validateDraft(draft({ photoCount: 6 })).photos).toBeUndefined();
    expect(validateDraft(draft({ photoCount: 7 })).photos).toBeDefined();
    expect(validateDraft(draft({ photoCount: 0, hasBefore: true, hasAfter: true })).photos).toBeUndefined();
    expect(validateDraft(draft({ photoCount: 4, hasBefore: true, hasAfter: true })).photos).toBeUndefined();
    expect(validateDraft(draft({ photoCount: 5, hasBefore: true, hasAfter: true })).photos).toBeDefined();
  });
  it('needs both halves of a before/after pair', () => {
    expect(validateDraft(draft({ hasBefore: true })).photos).toMatch(/after/);
    expect(validateDraft(draft({ hasAfter: true })).photos).toMatch(/before/);
  });
  it('enforces text limits', () => {
    expect(validateDraft(draft({ title: 'x'.repeat(81) })).title).toBeDefined();
    expect(validateDraft(draft({ caption: 'x'.repeat(501) })).caption).toBeDefined();
    expect(validateDraft(draft({ priceRange: 'x'.repeat(41) })).priceRange).toBeDefined();
  });
});

describe('itemTextFields', () => {
  it('trims text and leaves out empty optional fields', () => {
    const fields = itemTextFields({ ...draft({ title: '  Boiler swap ', timeTaken: ' 1 day ' }), trade: 'plumbing', area: AREA });
    expect(fields).toMatchObject({ title: 'Boiler swap', timeTaken: '1 day', outcode: 'SW11', geo4: AREA.geo4 });
    expect(fields).not.toHaveProperty('priceRange');
  });
});

describe('parsePortfolioItem', () => {
  const valid = { workerId: 'w1', trade: 'plumbing', title: 'T', status: 'live', geohash5: AREA.geohash5, photos: [photo(0)] };

  it('reads a valid document', () => {
    const item = parsePortfolioItem('i1', { ...valid, createdAt: { toDate: () => new Date(5) } });
    expect(item?.createdAt?.getTime()).toBe(5);
    expect(item?.photos).toHaveLength(1);
  });
  it('skips documents with an unknown status, no media or bad fields', () => {
    expect(parsePortfolioItem('i1', { ...valid, status: 'draft' })).toBeNull();
    expect(parsePortfolioItem('i1', { ...valid, photos: [] })).toBeNull();
    expect(parsePortfolioItem('i1', { ...valid, trade: 'magic' })).toBeNull();
    expect(parsePortfolioItem('i1', { ...valid, geohash5: 'nope!' })).toBeNull();
    expect(parsePortfolioItem('i1', null)).toBeNull();
  });
  it('accepts a before/after pair without other photos, and drops half a pair', () => {
    expect(parsePortfolioItem('i1', { ...valid, photos: [], before: photo(1), after: photo(2) })?.after).toEqual(photo(2));
    expect(parsePortfolioItem('i1', { ...valid, before: photo(1) })?.before).toBeNull();
  });
  it('reads a KonnectS job and its consent state', () => {
    const job = parsePortfolioItem('b1', { ...valid, bookingId: 'b1', customerId: 'c1', status: 'pending_consent' });
    expect(job).toMatchObject({ bookingId: 'b1', customerId: 'c1', status: 'pending_consent' });
    expect(parsePortfolioItem('b1', { ...valid, bookingId: 'b1' })?.bookingId).toBeNull(); // half a link is not a job
  });
  it('keeps a declined or removed job without photos, so the worker can see what happened', () => {
    const gone = { ...valid, photos: [], bookingId: 'b1', customerId: 'c1' };
    expect(parsePortfolioItem('b1', { ...gone, status: 'removed_by_customer' })?.photos).toEqual([]);
    expect(parsePortfolioItem('b1', { ...gone, status: 'declined_by_customer' })).not.toBeNull();
    expect(parsePortfolioItem('b1', { ...gone, status: 'pending_consent' })).toBeNull();
  });
});

describe('verified jobs', () => {
  it('counts only an approved, booking-linked item as verified', () => {
    expect(isVerifiedJob({ bookingId: 'b1', status: 'live' })).toBe(true);
    expect(isVerifiedJob({ bookingId: 'b1', status: 'pending_consent' })).toBe(false);
    expect(isVerifiedJob({ bookingId: null, status: 'live' })).toBe(false);
  });
  it('explains non-live states to each side', () => {
    expect(statusNote({ status: 'live' }, 'worker')).toBeNull();
    expect(statusNote({ status: 'pending_consent' }, 'worker')).toMatch(/customer to approve/);
    expect(statusNote({ status: 'pending_consent' }, 'customer')).toMatch(/your approval/);
    expect(statusNote({ status: 'removed_by_customer' }, 'worker')).toMatch(/deleted/);
  });
});

describe('coverPhoto', () => {
  it('prefers the after shot', () => {
    expect(coverPhoto({ photos: [photo(0)], after: photo(9) })).toEqual(photo(9));
    expect(coverPhoto({ photos: [photo(0)], after: null })).toEqual(photo(0));
  });
});

describe('rankItems', () => {
  const item = (id: string, geohash5: string, created: number, bookingId: string | null = null): PortfolioItem => ({
    id, workerId: 'w', trade: 'plumbing', title: id, caption: '', photos: [photo(0)], before: null, after: null,
    area: '', outcode: 'SW11', geohash5, timeTaken: '', priceRange: '',
    bookingId, customerId: bookingId ? 'c' : null, status: 'live', createdAt: new Date(created),
  });
  const viewer = { lat: 51.4645, lng: -0.1636 }; // SW11

  it('drops items outside the radius and puts nearer bands first, newest first within a band', () => {
    const near = item('near-old', AREA.geohash5, 1);
    const nearNew = item('near-new', AREA.geohash5, 2);
    const croydon = item('croydon', buildArea('CR0', null, { lat: 51.3727, lng: -0.1099 }).geohash5, 3); // about 7 mi
    const manchester = item('manchester', buildArea('M1', null, { lat: 53.4808, lng: -2.2426 }).geohash5, 4);
    const ranked = rankItems([croydon, near, manchester, nearNew], viewer, 10);
    expect(ranked.map((r) => r.id)).toEqual(['near-new', 'near-old', 'croydon']);
    expect(ranked[2].distanceMiles).toBeGreaterThan(5);
  });
  it('puts verified jobs first, even when a little further away or older', () => {
    const croydonJob = item('croydon-job', buildArea('CR0', null, { lat: 51.3727, lng: -0.1099 }).geohash5, 1, 'b1');
    const near = item('near', AREA.geohash5, 9);
    expect(rankItems([near, croydonJob], viewer, 10).map((r) => r.id)).toEqual(['croydon-job', 'near']);
  });
  it('sorts by newest when there is no viewer location', () => {
    const ranked = rankItems([item('a', AREA.geohash5, 1), item('b', AREA.geohash5, 2)], null, 10);
    expect(ranked.map((r) => r.id)).toEqual(['b', 'a']);
    expect(ranked[0].distanceMiles).toBeNull();
  });
});

describe('distanceLabel', () => {
  it('rounds and handles short distances', () => {
    expect(distanceLabel(null)).toBeNull();
    expect(distanceLabel(0.4)).toBe('Under 1 mi away');
    expect(distanceLabel(6.6)).toBe('About 7 mi away');
  });
});
