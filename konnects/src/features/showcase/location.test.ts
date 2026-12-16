import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AreaLookupError, buildArea, clearAreaCache, normalizeOutcode, outcodeFromAddress, parseOutcodeResponse, resolveOutcode } from './location';

describe('normalizeOutcode', () => {
  it.each([
    ['sw11', 'SW11'],
    [' m1 ', 'M1'],
    ['EC1A', 'EC1A'],
    ['W1D', 'W1D'],
    ['SW11 1AA', 'SW11'],
    ['m11aa', 'M1'],
    ['ec1a1bb', 'EC1A'],
  ])('%s -> %s', (input, expected) => expect(normalizeOutcode(input)).toBe(expected));

  it.each(['', 'London', '11', 'SW', 'SW11 1A', 'ABC1'])('rejects %s', (input) => expect(normalizeOutcode(input)).toBeNull());
});

describe('outcodeFromAddress', () => {
  it('keeps only the district of a full postcode in an address', () => {
    expect(outcodeFromAddress('12 Lavender Hill, London SW11 5QJ')).toBe('SW11');
    expect(outcodeFromAddress('flat 2, m1 1ae, Manchester')).toBe('M1');
  });
  it('returns null without a full postcode', () => {
    expect(outcodeFromAddress('Shoreditch, London')).toBeNull();
    expect(outcodeFromAddress(undefined)).toBeNull();
  });
});

describe('buildArea', () => {
  it('derives the geohash prefixes and the label', () => {
    const area = buildArea('SW11', 'Wandsworth', { lat: 51.4645, lng: -0.1636 });
    expect(area.area).toBe('SW11, Wandsworth');
    expect(area.geohash5).toHaveLength(5);
    expect(area.geo4).toBe(area.geohash5.slice(0, 4));
    expect(area.geo3).toBe(area.geohash5.slice(0, 3));
  });
  it('trims long labels to 40 characters', () => {
    expect(buildArea('AB1', 'A'.repeat(60), { lat: 57, lng: -2 }).area.length).toBeLessThanOrEqual(40);
  });
});

describe('parseOutcodeResponse', () => {
  it('reads a postcodes.io result', () => {
    const area = parseOutcodeResponse('SW11', { status: 200, result: { latitude: 51.46, longitude: -0.16, admin_district: ['Wandsworth', 'Lambeth'] } });
    expect(area?.area).toBe('SW11, Wandsworth');
  });
  it('falls back to the district alone without a borough', () => {
    expect(parseOutcodeResponse('SW11', { result: { latitude: 51.46, longitude: -0.16 } })?.area).toBe('SW11');
  });
  it('rejects malformed bodies', () => {
    expect(parseOutcodeResponse('SW11', null)).toBeNull();
    expect(parseOutcodeResponse('SW11', { result: null })).toBeNull();
    expect(parseOutcodeResponse('SW11', { result: { latitude: 'x', longitude: 0 } })).toBeNull();
  });
});

describe('resolveOutcode', () => {
  beforeEach(() => clearAreaCache());

  const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));

  it('sends only the district and caches the answer', async () => {
    const fetcher = vi.fn(() => ok({ result: { latitude: 51.46, longitude: -0.16, admin_district: ['Wandsworth'] } }));
    const first = await resolveOutcode('sw11 1aa', fetcher as unknown as typeof fetch);
    await resolveOutcode('SW11', fetcher as unknown as typeof fetch);
    expect(first.outcode).toBe('SW11');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]).toBeDefined();
    expect(String((fetcher.mock.calls[0] as unknown[])[0])).toBe('https://api.postcodes.io/outcodes/SW11');
  });

  it('explains an unknown district', async () => {
    const fetcher = vi.fn(() => Promise.resolve(new Response('{}', { status: 404 })));
    await expect(resolveOutcode('ZZ9', fetcher as unknown as typeof fetch)).rejects.toMatchObject({ kind: 'not_found' });
  });

  it('explains a network failure', async () => {
    const fetcher = vi.fn(() => Promise.reject(new TypeError('offline')));
    await expect(resolveOutcode('SW11', fetcher as unknown as typeof fetch)).rejects.toBeInstanceOf(AreaLookupError);
  });

  it('rejects input that is not a district without calling the API', async () => {
    const fetcher = vi.fn();
    await expect(resolveOutcode('London', fetcher as unknown as typeof fetch)).rejects.toMatchObject({ kind: 'not_found' });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
