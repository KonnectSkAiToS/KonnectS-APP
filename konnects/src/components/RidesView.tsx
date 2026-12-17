/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// Real ride dispatch: rider requests are Firestore documents in
// `ride_requests`, drivers (worker mode) accept and progress them live.
// No simulated drivers, maps or prices: the fare is a labelled estimate
// from a transparent formula, and status comes from the shared document.
import { useEffect, useMemo, useState } from 'react';
import { Car, MapPin, Navigation, X, Check, Loader2, Users, ShieldCheck, ArrowRight, Clock, AlertCircle } from 'lucide-react';
import { useNavigate } from 'react-router';
import {
  addDoc, collection, doc, limit, onSnapshot, orderBy, query,
  serverTimestamp, updateDoc, where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useVoiceAction } from '../voice/voiceActions';
import { haptics } from '../utils/haptics';
import { profilePath } from '../routes';
import {
  VERIFICATION_REQUIREMENTS, badgeFor, verificationProgress, watchVerificationDocs, type VerificationDocs,
} from '../services/verificationService';

type VehicleClass = 'standard' | 'xl';
type RideStatus = 'searching' | 'accepted' | 'driver_arriving' | 'in_progress' | 'completed' | 'cancelled';

interface RideRequest {
  id: string;
  riderId: string;
  riderName?: string;
  driverId?: string;
  driverName?: string;
  pickup: string;
  destination: string;
  pickupLat?: number;
  pickupLng?: number;
  vehicleClass: VehicleClass;
  fareEstimatePence: number;
  status: RideStatus;
}

// Transparent estimate: base fare + per-mile rate, XL costs more.
// Distance is straight-line pickup→destination × 1.3 road factor.
const FARES: Record<VehicleClass, { basePence: number; perMilePence: number; label: string; seats: string }> = {
  standard: { basePence: 350, perMilePence: 180, label: 'Standard', seats: 'Up to 4 riders' },
  xl: { basePence: 500, perMilePence: 260, label: 'XL', seats: 'Up to 6 riders' },
};

