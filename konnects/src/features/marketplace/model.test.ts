import { describe, expect, it } from 'vitest';
import type { PublicProfile } from '../profile/publicProfile';
import {
  activeFilterCount, addRecentlyViewed, addToBagIds, areaLabel, bagTotals, canPayByCard, checkBag, coarseLocation,
  filterListings, listingFields, NO_FILTERS, offerChatMessage, offerProblem, offerSuggestions, parseListing,
  postedLabel, priceLabel, sortListings, statusLabel, validateListingDraft, type Listing, type ListingDraft,
} from './model';

const listing = (over: Partial<Listing> = {}): Listing => ({
  id: 'i1', sellerId: 's1', title: 'Oak table', description: 'Seats six', price: 40, isFree: false,
  category: 'furniture', condition: 'used_good', images: ['https://x/a.jpg'], status: 'available',
  area: 'SW11', coords: { lat: 51.46, lng: -0.16 }, createdAt: new Date('2026-12-01T10:00:00Z'), ...over,
});

const seller = (over: Partial<PublicProfile> = {}): PublicProfile => ({
  uid: 's1', username: 'sam', fullName: 'Sam Seller', avatarUrl: null, workerType: null, isWorker: true,
  rating: 4.9, reviewCount: 3, verified: true, hourlyRate: null, vehicle: null, ...over,
});

describe('parseListing', () => {
  it('reads a stored item and keeps only the area, never the full address', () => {
    const l = parseListing('a', {
      sellerId: 'u', title: ' Bike ', price: 25, isFree: false, category: 'Sports', condition: 'new',
      images: ['https://x/1.jpg', 'javascript:alert(1)', 3], status: 'available',
      location: { address: '12 High Street, London SW11 1AA', lat: 51.4612, lng: -0.1634 },
      createdAt: { seconds: 1_700_000_000 },
    });
    expect(l).toMatchObject({ id: 'a', title: 'Bike', category: 'sports', condition: 'new', images: ['https://x/1.jpg'], area: 'SW11' });
    expect(l?.createdAt?.getTime()).toBe(1_700_000_000_000);
  });
  it('rejects documents without a seller or title, and treats price 0 as free', () => {
    expect(parseListing('a', { title: 'x' })).toBeNull();
    expect(parseListing('a', { sellerId: 'u', title: '  ' })).toBeNull();
    expect(parseListing('a', { sellerId: 'u', title: 'Lamp', price: 0 })?.isFree).toBe(true);
    expect(parseListing('a', { sellerId: 'u', title: 'Lamp', price: -4, status: 'weird' })).toMatchObject({ price: 0, status: 'available' });
  });
});

describe('location', () => {
  it('stores the area and ~1 km coordinates only', () => {
    expect(coarseLocation({ address: 'Flat 2, 5 Elm Road, London E8 3BX', lat: 51.54321, lng: -0.05678 }))
      .toEqual({ address: 'E8', lat: 51.54, lng: -0.06 });
    expect(coarseLocation({ address: 'Somewhere', lat: 200, lng: 0 })).toBeNull();
    expect(coarseLocation(null)).toBeNull();
  });
  it('falls back to a town name, never a street, when there is no postcode', () => {
    expect(areaLabel('Hackney, London')).toBe('Hackney');
    expect(areaLabel('12 High Street, London')).toBe('London');
    expect(areaLabel('Flat 3')).toBeNull();
    expect(areaLabel('')).toBeNull();
  });
});

describe('prices and status', () => {
  it('labels prices and knows what can be paid by card', () => {
    expect(priceLabel({ isFree: true, price: 0 })).toBe('Free');
    expect(priceLabel({ isFree: false, price: 2000 })).toBe('£2,000');
    expect(priceLabel({ isFree: false, price: 4.5 })).toBe('£4.50');
    expect(canPayByCard({ isFree: false, price: 0.29 })).toBe(false);
    expect(canPayByCard({ isFree: false, price: 0.3 })).toBe(true);
    expect(canPayByCard({ isFree: true, price: 0 })).toBe(false);
  });
  it('names statuses in plain words', () => {
    expect(statusLabel('available')).toBeNull();
    expect(statusLabel('pending_pickup')).toBe('Reserved');
    expect(statusLabel('delivered')).toBe('Sold');
    expect(statusLabel('hidden')).toBe('Hidden by support');
  });
  it('says how long ago something was posted', () => {
    const now = new Date('2026-12-17T12:00:00Z');
    expect(postedLabel(new Date('2026-12-17T11:59:40Z'), now)).toBe('Just now');
    expect(postedLabel(new Date('2026-12-17T11:15:00Z'), now)).toBe('45 min ago');
    expect(postedLabel(new Date('2026-12-16T11:00:00Z'), now)).toBe('Yesterday');
    expect(postedLabel(new Date('2026-11-02T11:00:00Z'), now)).toBe('2 Nov');
    expect(postedLabel(null, now)).toBeNull();
  });
});

