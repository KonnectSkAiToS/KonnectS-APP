import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { ArrowLeft, ChevronRight, Crosshair, Loader2 } from 'lucide-react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import type { ServiceBooking } from '../types';
import { marketplacePath, ridesPath } from '../routes';
import { AppMap, MapLegend, pinKindName, type MapPin, type PinKind } from '../features/map/AppMap';
import { subscribeBrowse } from '../features/marketplace/listingService';
import { priceLabel, type Listing } from '../features/marketplace/model';
import { watchMyErrands } from '../features/errands/errandService';
import { isActive, type ErrandOrder } from '../features/errands/model';
import { currentPosition } from '../features/rides/geocode';

type Layer = 'sellers' | 'jobs' | 'errands';

interface Place extends MapPin {
  /** Where tapping the place in the list goes. */
  to?: string;
  sub?: string;
}

const LAYERS: { id: Layer; label: string; kinds: PinKind[] }[] = [
  { id: 'sellers', label: 'For sale', kinds: ['seller'] },
  { id: 'errands', label: 'Shop & Drop', kinds: ['store', 'dropoff'] },
  { id: 'jobs', label: 'My jobs', kinds: ['worker'] },
];

/**
 * The in-app map (Home → Open map): items for sale near you, your Shop & Drop
 * orders and your booked jobs, on OpenStreetMap. Real data only: nothing is
 * simulated, and nothing links out to Google Maps.
 */
