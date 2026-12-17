/**
 * Postcode districts ("outcodes" such as SW11 or M1) are the only place
 * information Showcase shares. A district is shared by thousands of homes, so
 * an item never reveals a street or a full postcode. Districts are turned into
 * coordinates with postcodes.io (open UK government data). Only the district
 * is ever sent to it: never a full postcode, never device coordinates.
 */
import { encodeGeohash, isValidLatLng, type LatLng } from './geo';

/** UK outward code: 1-2 letters, a digit, then an optional letter or digit. */
export const OUTCODE_PATTERN = /^[A-Z]{1,2}[0-9][A-Z0-9]?$/;
const FULL_POSTCODE = /\b([A-Z]{1,2}[0-9][A-Z0-9]?)\s*[0-9][A-Z]{2}\b/;
const FULL_POSTCODE_COMPACT = /^([A-Z]{1,2}[0-9][A-Z0-9]?)[0-9][A-Z]{2}$/;

export const AREA_MAX = 40;

/** "sw11 " -> "SW11". Returns null when it is not a district. A full postcode is reduced to its district. */
export function normalizeOutcode(input: string): string | null {
  const compact = input.toUpperCase().replace(/\s+/g, '');
  if (OUTCODE_PATTERN.test(compact)) return compact;
  const full = compact.match(FULL_POSTCODE_COMPACT);
  return full ? full[1] : null;
}

/** Finds a full UK postcode inside a free-text address and returns only its district. */
export function outcodeFromAddress(address: string | undefined | null): string | null {
  if (!address) return null;
  const match = address.toUpperCase().match(FULL_POSTCODE);
  return match ? match[1] : null;
}

export interface ResolvedArea {
  outcode: string;
  /** Display text, e.g. "SW11, Wandsworth". */
  area: string;
  /** Centre of the district (not of anyone's home). */
  center: LatLng;
  geohash5: string;
  geo4: string;
  geo3: string;
}

export function buildArea(outcode: string, district: string | null, center: LatLng): ResolvedArea {
  const label = district ? `${outcode}, ${district}` : outcode;
  const geohash5 = encodeGeohash(center, 5);
  return {
    outcode,
    area: label.length > AREA_MAX ? label.slice(0, AREA_MAX).trimEnd() : label,
    center,
    geohash5,
    geo4: geohash5.slice(0, 4),
    geo3: geohash5.slice(0, 3),
  };
}

/** Reads a postcodes.io `/outcodes/{outcode}` response. Returns null for anything unexpected. */
export function parseOutcodeResponse(outcode: string, body: unknown): ResolvedArea | null {
  if (!body || typeof body !== 'object') return null;
  const result = (body as { result?: unknown }).result;
  if (!result || typeof result !== 'object') return null;
  const r = result as Record<string, unknown>;
  const center = { lat: r.latitude, lng: r.longitude };
  if (!isValidLatLng(center)) return null;
  const districts = Array.isArray(r.admin_district) ? r.admin_district : [];
  const district = districts.find((d): d is string => typeof d === 'string' && d.trim().length > 0) ?? null;
  return buildArea(outcode, district ? district.trim() : null, center);
}

export class AreaLookupError extends Error {
  constructor(message: string, readonly kind: 'not_found' | 'network') {
    super(message);
    this.name = 'AreaLookupError';
  }
}

const cache = new Map<string, ResolvedArea>();

/** Looks up a postcode district. Throws AreaLookupError with a message fit to show the user. */
export async function resolveOutcode(input: string, fetcher: typeof fetch = fetch): Promise<ResolvedArea> {
  const outcode = normalizeOutcode(input);
  if (!outcode) throw new AreaLookupError('Enter a UK postcode district, like SW11 or M1.', 'not_found');
  const cached = cache.get(outcode);
  if (cached) return cached;

  let response: Response;
  try {
    response = await fetcher(`https://api.postcodes.io/outcodes/${encodeURIComponent(outcode)}`, {
      headers: { Accept: 'application/json' },
    });
  } catch {
    throw new AreaLookupError('Could not check that area. Check your connection and try again.', 'network');
  }
  if (response.status === 404) throw new AreaLookupError(`We couldn't find the district ${outcode}.`, 'not_found');
  if (!response.ok) throw new AreaLookupError('Could not check that area right now. Try again in a moment.', 'network');

  const parsed = parseOutcodeResponse(outcode, await response.json().catch(() => null));
  if (!parsed) throw new AreaLookupError('Could not check that area right now. Try again in a moment.', 'network');
  cache.set(outcode, parsed);
  return parsed;
}

/** For tests. */
export function clearAreaCache() {
  cache.clear();
}