describe('filterListings / sortListings', () => {
  const items = [
    listing({ id: 'a', title: 'Oak table', price: 40, sellerId: 's1' }),
    listing({ id: 'b', title: 'Kids bike', category: 'sports', price: 0, isFree: true, sellerId: 's2', coords: { lat: 51.6, lng: -0.16 }, createdAt: new Date('2026-12-05') }),
    listing({ id: 'c', title: 'Sofa', price: 120, condition: 'new', sellerId: 's3', coords: null, createdAt: new Date('2026-11-01') }),
  ];
  const sellers = new Map<string, PublicProfile | null>([
    ['s1', seller()],
    ['s2', seller({ uid: 's2', verified: false, rating: 0, reviewCount: 0 })],
    ['s3', null],
  ]);
  const run = (f: Partial<typeof NO_FILTERS>, center: { lat: number; lng: number } | null = null) =>
    filterListings(items, { ...NO_FILTERS, ...f }, { sellers, center }).map((l) => l.id);

  it('matches every search word across title, description and category', () => {
    expect(run({ query: 'oak SEATS' })).toEqual(['a']);
    expect(run({ query: 'sports' })).toEqual(['b']);
    expect(run({ query: 'nothing here' })).toEqual([]);
  });
  it('applies category, condition, price, free and seller filters', () => {
    expect(run({ category: 'furniture' })).toEqual(['a', 'c']);
    expect(run({ condition: 'new' })).toEqual(['c']);
    expect(run({ minPrice: 30, maxPrice: 100 })).toEqual(['a']);
    expect(run({ freeOnly: true })).toEqual(['b']);
    expect(run({ verifiedOnly: true })).toEqual(['a']);
    expect(run({ minRating: 4.5 })).toEqual(['a']);
  });
  it('filters by radius only when the viewer has a location, leaving out items with no place', () => {
    const center = { lat: 51.46, lng: -0.16 };
    expect(run({ radiusMiles: 5 })).toEqual(['a', 'b', 'c']);
    expect(run({ radiusMiles: 5 }, center)).toEqual(['a']);
    expect(run({ radiusMiles: 25 }, center)).toEqual(['a', 'b']);
  });
  it('sorts newest, by price and by distance', () => {
    const ranked = filterListings(items, NO_FILTERS, { sellers, center: { lat: 51.6, lng: -0.16 } });
    expect(sortListings(ranked, 'newest').map((l) => l.id)).toEqual(['b', 'a', 'c']);
    expect(sortListings(ranked, 'price_asc').map((l) => l.id)).toEqual(['b', 'a', 'c']);
    expect(sortListings(ranked, 'price_desc').map((l) => l.id)).toEqual(['c', 'a', 'b']);
    expect(sortListings(ranked, 'nearest').map((l) => l.id)).toEqual(['b', 'a', 'c']);
  });
  it('counts the extra filters that are on', () => {
    expect(activeFilterCount(NO_FILTERS)).toBe(0);
    expect(activeFilterCount({ ...NO_FILTERS, freeOnly: true, minPrice: 5, maxPrice: 9, query: 'x' })).toBe(2);
  });
});