function haversineMiles(aLat: number, aLng: number, bLat: number, bLng: number) {
  const R = 3958.8;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const s = Math.sin(dLat / 2) ** 2 +
    Math.cos((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

function estimatePence(vehicleClass: VehicleClass, miles: number) {
  const f = FARES[vehicleClass];
  return Math.round(f.basePence + f.perMilePence * miles);
}

const STATUS_LABEL: Record<RideStatus, string> = {
  searching: 'Finding your driver…',
  accepted: 'Driver accepted your ride',
  driver_arriving: 'Your driver is arriving',
  in_progress: 'Trip in progress',
  completed: 'Trip completed',
  cancelled: 'Ride cancelled',
};

export function RidesView() {
  const { user, profile, requireUserMode, toggleWorkerMode } = useAuth();
  const navigate = useNavigate();
  // User mode books rides. Worker mode drives, but only once staff have approved the driver's
  // documents and right to work (users.driverVerified, which the client can't set).
  const isWorkerMode = Boolean(profile?.isWorkerMode);
  const driverVerified = profile?.driverVerified === true;
  const isDriver = isWorkerMode && driverVerified;
  const [driverDocs, setDriverDocs] = useState<VerificationDocs>({});
  useEffect(() => {
    if (!user?.uid || !isWorkerMode || driverVerified || user.isAnonymous) return;
    return watchVerificationDocs(user.uid, setDriverDocs, () => {});
  }, [user?.uid, user?.isAnonymous, isWorkerMode, driverVerified]);
  const driverProgress = verificationProgress(driverDocs);

  const [pickup, setPickup] = useState('');
  const [destination, setDestination] = useState('');
  const [vehicleClass, setVehicleClass] = useState<VehicleClass>('standard');
  const [pickupCoords, setPickupCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [destCoords, setDestCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);

  const [myRide, setMyRide] = useState<RideRequest | null>(null);
  const [incoming, setIncoming] = useState<RideRequest[]>([]);
  const [myDriverRide, setMyDriverRide] = useState<RideRequest | null>(null);

  // "KonnectS, book a ride to Camden" fills the destination.
  useVoiceAction((action) => {
    if (action.type !== 'ride') return false;
    if (action.destination) setDestination(action.destination);
    if (!action.destination) setError('Where would you like to go? Say or type a destination.');
    return true;
  });

  // Rider: watch my latest active request.
  useEffect(() => {
    if (!user?.uid) return;
    const q = query(
      collection(db, 'ride_requests'),
      where('riderId', '==', user.uid),
      orderBy('createdAt', 'desc'),
      limit(1),
    );
    return onSnapshot(q, (snap) => {
      const d = snap.docs[0];
      setMyRide(d ? ({ id: d.id, ...d.data() } as RideRequest) : null);
    }, () => setError('Could not load your ride. Check your connection.'));
  }, [user?.uid]);

  // Driver: incoming searching requests + my active accepted ride.
  useEffect(() => {
    if (!user?.uid || !isDriver) return;
    const q = query(
      collection(db, 'ride_requests'),
      where('status', '==', 'searching'),
      orderBy('createdAt', 'asc'),
      limit(20),
    );
    const unsubIncoming = onSnapshot(q, (snap) => {
      setIncoming(snap.docs
        .map((d) => ({ id: d.id, ...d.data() } as RideRequest))
        .filter((r) => r.riderId !== user.uid));
    }, () => setError('Could not load ride requests.'));
    const q2 = query(
      collection(db, 'ride_requests'),
      where('driverId', '==', user.uid),
      orderBy('createdAt', 'desc'),
      limit(1),
    );
    const unsubMine = onSnapshot(q2, (snap) => {
      const d = snap.docs[0];
      const ride = d ? ({ id: d.id, ...d.data() } as RideRequest) : null;
      setMyDriverRide(ride && !['completed', 'cancelled'].includes(ride.status) ? ride : null);
    }, () => {});
    return () => { unsubIncoming(); unsubMine(); };
  }, [user?.uid, isDriver]);

  const miles = useMemo(() => {
    if (!pickupCoords || !destCoords) return null;
    return haversineMiles(pickupCoords.lat, pickupCoords.lng, destCoords.lat, destCoords.lng) * 1.3;
  }, [pickupCoords, destCoords]);

  const farePence = miles !== null ? estimatePence(vehicleClass, miles) : null;

  const useMyLocation = () => {
    if (!navigator.geolocation) { setError('Location is not available on this device. Type your pickup.'); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPickupCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        if (!pickup) setPickup('My current location');
        setLocating(false);
        setError('');
      },
      () => { setLocating(false); setError('Could not get your location. Type your pickup instead.'); },
      { timeout: 10000 },
    );
  };

  // Geocode typed pickup/destination (OpenStreetMap) so the estimate is real.
  const geocode = async (text: string) => {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=gb&q=${encodeURIComponent(text)}`,
    );
    const data = await res.json();
    if (!data?.[0]) return null;
    return { lat: Number(data[0].lat), lng: Number(data[0].lon) };
  };

  const estimate = async () => {
    setError('');
    if (!pickup.trim() || !destination.trim()) { setError('Enter pickup and destination.'); return; }
    setBusy(true);
    try {
      const [p, d] = await Promise.all([
        pickupCoords ? Promise.resolve(pickupCoords) : geocode(pickup),
        geocode(destination),
      ]);
      if (!p) { setError('Pickup not found. Try a postcode or tap Use my location.'); return; }
      if (!d) { setError('Destination not found. Try a postcode or fuller address.'); return; }
      setPickupCoords(p);
      setDestCoords(d);
    } catch {
      setError('Could not estimate right now. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const requestRide = async () => {
    if (!requireUserMode('book')) return;
    if (!user?.uid) return;
    if (farePence === null) { await estimate(); return; }
    setBusy(true);
    setError('');
    try {
      await addDoc(collection(db, 'ride_requests'), {
        riderId: user.uid,
        riderName: (profile as any)?.fullName || (profile as any)?.username || 'Rider',
        pickup: pickup.trim(),
        destination: destination.trim(),
        ...(pickupCoords ? { pickupLat: pickupCoords.lat, pickupLng: pickupCoords.lng } : {}),
        vehicleClass,
        fareEstimatePence: farePence,
        status: 'searching',
        createdAt: serverTimestamp(),
      });
      haptics.success();
    } catch {
      setError('Could not request your ride. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const updateRide = async (ride: RideRequest, patch: Record<string, unknown>) => {
    setBusy(true);
    try {
      await updateDoc(doc(db, 'ride_requests', ride.id), { ...patch, updatedAt: serverTimestamp() });
      haptics.light();
    } catch {
      setError('Update failed. The ride may have changed — pull to refresh.');
    } finally {
      setBusy(false);
    }
  };

  const acceptRide = (ride: RideRequest) => {
    if (!user?.uid) return;
    void updateRide(ride, {
      driverId: user.uid,
      driverName: (profile as any)?.fullName || (profile as any)?.username || 'Driver',
      status: 'accepted',
    });
  };

  const activeMyRide = myRide && !['completed', 'cancelled'].includes(myRide.status) ? myRide : null;

  return (
    <div className="mx-auto w-full max-w-xl px-4 py-6 space-y-4">
      <h1 className="text-2xl font-black">Rides</h1>

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 text-red-700 px-4 py-3 text-sm">{error}</div>
      )}

      {activeMyRide ? (
        <section className="rounded-2xl border bg-white p-5 space-y-3 shadow-sm">
          <div className="flex items-center gap-2 font-bold">
            {activeMyRide.status === 'searching'
              ? <Loader2 className="animate-spin" size={20} />
              : <Car size={20} />}
            {STATUS_LABEL[activeMyRide.status]}
          </div>
          <p className="text-sm text-slate-600">
            {activeMyRide.pickup} → {activeMyRide.destination}
          </p>
          <p className="text-sm">
            {FARES[activeMyRide.vehicleClass].label} · estimate £{(activeMyRide.fareEstimatePence / 100).toFixed(2)}
          </p>
          {activeMyRide.driverName && (
            <p className="text-sm font-semibold">Driver: {activeMyRide.driverName}</p>
          )}
          {['searching', 'accepted'].includes(activeMyRide.status) && (
            <button
              onClick={() => void updateRide(activeMyRide, { status: 'cancelled' })}
              disabled={busy}
              className="w-full rounded-xl border border-red-300 text-red-600 py-3 font-bold disabled:opacity-50"
            >
              Cancel ride
            </button>
          )}
        </section>
      ) : isWorkerMode ? (
        <section className="rounded-2xl border bg-white p-4 shadow-sm flex items-center justify-between gap-3 dark:bg-slate-900 dark:border-slate-800">
          <p className="text-sm text-slate-600 dark:text-slate-300">You’re in Worker mode. To book a ride for yourself, switch to User mode.</p>
          <button onClick={() => void toggleWorkerMode()}
            className="shrink-0 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200">
            Switch to User
          </button>
        </section>
      ) : (
        <section className="rounded-2xl border bg-white p-5 space-y-4 shadow-sm">
          <label className="block">
            <span className="text-sm font-bold flex items-center gap-1"><MapPin size={16} /> Pickup</span>
            <input
              value={pickup}
              onChange={(e) => { setPickup(e.target.value); setPickupCoords(null); }}
              placeholder="Pickup address or postcode"
              className="mt-1 w-full rounded-xl border px-4 py-3"
            />
          </label>
          <button
            onClick={useMyLocation}
            disabled={locating}
            className="flex items-center gap-2 text-sm font-bold text-purple-700 disabled:opacity-50"
          >
            <Navigation size={16} /> {locating ? 'Locating…' : 'Use my location'}
          </button>
          <label className="block">
            <span className="text-sm font-bold flex items-center gap-1"><MapPin size={16} /> Destination</span>
            <input
              value={destination}
              onChange={(e) => { setDestination(e.target.value); setDestCoords(null); }}
              placeholder="Where to?"
              className="mt-1 w-full rounded-xl border px-4 py-3"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            {(Object.keys(FARES) as VehicleClass[]).map((cls) => (
              <button
                key={cls}
                onClick={() => setVehicleClass(cls)}
                className={`rounded-xl border p-4 text-left ${vehicleClass === cls ? 'border-purple-600 bg-purple-50' : 'border-slate-200'}`}
              >
                <span className="font-black flex items-center gap-1"><Car size={18} /> {FARES[cls].label}</span>
                <span className="block text-xs text-slate-500 mt-1 flex items-center gap-1">
                  <Users size={12} /> {FARES[cls].seats}
                </span>
                {miles !== null && (
                  <span className="block font-bold mt-2">£{(estimatePence(cls, miles) / 100).toFixed(2)}</span>
                )}
              </button>
            ))}
          </div>

          {farePence !== null && miles !== null ? (
            <p className="text-sm text-slate-600">
              Estimate <strong>£{(farePence / 100).toFixed(2)}</strong> for about {miles.toFixed(1)} miles
              (£{(FARES[vehicleClass].basePence / 100).toFixed(2)} base + £{(FARES[vehicleClass].perMilePence / 100).toFixed(2)}/mile).
              Final fare may vary with route and traffic.
            </p>
          ) : (
            <button
              onClick={() => void estimate()}
              disabled={busy}
              className="w-full rounded-xl border border-purple-600 text-purple-700 py-3 font-bold disabled:opacity-50"
            >
              {busy ? 'Estimating…' : 'See fare estimate'}
            </button>
          )}

          <button
            onClick={() => void requestRide()}
            disabled={busy || farePence === null}
            className="w-full rounded-xl bg-purple-700 text-white py-4 font-black disabled:opacity-50"
          >
            Request {FARES[vehicleClass].label}
            {farePence !== null ? ` · £${(farePence / 100).toFixed(2)} est.` : ''}
          </button>
          <p className="text-xs text-slate-500">
            A nearby KonnectS driver can accept your request. You pay the driver until in-app
            card payment is switched on.
          </p>
        </section>
      )}

      {myRide && ['completed', 'cancelled'].includes(myRide.status) && (
        <p className="text-sm text-slate-500 flex items-center gap-1">
          {myRide.status === 'completed' ? <Check size={16} /> : <X size={16} />}
          Last ride: {STATUS_LABEL[myRide.status]} · {myRide.pickup} → {myRide.destination}
        </p>
      )}

      {!isWorkerMode && user && !user.isAnonymous && (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Want to earn by driving? Switch to Worker mode and register as a driver with your documents and right to work.
        </p>
      )}

      {isWorkerMode && !driverVerified && (
        <section className="rounded-2xl border bg-white p-5 space-y-4 shadow-sm dark:bg-slate-900 dark:border-slate-800">
          <div className="flex items-start gap-3">
            <ShieldCheck size={22} className="mt-0.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
            <div>
              <h2 className="font-black">Register as a driver</h2>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Before you can see or accept ride requests, our team checks these {driverProgress.total} items.
              </p>
            </div>
          </div>
          <ul className="space-y-2">
            {VERIFICATION_REQUIREMENTS.map((r) => {
              const b = badgeFor(driverDocs[r.id]);
              const Icon = b.kind === 'verified' ? Check : b.kind === 'pending_review' ? Clock : b.kind === 'needs_reupload' ? AlertCircle : b.kind === 'uploaded' ? Check : X;
              const tone = b.kind === 'verified' ? 'text-emerald-600' : b.kind === 'pending_review' ? 'text-amber-600'
                : b.kind === 'needs_reupload' ? 'text-rose-600' : b.kind === 'uploaded' ? 'text-indigo-600' : 'text-slate-400';
              return (
                <li key={r.id} className="flex items-center justify-between gap-2 text-sm">
                  <span className="flex items-center gap-2"><Icon size={16} className={tone} />{r.title}</span>
                  <span className={`text-xs font-semibold ${tone}`}>{b.label}</span>
                </li>
              );
            })}
          </ul>
          {driverProgress.readyToSubmit.length === 0 && driverProgress.done === driverProgress.total ? (
            <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              Submitted. We’ll switch on ride requests as soon as everything is approved, usually within 1 to 2 working days.
            </p>
          ) : null}
          <button onClick={() => navigate(profilePath('verification'))}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-purple-700 py-3 font-bold text-white">
            {driverProgress.done === 0 ? 'Start driver registration' : 'Continue registration'} <ArrowRight size={16} />
          </button>
        </section>
      )}

      {isDriver && (
        <section className="rounded-2xl border bg-white p-5 space-y-4 shadow-sm">
          <h2 className="font-black">Driver</h2>
          {myDriverRide ? (
            <div className="space-y-3">
              <p className="font-bold">{STATUS_LABEL[myDriverRide.status]}</p>
              <p className="text-sm text-slate-600">
                {myDriverRide.riderName || 'Rider'} · {myDriverRide.pickup} → {myDriverRide.destination}
              </p>
              <p className="text-sm">Estimate £{(myDriverRide.fareEstimatePence / 100).toFixed(2)}</p>
              {myDriverRide.status === 'accepted' && (
                <button onClick={() => void updateRide(myDriverRide, { status: 'driver_arriving' })} disabled={busy}
                  className="w-full rounded-xl bg-purple-700 text-white py-3 font-bold disabled:opacity-50">
                  I'm arriving
                </button>
              )}
              {myDriverRide.status === 'driver_arriving' && (
                <button onClick={() => void updateRide(myDriverRide, { status: 'in_progress' })} disabled={busy}
                  className="w-full rounded-xl bg-purple-700 text-white py-3 font-bold disabled:opacity-50">
                  Start trip
                </button>
              )}
              {myDriverRide.status === 'in_progress' && (
                <button onClick={() => void updateRide(myDriverRide, { status: 'completed' })} disabled={busy}
                  className="w-full rounded-xl bg-green-700 text-white py-3 font-bold disabled:opacity-50">
                  Complete trip
                </button>
              )}
            </div>
          ) : incoming.length === 0 ? (
            <p className="text-sm text-slate-500">No ride requests right now. New requests appear here live.</p>
          ) : (
            incoming.map((ride) => (
              <div key={ride.id} className="rounded-xl border p-4 space-y-2">
                <p className="font-bold">{ride.pickup} → {ride.destination}</p>
                <p className="text-sm text-slate-600">
                  {ride.riderName || 'Rider'} · {FARES[ride.vehicleClass].label} ·
                  estimate £{(ride.fareEstimatePence / 100).toFixed(2)}
                </p>
                <button onClick={() => acceptRide(ride)} disabled={busy}
                  className="w-full rounded-xl bg-purple-700 text-white py-3 font-bold disabled:opacity-50">
                  Accept ride
                </button>
              </div>
            ))
          )}
        </section>
      )}
    </div>
  );
}
