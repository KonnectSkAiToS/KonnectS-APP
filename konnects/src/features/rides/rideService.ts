/**
 * Firestore access for Rides. Every write here has a matching rule in
 * firestore.rules (match /ride_requests) and a test in tests/rules/rides.rulestest.ts.
 */
import {
  Timestamp, addDoc, collection, deleteField, doc, getDoc, limit, onSnapshot, orderBy, query,
  serverTimestamp, setDoc, updateDoc, where, type FirestoreError,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../../lib/firebase';
import { REQUEST_TTL_MS, buildFareQuote, generatePickupPin, hashPickupPin, type LatLng, type RideRequest, type RideStatus, type VehicleClass } from './model';
import type { VehicleProfile, VehicleService } from '../vehicle/model';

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
  destinationPoint: LatLng | null;
  vehicleClass: VehicleClass;
  serviceType: VehicleService;
  tripDistanceMiles: number;
  fareEstimatePence: number;
}

export async function requestRide(ride: NewRide): Promise<string> {
  const quote = buildFareQuote(ride.vehicleClass, ride.tripDistanceMiles);
  const pin = generatePickupPin();
  const pickupPinHash = await hashPickupPin(pin);
  const ref = await addDoc(rides(), {
    riderId: ride.riderId,
    riderName: ride.riderName.slice(0, 100),
    pickup: ride.pickup.slice(0, 300),
    destination: ride.destination.slice(0, 300),
    ...(ride.pickupPoint ? { pickupLat: ride.pickupPoint.lat, pickupLng: ride.pickupPoint.lng } : {}),
    ...(ride.destinationPoint ? { destinationLat: ride.destinationPoint.lat, destinationLng: ride.destinationPoint.lng } : {}),
    quoteState: quote.quoteState, quoteTariffVersion: quote.tariffVersion,
    quoteBasePence: quote.basePence, quotePerMilePence: quote.perMilePence,
    quoteDurationMinutes: quote.durationMinutes, quoteSurgeMultiplier: quote.surgeMultiplier,
    quoteTollsPence: quote.tollsPence,
    vehicleClass: ride.vehicleClass,
    serviceType: ride.serviceType,
    tripDistanceMiles: Math.round(ride.tripDistanceMiles * 10) / 10,
    fareEstimatePence: ride.fareEstimatePence,
    status: 'searching',
    createdAt: serverTimestamp(),
  });
  // PIN hash lives in a rider-only private subdoc (never on the ride doc,
  // which the driver can read — a 4-digit hash there is brute-forceable).
  await setDoc(doc(db, 'ride_requests', ref.id, 'private', 'pickup'), { pickupPinHash, pin, riderId: ride.riderId, createdAt: serverTimestamp() });
  try { localStorage.setItem(`konnects_pickup_pin_${ref.id}`, pin); } catch { /* rider can message driver */ }
  return ref.id;
}
export const storedPickupPin = (rideId: string) => { try { return localStorage.getItem(`konnects_pickup_pin_${rideId}`); } catch { return null; } };
/** Rider: the pickup PIN from this device, or from the rider-only private doc (another device). */
export async function loadPickupPin(rideId: string): Promise<string | null> {
  const local = storedPickupPin(rideId);
  if (local) return local;
  const snap = await getDoc(doc(db, 'ride_requests', rideId, 'private', 'pickup'));
  const pin = snap.exists() ? snap.data().pin : null;
  return typeof pin === 'string' ? pin : null;
}
export async function addBreadcrumb(rideId: string, driverId: string, point: LatLng & {speed?: number}) {
  await addDoc(collection(db, 'ride_requests', rideId, 'breadcrumbs'), {
    driverId, lat: point.lat, lng: point.lng, ...(point.speed ? { speed: point.speed } : {}), createdAt: serverTimestamp(),
  });
}
export async function raiseSafetyAlert(rideId: string, userId: string, point: LatLng | null) {
  await addDoc(collection(db, 'safety_alerts'), {
    rideId, userId, status: 'open', ...(point ? { lat: point.lat, lng: point.lng } : {}), createdAt: serverTimestamp(),
  });
}
const confirmCashFn = httpsCallable<{ rideId: string }, { confirmed: boolean }>(functions, 'confirmCashRidePayment');
export const confirmCashRidePayment = (rideId: string) => confirmCashFn({ rideId }).then((r) => r.data);
const verifyPinFn = httpsCallable<{ rideId: string; pin: string }, { verified: boolean; legacy?: boolean }>(functions, 'verifyPickupPin');
export const verifyPickupPinRemote = (rideId: string, pin: string) => verifyPinFn({ rideId, pin }).then((r) => r.data);

