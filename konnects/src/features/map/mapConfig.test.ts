import { describe, expect, it } from 'vitest';
import { OSM_ATTRIBUTION, OSM_TILE_URL, geoUri, tileSource } from './mapConfig';

describe('tileSource', () => {
  it('defaults to OpenStreetMap with its attribution', () => {
    expect(tileSource({})).toEqual({ kind: 'raster', url: OSM_TILE_URL, attribution: OSM_ATTRIBUTION, maxZoom: 19 });
  });

  it('uses a self-hosted PMTiles file and keeps the OSM credit', () => {
    const s = tileSource({ VITE_MAP_PMTILES_URL: 'https://cdn.konnects.uk/maps/uk.pmtiles', VITE_MAP_TILE_ATTRIBUTION: 'Protomaps' });
    expect(s.kind).toBe('pmtiles');
    expect(s.url).toBe('https://cdn.konnects.uk/maps/uk.pmtiles');
    expect(s.attribution).toContain('Protomaps');
    expect(s.attribution).toContain('OpenStreetMap');
  });

  it('accepts a same-origin PMTiles path', () => {
    expect(tileSource({ VITE_MAP_PMTILES_URL: '/maps/uk.pmtiles' }).kind).toBe('pmtiles');
  });

  it('uses a custom raster template', () => {
    const s = tileSource({ VITE_MAP_TILE_URL: 'https://tiles.example.org/{z}/{x}/{y}.png' });
    expect(s).toMatchObject({ kind: 'raster', url: 'https://tiles.example.org/{z}/{x}/{y}.png' });
    expect(s.attribution).toContain('OpenStreetMap');
  });

  it('ignores unusable settings', () => {
    expect(tileSource({ VITE_MAP_TILE_URL: 'http://insecure/{z}/{x}/{y}.png' }).url).toBe(OSM_TILE_URL);
    expect(tileSource({ VITE_MAP_TILE_URL: 'https://tiles.example.org/tile.png' }).url).toBe(OSM_TILE_URL);
    expect(tileSource({ VITE_MAP_PMTILES_URL: 'javascript:alert(1)' }).url).toBe(OSM_TILE_URL);
  });
});

describe('geoUri', () => {
  it('builds a geo: link with a label', () => {
    expect(geoUri({ lat: 51.5, lng: -0.12 }, 'Tesco Camden')).toBe('geo:51.5,-0.12?q=51.5,-0.12(Tesco%20Camden)');
  });
});