describe('bag', () => {
  it('accepts one seller with payable, available items', () => {
    expect(checkBag([listing({ id: 'a' }), listing({ id: 'b' })], 'buyer')).toEqual({ problem: null, unavailable: [] });
  });
  it('flags sold, free and own items, and mixed sellers', () => {
    const sold = listing({ id: 'a', status: 'sold' });
    const free = listing({ id: 'b', isFree: true, price: 0 });
    const own = listing({ id: 'c', sellerId: 'buyer' });
    expect(checkBag([sold, free, own], 'buyer').unavailable).toEqual(['a', 'b', 'c']);
    expect(checkBag([listing({ id: 'a' }), listing({ id: 'b', sellerId: 's2' })], 'buyer').problem).toMatch(/different sellers/);
    expect(checkBag([], 'buyer').problem).toBe('Your bag is empty.');
  });
  it('adds delivery as the payment server charges it', () => {
    expect(bagTotals([{ price: 10.1 }, { price: 0.2 }], 'individual')).toEqual({ subtotal: 10.3, delivery: 4.99, total: 15.29 });
    expect(bagTotals([{ price: 10 }], 'group')).toEqual({ subtotal: 10, delivery: 3.5, total: 13.5 });
    expect(bagTotals([], 'group').total).toBe(0);
  });
  it('adds an item once', () => {
    expect(addToBagIds(['a'], 'a')).toEqual(['a']);
    expect(addToBagIds(['a'], 'b')).toEqual(['a', 'b']);
  });
});

describe('sell form', () => {
  const draft = (over: Partial<ListingDraft> = {}): ListingDraft => ({
    title: 'Oak table', description: '', price: '40', isFree: false, category: 'furniture', condition: 'used_good', ...over,
  });
  it('accepts a complete draft', () => {
    expect(validateListingDraft(draft(), 1)).toEqual({});
    expect(validateListingDraft(draft({ isFree: true, price: '' }), 2)).toEqual({});
  });
  it('explains what is missing or wrong', () => {
    expect(validateListingDraft(draft({ title: 'ab' }), 1).title).toBeTruthy();
    expect(validateListingDraft(draft({ price: '' }), 1).price).toMatch(/Enter a price/);
    expect(validateListingDraft(draft({ price: '0.10' }), 1).price).toMatch(/30p/);
    expect(validateListingDraft(draft({ price: '12.345' }), 1).price).toMatch(/pounds and pence/);
    expect(validateListingDraft(draft({ price: '999999' }), 1).price).toMatch(/highest/);
    expect(validateListingDraft(draft(), 0).photos).toBeTruthy();
    expect(validateListingDraft(draft(), 7).photos).toBeTruthy();
  });
  it('writes only fields the rules accept', () => {
    expect(listingFields(draft({ title: '  Lamp ', price: '12.5', category: 'made-up' }))).toEqual({
      title: 'Lamp', description: '', price: 12.5, isFree: false, category: 'other', condition: 'used_good',
    });
    expect(listingFields(draft({ isFree: true, price: '30' }))).toMatchObject({ price: 0, isFree: true });
  });
});

describe('offers', () => {
  it('needs an amount in pounds and pence, below the asking price', () => {
    expect(offerProblem('', 40)).toMatch(/Enter/);
    expect(offerProblem('0', 40)).toMatch(/Enter/);
    expect(offerProblem('40', 40)).toMatch(/not below/);
    expect(offerProblem('12.345', 40)).toMatch(/pounds and pence/);
    expect(offerProblem('35', 40)).toBeNull();
  });
  it('suggests 90% and 80%', () => {
    expect(offerSuggestions(40)).toEqual([36, 32]);
    expect(offerSuggestions(5)).toEqual([4.5, 4]);
    expect(offerSuggestions(0.3)).toEqual([0.27, 0.24]);
  });
  it('writes the chat message the seller reads', () => {
    expect(offerChatMessage({ title: 'Oak table', price: 40 }, 35, ' Can collect Sat. ')).toBe('Offer: £35 for "Oak table" (asking £40). Can collect Sat.');
    expect(offerChatMessage({ title: 'Oak table', price: 40 }, 35.5, '')).toBe('Offer: £35.50 for "Oak table" (asking £40).');
  });
});

describe('recently viewed', () => {
  it('keeps the newest four, once each, without data URLs', () => {
    const prev = [1, 2, 3, 4].map((n) => ({ id: `x${n}`, title: 't', price: 1, image: null, timestamp: '' }));
    const out = addRecentlyViewed([{ id: 'i1' }, ...prev], listing({ images: ['data:image/jpeg;base64,AAA'] }), new Date('2026-12-17T00:00:00Z'));
    expect(out.map((x) => x.id)).toEqual(['i1', 'x1', 'x2', 'x3']);
    expect(out[0]).toMatchObject({ image: null, price: 40, timestamp: '2026-12-17T00:00:00.000Z' });
    expect(addRecentlyViewed('garbage', listing({ isFree: true, price: 0 }))[0].price).toBeNull();
  });
});
