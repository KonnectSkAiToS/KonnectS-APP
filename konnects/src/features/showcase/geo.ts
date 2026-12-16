/**
 * Coarse location helpers for Showcase. Portfolio items store a 5-character
 * geohash (a cell of roughly 5 km by 5 km) plus its 4- and 3-character
 * prefixes. Nearby queries ask for the viewer's cell and its 8 neighbours at
 * the precision that covers the chosen radius, in a single `in` query.
 * Exact coordinates are never stored on an item.
 */

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';
export const GEOHASH_PATTERN = /^[0-9b-hjkmnp-z]+$/;

export interface LatLng {
  lat: number;
  lng: number;
}

export function isValidLatLng(p: unknown): p is LatLng {
  if (!p || typeof p !== 'object') return false;
  const { lat, lng } = p as Record<string, unknown>;
  return (
    typeof lat === 'number' && typeof lng === 'number' &&
    Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
  );
}

export function encodeGeohash({ lat, lng }: LatLng, precision: number): string {
  let latMin = -90, latMax = 90, lngMin = -180, lngMax = 180;
  let hash = '';
  let bit = 0;
  let ch = 0;
  let evenBit = true; // geohash interleaves bits, starting with longitude
  while (hash.length < precision) {
    if (evenBit) {
      const mid = (lngMin + lngMax) / 2;
      if (lng >= mid) { ch = ch * 2 + 1; lngMin = mid; } else { ch *= 2; lngMax = mid; }
    } else {
      const mid = (latMin + latMax) / 2;
      if (lat >= mid) { ch = ch * 2 + 1; latMin = mid; } else { ch *= 2; latMax = mid; }
    }
    evenBit = !evenBit;
    if (++bit === 5) {
      hash += BASE32[ch];
      bit = 0;
      ch = 0;
    }
  }
  return hash;
}

export interface GeohashCell {
  center: LatLng;
  /** Full height and width of the cell in degrees. */
  latSpan: number;
  lngSpan: number;
}

export function decodeGeohash(hash: string): GeohashCell {
  if (!hash || !GEOHASH_PATTERN.test(hash)) throw new Error(`Invalid geohash: ${hash}`);
  let latMin = -90, latMax = 90, lngMin = -180, lngMax = 180;
  let evenBit = true;
  for (const c of hash) {
    const value = BASE32.indexOf(c);
    for (let i = 4; i >= 0; i--) {
      const bitOn = (value >> i) & 1;
      if (evenBit) {
        const mid = (lngMin + lngMax) / 2;
        if (bitOn) lngMin = mid; else lngMax = mid;
      } else {
        const mid = (latMin + latMax) / 2;
        if (bitOn) latMin = mid; else latMax = mid;
      }
      evenBit = !evenBit;
    }
  }
  return {
    center: { lat: (latMin + latMax) / 2, lng: (lngMin + lngMax) / 2 },
    latSpan: latMax - latMin,
    lngSpan: lngMax - lngMin,
  };
}

const wrapLng = (lng: number) => ((((lng + 180) % 360) + 360) % 360) - 180;

/** The cell itself plus its (up to) 8 neighbours, without duplicates. */
export function cellWithNeighbours(hash: string): string[] {
  const { center, latSpan, lngSpan } = decodeGeohash(hash);
  const cells = new Set<string>();
  for (const dLat of [-1, 0, 1]) {
    for (const dLng of [-1, 0, 1]) {
      const lat = center.lat + dLat * latSpan;
      if (lat < -90 || lat > 90) continue;
      cells.add(encodeGeohash({ lat, lng: wrapLng(center.lng + dLng * lngSpan) }, hash.length));
    }
  }
  return [...cells];
}

const EARTH_RADIUS_MILES = 3958.8;
const toRad = (deg: number) => (deg * Math.PI) / 180;

export function distanceMiles(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Smallest distance from a point inside a cell to that cell's edge, in miles. */
function cellInnerRadiusMiles(cell: GeohashCell): number {
  const milesPerDegLat = 69.0;
  const milesPerDegLng = 69.17 * Math.cos(toRad(cell.center.lat));
  return Math.min(cell.latSpan * milesPerDegLat, cell.lngSpan * milesPerDegLng);
}

export type GeoField = 'geo4' | 'geo3';

/**
 * Which stored prefix to query and which cells to ask for, so that every item
 * within `radiusMiles` of `center` is returned. A 3x3 block of cells covers
 * any point within one cell-width of the centre cell, so we use the finest
 * precision whose cell is at least `radiusMiles` across.
 */
export function cellsForRadius(center: LatLng, radiusMiles: number): { field: GeoField; cells: string[] } {
  const hash4 = encodeGeohash(center, 4);
  if (cellInnerRadiusMiles(decodeGeohash(hash4)) >= radiusMiles) {
    return { field: 'geo4', cells: cellWithNeighbours(hash4) };
  }
  return { field: 'geo3', cells: cellWithNeighbours(encodeGeohash(center, 3)) };
}
