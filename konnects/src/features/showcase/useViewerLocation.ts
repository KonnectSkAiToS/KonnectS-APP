import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { isValidLatLng, type LatLng } from './geo';
import { outcodeFromAddress, resolveOutcode } from './location';
import { DEFAULT_RADIUS, RADIUS_OPTIONS, type RadiusMiles } from './model';

/**
 * Where the viewer is browsing from. Coordinates stay on the device: device
 * location and the profile address are used locally, and only a postcode
 * district the viewer types is looked up online. What we remember between
 * visits is rounded to about 1 km.
 */
export type LocationSource = 'district' | 'device' | 'profile' | 'none';

export interface ViewerLocation {
  source: LocationSource;
  center: LatLng | null;
  label: string;
}

const STORAGE_KEY = 'konnects_showcase_location_v1';
const RADIUS_KEY = 'konnects_showcase_radius_v1';
const NONE: ViewerLocation = { source: 'none', center: null, label: 'Anywhere in the UK' };

const round = (n: number) => Math.round(n * 100) / 100;

function readStored(): ViewerLocation | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<ViewerLocation>;
    if (v.source === 'none') return NONE;
    if ((v.source === 'district' || v.source === 'device') && isValidLatLng(v.center) && typeof v.label === 'string') {
      return { source: v.source, center: v.center, label: v.label.slice(0, 40) };
    }
  } catch { /* ignore */ }
  return null;
}

function store(loc: ViewerLocation | null) {
  try {
    if (!loc || loc.source === 'profile') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(loc.center ? { ...loc, center: { lat: round(loc.center.lat), lng: round(loc.center.lng) } } : loc));
  } catch { /* storage full or blocked: not worth failing over */ }
}

function readRadius(): RadiusMiles {
  const n = Number(typeof localStorage !== 'undefined' ? localStorage.getItem(RADIUS_KEY) : NaN);
  return (RADIUS_OPTIONS as readonly number[]).includes(n) ? (n as RadiusMiles) : DEFAULT_RADIUS;
}

export function useViewerLocation() {
  const { profile } = useAuth();
  const p = profile?.location;
  const pLat = isValidLatLng(p) ? p.lat : null;
  const pLng = isValidLatLng(p) ? p.lng : null;
  const pAddress = p?.address;
  const profileLocation = useMemo<ViewerLocation | null>(
    () => (pLat !== null && pLng !== null
      ? { source: 'profile', center: { lat: pLat, lng: pLng }, label: outcodeFromAddress(pAddress) ?? 'your address' }
      : null),
    [pLat, pLng, pAddress],
  );

  const [chosen, setChosen] = useState<ViewerLocation | null>(() => readStored());
  const [radius, setRadiusState] = useState<RadiusMiles>(() => readRadius());
  const [locating, setLocating] = useState(false);

  const location = chosen ?? profileLocation ?? NONE;

  const choose = useCallback((loc: ViewerLocation | null) => {
    setChosen(loc);
    store(loc);
  }, []);

  const chooseDistrict = useCallback(async (input: string) => {
    const area = await resolveOutcode(input); // throws AreaLookupError with a user-facing message
    choose({ source: 'district', center: area.center, label: area.outcode });
  }, [choose]);

  const chooseDevice = useCallback(() => new Promise<void>((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('Location is not available on this device. Enter a postcode district instead.'));
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        choose({ source: 'device', center: { lat: pos.coords.latitude, lng: pos.coords.longitude }, label: 'your location' });
        resolve();
      },
      (err) => {
        setLocating(false);
        reject(new Error(err.code === err.PERMISSION_DENIED
          ? 'Location permission was denied. Enter a postcode district instead.'
          : "We couldn't get your location. Enter a postcode district instead."));
      },
      { enableHighAccuracy: false, maximumAge: 10 * 60 * 1000, timeout: 15000 },
    );
  }), [choose]);

  const chooseAnywhere = useCallback(() => choose(NONE), [choose]);
  /** Forget the choice and fall back to the profile address (or anywhere). */
  const reset = useCallback(() => choose(null), [choose]);

  const setRadius = useCallback((r: RadiusMiles) => {
    setRadiusState(r);
    try { localStorage.setItem(RADIUS_KEY, String(r)); } catch { /* ignore */ }
  }, []);

  // Keep tabs in step if the choice changes in another tab.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) setChosen(readStored());
      if (e.key === RADIUS_KEY) setRadiusState(readRadius());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  return { location, radius, setRadius, locating, chooseDistrict, chooseDevice, chooseAnywhere, reset, hasProfileLocation: profileLocation !== null };
}