export function MapView({ onBack }: { onBack: () => void }) {
  const { profile } = useAuth();
  const [center, setCenter] = useState({ lat: 51.5074, lng: -0.1278 }); // London
  const [activeBookings, setActiveBookings] = useState<ServiceBooking[]>([]);
  const [workerLocations, setWorkerLocations] = useState<Record<string, { lat: number; lng: number; eta: number; speed: number }>>({});
  
  // Custom Map Error & Fallback state
  const [mapLoadError, setMapLoadError] = useState(Boolean((window as any).gmapsHasFailed) || !GOOGLE_MAPS_API_KEY);
  const [zoomLevel, setZoomLevel] = useState(13); // Zoom multiplier for fallback map
  const [isDragging, setIsDragging] = useState(false);
  const dragStart = useRef({ x: 0, y: 0, lat: 51.5074, lng: -0.1278 });

  // Load real active bookings
  useEffect(() => {
    if (!profile?.uid) return;
    
    // Query active accepted bookings for customer
    const q = query(
      collection(db, 'bookings'),
      where('customerId', '==', profile.uid),
      where('status', '==', 'accepted')
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const bookings = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as ServiceBooking));
      setActiveBookings(bookings);
    }, () => {
      // Fail silently
    });

    return () => unsubscribe();
  }, [profile?.uid]);

  const bookingsToDisplay = activeBookings;
  const navigate = useNavigate();
  const { user } = useAuth();
  const uid = user && !user.isAnonymous ? user.uid : null;
  const [layers, setLayers] = useState<Record<Layer, boolean>>({ sellers: true, errands: true, jobs: true });
  const [listings, setListings] = useState<Listing[]>([]);
  const [errands, setErrands] = useState<ErrandOrder[]>([]);
  const [bookings, setBookings] = useState<ServiceBooking[]>([]);
  const [here, setHere] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [problem, setProblem] = useState('');
  const [selected, setSelected] = useState<string | null>(null);

  // Listings carry only an area and coordinates rounded to about 1 km (marketplace/model.ts coarseLocation).
  useEffect(() => subscribeBrowse(setListings, (err) => console.warn('[map] listings failed', err)), []);

  useEffect(() => {
    if (!uid) return;
    return watchMyErrands(uid, (o) => setErrands(o.filter((x) => isActive(x.status))), (err) => console.warn('[map] errands failed', err));
  }, [uid]);

  useEffect(() => {
    if (!uid) return;
    const q = query(collection(db, 'bookings'), where('customerId', '==', uid), where('status', '==', 'accepted'));
    return onSnapshot(q, (s) => setBookings(s.docs.map((d) => ({ id: d.id, ...d.data() } as ServiceBooking))), (err) => console.warn('[map] bookings failed', err));
  }, [uid]);

  const places = useMemo<Place[]>(() => {
    const out: Place[] = [];
    if (layers.sellers) {
      for (const l of listings) {
        if (!l.coords) continue;
        out.push({ id: `item-${l.id}`, kind: 'seller', lat: l.coords.lat, lng: l.coords.lng, label: l.title, sub: `${priceLabel(l)}${l.area ? ` · ${l.area}` : ''}`, to: marketplacePath({ view: 'item', itemId: l.id }) });
      }
    }
    if (layers.errands) {
      for (const o of errands) {
        const to = ridesPath({ view: 'errand', id: o.id });
        out.push({ id: `store-${o.id}`, kind: 'store', lat: o.store.lat, lng: o.store.lng, label: o.store.name, sub: 'Your Shop & Drop store', to });
        out.push({ id: `drop-${o.id}`, kind: 'dropoff', lat: o.dropoff.lat, lng: o.dropoff.lng, label: o.dropoff.address, sub: 'Your drop-off', to });
      }
    }
    if (layers.jobs) {
      for (const b of bookings) {
        const loc = b.pickupLocation ?? b.location;
        if (typeof loc?.lat !== 'number' || typeof loc?.lng !== 'number') continue;
        out.push({ id: `job-${b.id}`, kind: 'worker', lat: loc.lat, lng: loc.lng, label: b.serviceType || 'Booked job', sub: loc.address || 'Job site' });
      }
    }
    return out;
  }, [layers, listings, errands, bookings]);

  const pins = useMemo<MapPin[]>(() => (here ? [...places, { id: 'you', kind: 'you', lat: here.lat, lng: here.lng, label: 'You are here' }] : places), [places, here]);
  const chosen = places.find((p) => p.id === selected) ?? null;

  const locate = async () => {
    setLocating(true);
    setProblem('');
    try {
      setHere(await currentPosition());
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setLocating(false);
    }
  };

  const go = (to?: string) => { if (to) { onBack(); navigate(to); } };

  return (
    <div className="fixed inset-0 z-[120] flex flex-col bg-white dark:bg-slate-950" role="dialog" aria-modal="true" aria-labelledby="map-title">
      <header className="flex items-center gap-3 border-b border-slate-100 p-3 dark:border-slate-800">
        <button type="button" onClick={onBack} className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 cursor-pointer" aria-label="Close map">
          <ArrowLeft size={18} aria-hidden="true" />
        </button>
        <div className="min-w-0 flex-1">
          <h1 id="map-title" className="text-base font-semibold text-slate-900 dark:text-white">Map</h1>
          <p className="truncate text-xs text-slate-500 dark:text-slate-400">Items for sale, your Shop &amp; Drop orders and your jobs</p>
        </div>
        <button type="button" onClick={() => void locate()} disabled={locating} className="flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-sm font-medium dark:border-slate-700 cursor-pointer disabled:opacity-50">
          {locating ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Crosshair size={16} aria-hidden="true" />}
          <span className="hidden sm:inline">Near me</span>
        </button>
      </header>

      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-3 py-2 dark:border-slate-800" role="group" aria-label="Show on the map">
        {LAYERS.map((l) => (
          <button
            key={l.id}
            type="button"
            aria-pressed={layers[l.id]}
            onClick={() => setLayers((cur) => ({ ...cur, [l.id]: !cur[l.id] }))}
            className={`rounded-full border px-3 py-1.5 text-xs font-semibold cursor-pointer ${layers[l.id]
              ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300'
              : 'border-slate-200 text-slate-500 dark:border-slate-700'}`}
          >
            {l.label}
          </button>
        ))}
        <div className="ml-auto hidden sm:block"><MapLegend kinds={['seller', 'store', 'dropoff', 'worker']} /></div>
      </div>

      {/* Drawer and job tracking panel */}
      <div className="p-6 bg-white rounded-t-[40px] shadow-[0_-10px_25px_rgba(0,0,0,0.05)] -mt-10 relative z-50 max-h-[42vh] overflow-y-auto no-scrollbar">
         <div className="w-12 h-1.5 bg-slate-100 rounded-full mx-auto mb-4"></div>
         
         <div className="flex justify-between items-center mb-4">
            <h3 className="font-black text-[10px] uppercase tracking-widest text-slate-400">
              {bookingsToDisplay.length > 0 ? "Your active jobs" : "No active jobs"}
            </h3>

         </div>

         <div className="space-y-4">
            {bookingsToDisplay.length === 0 ? (
               <div className="p-5 bg-slate-50 rounded-3xl text-center">
                  <p className="text-xs text-slate-500 font-bold">No active service jobs.</p>
                  <p className="text-[10px] text-slate-400 mt-1 leading-relaxed">When you book a service, it will appear here. Live provider location is not available yet.</p>
               </div>
            ) : (
              bookingsToDisplay.map(booking => (
                  <div key={booking.id} className="p-5 bg-slate-900 text-white rounded-[32px] border border-slate-800 shadow-xl relative overflow-hidden">
                    <span className="px-2.5 py-1 bg-indigo-500 text-white rounded-lg text-[8px] font-black uppercase tracking-widest inline-block mb-2">
                      Accepted
                    </span>
                    <h4 className="font-bold text-sm capitalize">{booking.serviceType}</h4>
                    <p className="text-[10px] text-slate-400 line-clamp-1 mt-0.5">{booking.description}</p>
                    <p className="text-[10px] text-slate-400 mt-3">Live location and ETA are not available yet — message your provider in chat for updates.</p>
                  </div>
                ))
            )}

         </div>
      {problem && <p className="px-3 py-1 text-xs text-rose-600" role="alert">{problem}</p>}

      <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_360px]">
        <AppMap pins={pins} selectedId={selected} onPinClick={(p) => setSelected(p.id)} className="h-full min-h-[50vh] rounded-none border-0" label="Map" />

        <aside className="max-h-[40vh] overflow-y-auto border-t border-slate-100 lg:max-h-none lg:border-l lg:border-t-0 dark:border-slate-800" aria-label="Places on the map">
          {chosen && (
            <div className="border-b border-slate-100 bg-indigo-50/50 p-3 dark:border-slate-800 dark:bg-indigo-950/30">
              <p className="text-xs font-semibold text-indigo-700 dark:text-indigo-300">{pinKindName(chosen.kind)}</p>
              <p className="font-semibold text-slate-900 dark:text-white">{chosen.label}</p>
              {chosen.sub && <p className="text-sm text-slate-500 dark:text-slate-400">{chosen.sub}</p>}
              {chosen.to && <button type="button" onClick={() => go(chosen.to)} className="mt-1 text-sm font-semibold text-brand hover:underline cursor-pointer">Open</button>}
            </div>
          )}
          {places.length === 0 ? (
            <p className="p-4 text-sm text-slate-500 dark:text-slate-400">Nothing to show yet. Items for sale with a location, your Shop &amp; Drop orders and booked jobs appear here.</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {places.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => { setSelected(p.id); }} onDoubleClick={() => go(p.to)} className={`flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm cursor-pointer ${selected === p.id ? 'bg-slate-50 dark:bg-slate-900' : ''}`}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-slate-900 dark:text-white">{p.label}</span>
                      <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{pinKindName(p.kind)}{p.sub ? ` · ${p.sub}` : ''}</span>
                    </span>
                    {p.to && <ChevronRight size={16} className="shrink-0 text-slate-400" aria-hidden="true" />}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
