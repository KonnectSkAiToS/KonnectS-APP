/**
 * Firestore access for Rides. Every write here has a matching rule in
 * firestore.rules (match /ride_requests) and a test in tests/rules/rides.rulestest.ts.
 */
import {
  Timestamp, addDoc, collection, deleteField, doc, limit, onSnapshot, orderBy, query,
  serverTimestamp, updateDoc, where, type FirestoreError,
} from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { REQUEST_TTL_MS, type LatLng, type RideRequest, type RideStatus, type VehicleClass } from './model';

const rides = () => collection(db, 'ride_requests');

const toRide = (id: string, data: Record<string, unknown>) => ({ id, ...data } as RideRequest);

type Listener = (rides: RideRequest[]) => void;
type ErrorListener = (err: FirestoreError) => void;

/** The rider's most recent rides, newest first. */
export function watchRiderRides(uid: string, count: number, onData: Listener, onError: ErrorListener) {
  const q = query(rides(), where('riderId', '==', uid), orderBy('createdAt', 'desc'), limit(count));
  return onSnapshot(q, (snap) => onData(snap.docs.map((d) => toRide(d.id, d.data()))), onError);
}

/** Rides this person has driven or is driving, newest first. */
export function watchDriverRides(uid: string, count: number, onData: Listener, onError: ErrorListener) {
  const q = query(rides(), where('driverId', '==', uid), orderBy('createdAt', 'desc'), limit(count));
  return onSnapshot(q, (snap) => onData(snap.docs.map((d) => toRide(d.id, d.data()))), onError);
}

/**
 * Requests still looking for a driver, oldest first. Requests older than the
 * expiry time are left out here, so old unanswered ones never crowd out new
 * ones; the view also drops requests that expire while it is open.
 */
export function watchOpenRequests(onData: Listener, onError: ErrorListener) {
  const since = Timestamp.fromMillis(Date.now() - REQUEST_TTL_MS);
  const q = query(
    rides(),
    where('status', '==', 'searching'),
    where('createdAt', '>', since),
    orderBy('createdAt', 'asc'),
    limit(30),
  );
  return onSnapshot(q, (snap) => onData(snap.docs.map((d) => toRide(d.id, d.data()))), onError);
}

export interface NewRide {
  riderId: string;
  riderName: string;
  pickup: string;
  destination: string;
  pickupPoint: LatLng | null;
  vehicleClass: VehicleClass;
  fareEstimatePence: number;
}

export async function requestRide(ride: NewRide): Promise<string> {
  const ref = await addDoc(rides(), {
    riderId: ride.riderId,
    riderName: ride.riderName.slice(0, 100),
    pickup: ride.pickup.slice(0, 300),
    destination: ride.destination.slice(0, 300),
    ...(ride.pickupPoint ? { pickupLat: ride.pickupPoint.lat, pickupLng: ride.pickupPoint.lng } : {}),
    vehicleClass: ride.vehicleClass,
    fareEstimatePence: ride.fareEstimatePence,
    status: 'searching',
    createdAt: serverTimestamp(),
  });
  return ref.id;
}

const update = (rideId: string, patch: Record<string, unknown>) =>
  updateDoc(doc(db, 'ride_requests', rideId), { ...patch, updatedAt: serverTimestamp() });

export const cancelRide = (rideId: string) => update(rideId, { status: 'cancelled' });

export const acceptRide = (rideId: string, driverId: string, driverName: string) =>
  update(rideId, { driverId, driverName: driverName.slice(0, 100), status: 'accepted' });

export const advanceRide = (rideId: string, status: RideStatus) => update(rideId, { status });

/** The driver hands the ride back so another driver can take it. */
export const releaseRide = (rideId: string) =>
  update(rideId, { status: 'searching', driverId: deleteField(), driverName: deleteField() });

/** A message a person can act on, for a failed ride write. */
export function rideWriteError(err: unknown, action: 'request' | 'accept' | 'update'): string {
  const code = (err as { code?: string })?.code;
  if (code === 'permission-denied') {
    if (action === 'accept') return 'Another driver has already accepted this ride.';
    if (action === 'request') return "We couldn't send your request. Check you're in customer mode and try again.";
    return 'This ride has changed, for example the rider cancelled it. The latest status is shown.';
  }
  if (code === 'unavailable') return "You're offline. Check your connection and try again.";
  return 'Something went wrong. Check your connection and try again.';
}