const update = (rideId: string, patch: Record<string, unknown>) =>
  updateDoc(doc(db, 'ride_requests', rideId), { ...patch, updatedAt: serverTimestamp() });

export const cancelRide = (rideId: string) => update(rideId, { status: 'cancelled' });

/** The vehicle snapshot must equal the driver's own profile vehicle (rules check). */
export const acceptRide = (rideId: string, driverId: string, driverName: string, driverVehicle: VehicleProfile) =>
  update(rideId, { driverId, driverName: driverName.slice(0, 100), driverVehicle, driverPerMilePence: driverVehicle.pricePerMilePence, status: 'accepted' });

export const advanceRide = (rideId: string, status: RideStatus) => update(rideId, { status });

/** The driver hands the ride back so another driver can take it. */
export const releaseRide = (rideId: string) =>
  update(rideId, { status: 'searching', driverId: deleteField(), driverName: deleteField(), driverVehicle: deleteField(), driverPerMilePence: deleteField() });

export type RidePaymentKind = 'base' | 'extra_full' | 'extra_half' | 'tip';

const createRideCheckoutSession = httpsCallable<
  { rideId: string; kind: RidePaymentKind; returnUrl: string }, { url: string }
>(functions, 'createRideCheckoutSession');

/**
 * Starts Stripe Checkout for the ride fare (base = minimum fare shown at
 * accept) or an approved extra. The server re-reads the ride and sets the
 * amount; the app never sends a price. Returns Stripe's page.
 */
export async function startRidePayment(rideId: string, kind: RidePaymentKind): Promise<string> {
  const { data } = await createRideCheckoutSession({
    rideId, kind, returnUrl: window.location.origin + window.location.pathname,
  });
  return data.url;
}

const settleRidePaymentFn = httpsCallable<{ rideId: string }, { settled: boolean }>(functions, 'settleRidePayment');
/** After completion, moves the held base fare into the driver's wallet (once). */
export const settleRidePayment = (rideId: string) => settleRidePaymentFn({ rideId }).then((r) => r.data);

const refundRidePaymentFn = httpsCallable<{ rideId: string }, { refunded: boolean }>(functions, 'refundRidePayment');
/** Refunds a paid ride that was cancelled before completion. */
export const refundRidePayment = (rideId: string) => refundRidePaymentFn({ rideId }).then((r) => r.data);

/** Driver, after arrival: ask for extra money for a diversion (rules cap it). */
export const requestRideExtra = (rideId: string, extraAmountPence: number, extraReason: string) =>
  update(rideId, { extraAmountPence, extraReason: extraReason.slice(0, 200), extraStatus: 'requested' });

// Rejecting an extra is not free: "Reject — pay half" starts checkout for
// half the extra (kind 'extra_half'); the driver absorbs the other half.
// Accepting pays the full extra (kind 'extra_full'). Either way the base
// minimum paid at accept stays paid and is not refunded.

export function ridePaymentError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  const msg = (err as { message?: string })?.message || '';
  if (code.endsWith('not-found') && !msg) return 'Card payments are not switched on yet. Please try again later.';
  if (code.endsWith('unavailable')) return 'Connection problem. Check your internet and try again.';
  if (!msg || msg === 'internal') return 'Something went wrong starting the payment. Please try again.';
  return msg;
}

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
