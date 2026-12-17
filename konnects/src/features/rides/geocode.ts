/**
 * Address lookup for Rides, using OpenStreetMap's Nominatim service.
 *
 * Nominatim's usage policy allows light use from a browser: at most one
 * request a second and no search-as-you-type. So lookups happen only when the
 * rider asks for prices or taps "Use my location", one at a time.
 */
import type { LatLng } from './model';

const BASE = 'https://nominatim.openstreetmap.org';

export interface Place extends LatLng {
  /** A short, readable name for the place, e.g. "12 High Street, Camden, NW1 7JE". */
  label: string;
}

interface NominatimAddress {
  house_number?: string;
  road?: string;
  pedestrian?: string;
  neighbourhood?: string;
  suburb?: string;
  village?: string;
  town?: string;
  city?: string;
  postcode?: string;
}

/** The first `parts` comma-separated pieces of a long Nominatim name. */
export function shortPlaceName(displayName: string, parts = 3): string {
  return displayName.split(',').map((s) => s.trim()).filter(Boolean).slice(0, parts).join(', ');
}

/** "12 High Street, Camden, NW1 7JE" from a Nominatim address, or null if it has nothing useful. */
export function addressLabel(address: NominatimAddress | undefined): string | null {
  if (!address) return null;
  const road = address.road || address.pedestrian;
  const street = road ? [address.house_number, road].filter(Boolean).join(' ') : null;
  const area = address.suburb || address.neighbourhood || address.village || address.town || address.city;
  const label = [street, area, address.postcode].filter(Boolean).join(', ');
  return label || null;
}

/** Turns one Nominatim result into a Place, or null if it is unusable. */
export function toPlace(result: unknown): Place | null {
  if (!result || typeof result !== 'object') return null;
  const r = result as { lat?: string; lon?: string; display_name?: string; address?: NominatimAddress };
  const lat = Number(r.lat);
  const lng = Number(r.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const label = addressLabel(r.address) || (r.display_name ? shortPlaceName(r.display_name) : '');
  return { lat, lng, label: label || `${lat.toFixed(5)}, ${lng.toFixed(5)}` };
}

async function getJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Address lookup failed (${res.status})`);
  return res.json();
}

/** The best UK match for a typed address or postcode, or null when nothing matches. */
export async function findPlace(text: string, signal?: AbortSignal): Promise<Place | null> {
  const url = `${BASE}/search?format=jsonv2&limit=1&addressdetails=1&countrycodes=gb&accept-language=en-GB&q=${encodeURIComponent(text)}`;
  const data = await getJson(url, signal);
  return Array.isArray(data) ? toPlace(data[0]) : null;
}

/** A readable name for a point, e.g. the rider's current location. */
export async function describePoint(point: LatLng, signal?: AbortSignal): Promise<Place> {
  const url = `${BASE}/reverse?format=jsonv2&zoom=18&addressdetails=1&accept-language=en-GB&lat=${point.lat}&lon=${point.lng}`;
  try {
    const place = toPlace(await getJson(url, signal));
    if (place) return { ...place, lat: point.lat, lng: point.lng };
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    // Fall through: the coordinates alone still let the driver navigate.
  }
  return { ...point, label: `Pinned location (${point.lat.toFixed(5)}, ${point.lng.toFixed(5)})` };
}

/** The device's location. Errors have a short, readable message. */
export function currentPosition(): Promise<LatLng> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Location is not available on this device.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      (err) => reject(new Error(err.code === err.PERMISSION_DENIED
        ? 'Location access is off for KonnectS. You can allow it in your browser settings.'
        : 'Could not get your location.')),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  });
}
