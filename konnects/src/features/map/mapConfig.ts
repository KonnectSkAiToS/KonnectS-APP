/**
 * Where the in-app map gets its tiles. No Google Maps: the default is
 * OpenStreetMap's raster tiles, with the attribution their licence requires.
 *
 * Two optional build-time settings (Vite env):
 * - VITE_MAP_TILE_URL: a raster tile URL template ({z}/{x}/{y}), e.g. your own
 *   tile server or a paid OSM-based provider. Set VITE_MAP_TILE_ATTRIBUTION too.
 * - VITE_MAP_PMTILES_URL: a self-hosted .pmtiles file (for example a UK
 *   extract from Protomaps) served from your own bucket. When set, the map draws
 *   vector tiles from it and makes no request to tile.openstreetmap.org.
 *
 * OpenStreetMap's public tile server is fine for light use but is not meant
 * for heavy traffic (https://operations.osmfoundation.org/policies/tiles/).
 * Move to a PMTiles file or a provider before usage grows.
 */

export const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';
export const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

export type TileSource =
  | { kind: 'raster'; url: string; attribution: string; maxZoom: number }
  | { kind: 'pmtiles'; url: string; attribution: string; maxZoom: number };

type Env = Partial<Record<'VITE_MAP_TILE_URL' | 'VITE_MAP_TILE_ATTRIBUTION' | 'VITE_MAP_PMTILES_URL', string>>;

const isHttpsUrl = (value: string) => /^https:\/\/[^\s]+$/i.test(value) || /^\/[^\s]*$/.test(value);

/** The tile source for these settings. Anything unusable falls back to OpenStreetMap. */
export function tileSource(env: Env): TileSource {
  const pmtiles = env.VITE_MAP_PMTILES_URL?.trim();
  // OSM data is under the ODbL, so its attribution stays whatever the tiles' style.
  const attribution = env.VITE_MAP_TILE_ATTRIBUTION?.trim() || OSM_ATTRIBUTION;
  if (pmtiles && isHttpsUrl(pmtiles) && pmtiles.endsWith('.pmtiles')) {
    return { kind: 'pmtiles', url: pmtiles, attribution: attribution.includes('OpenStreetMap') ? attribution : `${attribution} ${OSM_ATTRIBUTION}`, maxZoom: 15 };
  }
  const url = env.VITE_MAP_TILE_URL?.trim();
  if (url && isHttpsUrl(url) && url.includes('{z}') && url.includes('{x}') && url.includes('{y}')) {
    return { kind: 'raster', url, attribution: attribution.includes('OpenStreetMap') ? attribution : `${attribution} ${OSM_ATTRIBUTION}`, maxZoom: 19 };
  }
  return { kind: 'raster', url: OSM_TILE_URL, attribution: OSM_ATTRIBUTION, maxZoom: 19 };
}

export const appTileSource = (): TileSource => tileSource(import.meta.env as Env);

/** Central London, used only when there is nothing to show yet. */
export const DEFAULT_CENTER = { lat: 51.5072, lng: -0.1276 };

/** A geo: link opens the person's own maps app on a phone, never a website. */
export function geoUri(point: { lat: number; lng: number }, label?: string): string {
  const q = `${point.lat},${point.lng}${label ? `(${encodeURIComponent(label)})` : ''}`;
  return `geo:${point.lat},${point.lng}?q=${q}`;
}
