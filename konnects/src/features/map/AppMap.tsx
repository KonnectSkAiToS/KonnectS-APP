import { useEffect, useMemo } from 'react';
import L from 'leaflet';
import { MapContainer, Marker, Polyline, TileLayer, Tooltip, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { DEFAULT_CENTER, appTileSource, type TileSource } from './mapConfig';

/** What a pin stands for; each kind has its own colour and letter. */
export type PinKind = 'store' | 'dropoff' | 'seller' | 'pickup' | 'destination' | 'worker' | 'you' | 'report';

export interface MapPin {
  id: string;
  kind: PinKind;
  lat: number;
  lng: number;
  /** Shown on hover/focus and read by screen readers. */
  label: string;
}

const STYLE: Record<PinKind, { colour: string; letter: string; name: string }> = {
  store: { colour: '#059669', letter: 'S', name: 'Store' },
  dropoff: { colour: '#4f46e5', letter: 'D', name: 'Drop-off' },
  seller: { colour: '#d97706', letter: '£', name: 'Seller' },
  pickup: { colour: '#4f46e5', letter: 'P', name: 'Pickup' },
  destination: { colour: '#0f172a', letter: 'D', name: 'Destination' },
  worker: { colour: '#0284c7', letter: 'W', name: 'Worker' },
  you: { colour: '#2563eb', letter: '•', name: 'You' },
  report: { colour: '#e11d48', letter: '!', name: 'Report' },
};

export const pinKindName = (kind: PinKind) => STYLE[kind].name;
export const pinColour = (kind: PinKind) => STYLE[kind].colour;

const iconCache = new Map<string, L.DivIcon>();
function iconFor(kind: PinKind, selected: boolean): L.DivIcon {
  const key = `${kind}:${selected}`;
  let icon = iconCache.get(key);
  if (!icon) {
    const { colour, letter } = STYLE[kind];
    const size = selected ? 38 : 30;
    icon = L.divIcon({
      className: 'konnects-pin',
      html:
        `<span style="display:flex;align-items:center;justify-content:center;width:${size}px;height:${size}px;` +
        `border-radius:9999px 9999px 9999px 0;transform:rotate(-45deg);background:${colour};` +
        `border:2px solid #fff;box-shadow:0 2px 6px rgba(15,23,42,.35)">` +
        `<span style="transform:rotate(45deg);color:#fff;font:700 ${selected ? 15 : 13}px system-ui,sans-serif">${letter}</span></span>`,
      iconSize: [size, size],
      iconAnchor: [size / 2, size],
      tooltipAnchor: [0, -size],
    });
    iconCache.set(key, icon);
  }
  return icon;
}

const validPin = (p: MapPin) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;

/** Keeps every pin in view when the pins change. */
function FitToPins({ pins, maxZoom }: { pins: MapPin[]; maxZoom: number }) {
  const map = useMap();
  const key = pins.map((p) => `${p.id}:${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join('|');
  useEffect(() => {
    if (pins.length === 0) return;
    if (pins.length === 1) {
      map.setView([pins[0].lat, pins[0].lng], Math.min(15, maxZoom));
      return;
    }
    map.fitBounds(L.latLngBounds(pins.map((p) => [p.lat, p.lng] as [number, number])), { padding: [36, 36], maxZoom: Math.min(16, maxZoom) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, map, maxZoom]);
  return null;
}

/** Vector tiles from a self-hosted .pmtiles file, loaded only when configured. */
function PmtilesLayer({ source }: { source: Extract<TileSource, { kind: 'pmtiles' }> }) {
  const map = useMap();
  useEffect(() => {
    let layer: L.Layer | null = null;
    let cancelled = false;
    void import('protomaps-leaflet').then(({ leafletLayer }) => {
      if (cancelled) return;
      layer = leafletLayer({ url: source.url, flavor: 'light', lang: 'en', attribution: source.attribution }) as unknown as L.Layer;
      layer.addTo(map);
    });
    return () => {
      cancelled = true;
      if (layer) map.removeLayer(layer);
    };
  }, [map, source.url, source.attribution]);
  return null;
}

/** Leaflet re-measures when its box changes size (sheets, tabs, rotation). */
function ResizeWatcher() {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(el);
    return () => ro.disconnect();
  }, [map]);
  return null;
}

interface AppMapProps {
  pins: MapPin[];
  /** Tailwind height class for the map box. */
  className?: string;
  selectedId?: string | null;
  onPinClick?: (pin: MapPin) => void;
  /** Draw a straight line through these pins, in order (e.g. store → drop-off). */
  routeIds?: string[];
  /** Accessible name for the map region. */
  label: string;
}

/**
 * The in-app map: OpenStreetMap (or a self-hosted PMTiles file), Leaflet, no
 * Google services and no links out of KonnectS. Pins only: no tracking.
 */
export function AppMap({ pins, className = 'h-64', selectedId = null, onPinClick, routeIds, label }: AppMapProps) {
  const source = useMemo(() => appTileSource(), []);
  const shown = useMemo(() => pins.filter(validPin), [pins]);
  const route = useMemo(
    () => (routeIds ?? []).map((id) => shown.find((p) => p.id === id)).filter((p): p is MapPin => Boolean(p)).map((p) => [p.lat, p.lng] as [number, number]),
    [routeIds, shown],
  );
  const start = shown[0] ?? DEFAULT_CENTER;

  return (
    <div role="region" aria-label={label} className={`relative isolate overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 ${className}`}>
      <MapContainer
        center={[start.lat, start.lng]}
        zoom={shown.length ? 14 : 11}
        maxZoom={source.maxZoom}
        scrollWheelZoom={false}
        className="h-full w-full"
        attributionControl
      >
        {source.kind === 'raster'
          ? <TileLayer url={source.url} attribution={source.attribution} maxZoom={source.maxZoom} />
          : <PmtilesLayer source={source} />}
        {route.length > 1 && <Polyline positions={route} pathOptions={{ color: '#4f46e5', weight: 3, dashArray: '6 8', opacity: 0.8 }} />}
        {shown.map((pin) => (
          <Marker
            key={pin.id}
            position={[pin.lat, pin.lng]}
            icon={iconFor(pin.kind, pin.id === selectedId)}
            title={`${STYLE[pin.kind].name}: ${pin.label}`}
            alt={`${STYLE[pin.kind].name}: ${pin.label}`}
            keyboard
            eventHandlers={onPinClick ? { click: () => onPinClick(pin) } : undefined}
            zIndexOffset={pin.id === selectedId ? 1000 : 0}
          >
            <Tooltip>{STYLE[pin.kind].name}: {pin.label}</Tooltip>
          </Marker>
        ))}
        <FitToPins pins={shown} maxZoom={source.maxZoom} />
        <ResizeWatcher />
      </MapContainer>
    </div>
  );
}

/** A small key for the pin kinds on a map. */
export function MapLegend({ kinds }: { kinds: PinKind[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400" aria-label="Map key">
      {kinds.map((k) => (
        <li key={k} className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: STYLE[k].colour }} aria-hidden="true" />
          {STYLE[k].name}
        </li>
      ))}
    </ul>
  );
}
