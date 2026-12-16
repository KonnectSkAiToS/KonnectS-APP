import { describe, expect, it } from 'vitest';
import { cellsForRadius, cellWithNeighbours, decodeGeohash, distanceMiles, encodeGeohash, isValidLatLng } from './geo';

const LONDON = { lat: 51.5074, lng: -0.1278 };
const MANCHESTER = { lat: 53.4808, lng: -2.2426 };

describe('geohash', () => {
  it('encodes known points', () => {
    expect(encodeGeohash({ lat: 57.64911, lng: 10.40744 }, 11)).toBe('u4pruydqqvj');
    expect(encodeGeohash(LONDON, 5)).toBe('gcpvj');
  });
  it('decodes to a cell containing the original point', () => {
    const cell = decodeGeohash(encodeGeohash(LONDON, 5));
    expect(Math.abs(cell.center.lat - LONDON.lat)).toBeLessThanOrEqual(cell.latSpan / 2);
    expect(Math.abs(cell.center.lng - LONDON.lng)).toBeLessThanOrEqual(cell.lngSpan / 2);
  });
  it('rejects invalid hashes', () => {
    expect(() => decodeGeohash('')).toThrow();
    expect(() => decodeGeohash('gcpva')).toThrow(); // 'a' is not in the alphabet
  });
  it('returns the cell and 8 distinct neighbours of the same precision', () => {
    const cells = cellWithNeighbours('gcpv');
    expect(cells).toHaveLength(9);
    expect(new Set(cells).size).toBe(9);
    expect(cells).toContain('gcpv');
    expect(cells.every((c) => c.length === 4)).toBe(true);
  });
  it('wraps neighbours across the antimeridian', () => {
    const cells = cellWithNeighbours(encodeGeohash({ lat: 0, lng: 179.99 }, 3));
    expect(cells).toHaveLength(9);
    expect(cells.some((c) => decodeGeohash(c).center.lng < 0)).toBe(true);
  });
});

describe('distance', () => {
  it('measures London to Manchester at about 163 miles', () => {
    expect(distanceMiles(LONDON, MANCHESTER)).toBeGreaterThan(158);
    expect(distanceMiles(LONDON, MANCHESTER)).toBeLessThan(168);
  });
  it('is zero for the same point', () => {
    expect(distanceMiles(LONDON, LONDON)).toBe(0);
  });
});

describe('cellsForRadius', () => {
  it('uses 4-character cells up to 10 miles and 3-character cells for 25 miles in the UK', () => {
    expect(cellsForRadius(LONDON, 5).field).toBe('geo4');
    expect(cellsForRadius(LONDON, 10).field).toBe('geo4');
    expect(cellsForRadius({ lat: 58.5, lng: -3.5 }, 10).field).toBe('geo4'); // far north, narrower cells
    expect(cellsForRadius(LONDON, 25).field).toBe('geo3');
  });
  it('covers every point within the radius', () => {
    for (const radius of [5, 10, 25]) {
      const { field, cells } = cellsForRadius(LONDON, radius);
      const precision = field === 'geo4' ? 4 : 3;
      // Walk a ring of points at the radius and check each lands in a queried cell
      for (let bearing = 0; bearing < 360; bearing += 15) {
        const rad = (bearing * Math.PI) / 180;
        const dLat = (radius / 69.0) * Math.cos(rad);
        const dLng = (radius / (69.17 * Math.cos((LONDON.lat * Math.PI) / 180))) * Math.sin(rad);
        const point = { lat: LONDON.lat + dLat, lng: LONDON.lng + dLng };
        expect(cells).toContain(encodeGeohash(point, precision));
      }
    }
  });
  it('stays within the 30-value limit of a Firestore "in" query', () => {
    expect(cellsForRadius(LONDON, 25).cells.length).toBeLessThanOrEqual(30);
  });
});

describe('isValidLatLng', () => {
  it('accepts real coordinates and rejects junk', () => {
    expect(isValidLatLng(LONDON)).toBe(true);
    expect(isValidLatLng({ lat: 91, lng: 0 })).toBe(false);
    expect(isValidLatLng({ lat: Number.NaN, lng: 0 })).toBe(false);
    expect(isValidLatLng({ lat: '51', lng: 0 })).toBe(false);
    expect(isValidLatLng(null)).toBe(false);
  });
});
