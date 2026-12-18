/**
 * Finding real shops near the customer, with OpenStreetMap's Nominatim (same
 * service and usage limits as Rides' address lookup: one search per tap, no
 * search-as-you-type). No Google services.
 */
import { toPlace } from '../rides/geocode';
import type { LatLng } from '../rides/model';
import type { ErrandPlace } from './model';

const BASE = 'https://nominatim.openstreetmap.org';

/** About 6 km each way around a point. */
export function viewbox(center: LatLng, delta = 0.06): string {
  return [center.lng - delta, center.lat + delta, center.lng + delta, center.lat - delta].map((n) => n.toFixed(5)).join(',');
}

/** Up to `max` shops matching `name` near `center`, nearest first as Nominatim ranks them. */
export async function findStores(name: string, center: LatLng, signal?: AbortSignal, max = 6): Promise<ErrandPlace[]> {
  const url = `${BASE}/search?format=jsonv2&addressdetails=1&countrycodes=gb&accept-language=en-GB&bounded=1` +
    `&limit=${max}&viewbox=${viewbox(center)}&q=${encodeURIComponent(name)}`;
  const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Store search failed (${res.status})`);
  const data: unknown = await res.json();
  if (!Array.isArray(data)) return [];
  const out: ErrandPlace[] = [];
  for (const r of data) {
    const place = toPlace(r);
    if (!place) continue;
    const label = (r as { name?: string }).name?.trim() || name;
    out.push({ name: label.slice(0, 120), address: place.label.slice(0, 300), lat: place.lat, lng: place.lng });
  }
  return out;
}
