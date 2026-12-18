/**
 * Rides: pure logic only (no React, no Firebase), so it is easy to test.
 *
 * A ride is one document in `ride_requests`. The rider creates it as
 * "searching", a driver in worker mode claims it, and the driver moves it on
 * one step at a time. firestore.rules enforces the same steps.
 */

import type { VehicleProfile, VehicleService } from '../vehicle/model';

export type VehicleClass = 'standard' | 'xl';
export type RideStatus = 'searching' | 'accepted' | 'driver_arriving' | 'in_progress' | 'completed' | 'cancelled';
export type RideRole = 'rider' | 'driver';
/** Set only by the payment server (Stripe webhook), never by the app. Absent = unpaid (old rides). */
export type RidePaymentStatus = 'unpaid' | 'paid' | 'refunded' | 'refund_due';
export type RideExtraStatus = 'requested' | 'paid_full' | 'paid_half';

export interface LatLng { lat: number; lng: number }

export interface RideRequest {
  id: string;
  riderId: string;
  riderName?: string;
  driverId?: string;
  driverName?: string;
  /** Snapshot of the driver's vehicle at accept time; absent on legacy rides. */
  driverVehicle?: VehicleProfile;
  pickup: string;
  destination: string;
  pickupLat?: number;
  pickupLng?: number;
  destinationLat?: number;
  destinationLng?: number;
  quoteState?: 'locked' | 'expired' | 'accepted';
  quoteTariffVersion?: string;
  quoteBasePence?: number;
  quotePerMilePence?: number;
  quoteDurationMinutes?: number;
  quoteSurgeMultiplier?: number;
  quoteTollsPence?: number;
  pickupPinHash?: string;
  pickupPinVerified?: boolean;
  paymentMethod?: 'card' | 'cash';
  tipPence?: number;
  tollsPence?: number;
  vehicleClass: VehicleClass;
  /** Passenger ride, commercial, or packers & movers. Absent on legacy rides = passenger. */
  serviceType?: VehicleService;
  /** Road miles for the trip, so a driver's per-mile price can quote it. */
  tripDistanceMiles?: number;
  /** Set at accept from the driver's vehicle; #123 minimum fare = this x tripDistanceMiles. */
  driverPerMilePence?: number;
  fareEstimatePence: number;
  status: RideStatus;
  paymentStatus?: RidePaymentStatus;
  paidAmountPence?: number;
  paymentSettled?: boolean;
  driverEarningsPence?: number;
  extraAmountPence?: number;
  extraReason?: string;
  extraStatus?: RideExtraStatus;
  extraPaidAmountPence?: number;
  /** Firestore Timestamp, or null while the server time is still pending. */
  createdAt?: unknown;
  updatedAt?: unknown;
}

// Transparent estimate: base fare + per-mile rate, XL costs more.
export const FARES: Record<VehicleClass, { basePence: number; perMilePence: number; label: string; seats: string }> = {
  standard: { basePence: 350, perMilePence: 180, label: 'Standard', seats: 'Up to 4 people' },
  xl: { basePence: 500, perMilePence: 260, label: 'XL', seats: 'Up to 6 people' },
};
export const VEHICLE_CLASSES = Object.keys(FARES) as VehicleClass[];

/** Straight-line distance is multiplied by this to approximate the road distance. */
export const ROAD_FACTOR = 1.3;
/** Rides are local trips. Longer journeys would also pass the rules' £1,000 fare cap. */
export const MAX_TRIP_MILES = 100;
export const MIN_TRIP_MILES = 0.2;
/** A request nobody accepts within this time is treated as expired. */
export const REQUEST_TTL_MS = 30 * 60 * 1000;

export function haversineMiles(a: LatLng, b: LatLng): number {
  const R = 3958.8;
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Estimated road miles between two points. */
export function tripMiles(pickup: LatLng, destination: LatLng): number {
  return haversineMiles(pickup, destination) * ROAD_FACTOR;
}

/** Whole pence, as the rules require an integer. */
export function estimatePence(vehicleClass: VehicleClass, miles: number): number {
  const f = FARES[vehicleClass];
  return Math.round(f.basePence + f.perMilePence * Math.max(0, miles));
}

/** Why a trip of this length cannot be booked, or null if it can. */
export function tripProblem(miles: number): string | null {
  if (!Number.isFinite(miles)) return 'We could not work out the distance. Try a fuller address or postcode.';
  if (miles < MIN_TRIP_MILES) return 'Pickup and destination are the same place. Check the addresses.';
  if (miles > MAX_TRIP_MILES) return `Rides are for local trips up to ${MAX_TRIP_MILES} miles. This one is about ${Math.round(miles)} miles.`;
  return null;
}

export function formatPence(pence: number): string {
  return `£${(pence / 100).toFixed(2)}`;
}

export function formatMiles(miles: number): string {
  return miles < 10 ? `${miles.toFixed(1)} mi` : `${Math.round(miles)} mi`;
}

/** Milliseconds from a Firestore Timestamp, a Date or a number; null if unknown. */
export function toMillis(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime();
  const v = value as { toMillis?: () => number; seconds?: number };
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v.seconds === 'number') return v.seconds * 1000;
  return null;
}

export function isFinished(status: RideStatus): boolean {
  return status === 'completed' || status === 'cancelled';
}

/** A searching request nobody accepted in time. A pending server time counts as just created. */
export function isExpired(ride: Pick<RideRequest, 'status' | 'createdAt'>, now: number): boolean {
  if (ride.status !== 'searching') return false;
  const created = toMillis(ride.createdAt);
  return created !== null && now - created > REQUEST_TTL_MS;
}

/** Still going: not finished. An expired request stays "live" until the rider cancels it. */
export function isLive(ride: Pick<RideRequest, 'status'>): boolean {
  return !isFinished(ride.status);
}

/** Minimum fare payable at accept: driver per-mile x distance when available, else the estimate shown. */
export function minimumFarePence(ride: Pick<RideRequest, 'fareEstimatePence' | 'driverPerMilePence' | 'tripDistanceMiles'>): number {
  if (Number.isInteger(ride.driverPerMilePence) && (ride.driverPerMilePence ?? 0) > 0
    && typeof ride.tripDistanceMiles === 'number' && ride.tripDistanceMiles > 0) {
    return Math.round((ride.driverPerMilePence as number) * ride.tripDistanceMiles);
  }
  return ride.fareEstimatePence;
}

/** Driver extra (diversion) requests are capped at the fare, and at £50. */
export const EXTRA_CAP_PENCE = 5000;
export function extraCapPence(ride: Pick<RideRequest, 'fareEstimatePence'>): number {
  return Math.min(ride.fareEstimatePence, EXTRA_CAP_PENCE);
}
/** 50/50 compromise: rider pays half (rounded up), driver absorbs the rest. */
export function extraHalfPence(extraAmountPence: number): number {
  return Math.ceil(extraAmountPence / 2);
}
export function isBasePaid(ride: Pick<RideRequest, 'paymentStatus'>): boolean {
  return ride.paymentStatus === 'paid';
}
/**
 * Rider pays the minimum fare shown in the app as soon as a driver accepts,
 * so payment is linked before the trip. Still payable on the trip and after
 * it ends if unpaid — never a dead end. Not payable while searching (no
 * driver yet) or after cancellation.
 */
export function riderCanPayBase(ride: Pick<RideRequest, 'status' | 'paymentStatus' | 'driverId'>): boolean {
  return Boolean(ride.driverId) && !isBasePaid(ride)
    && ['accepted', 'driver_arriving', 'in_progress', 'completed'].includes(ride.status);
}
export function paymentStatusLabel(ride: Pick<RideRequest, 'status' | 'paymentStatus' | 'paidAmountPence' | 'fareEstimatePence'>, role: RideRole): string {
  if (ride.paymentStatus === 'paid') return `Paid ${formatPence(ride.paidAmountPence ?? ride.fareEstimatePence)}`;
  if (ride.paymentStatus === 'refunded') return 'Payment refunded';
  if (ride.paymentStatus === 'refund_due') return 'Refund on its way';
  if (ride.status === 'searching') return 'Pay when a driver accepts';
  return role === 'rider' ? `Not paid yet — pay ${formatPence(ride.fareEstimatePence)}` : 'Not paid yet';
}

/** The rules let a rider cancel until the trip starts. */
export function riderCanCancel(status: RideStatus): boolean {
  return status === 'searching' || status === 'accepted' || status === 'driver_arriving';
}

/** The rules let the assigned driver hand a ride back until the trip starts. */
export function driverCanRelease(status: RideStatus): boolean {
  return status === 'accepted' || status === 'driver_arriving';
}

/** The one step the assigned driver can take next, or null when there is none. */
export function nextDriverStep(status: RideStatus): { status: RideStatus; label: string } | null {
  switch (status) {
    case 'accepted': return { status: 'driver_arriving', label: "I'm on my way" };
    case 'driver_arriving': return { status: 'in_progress', label: 'Rider picked up: start trip' };
    case 'in_progress': return { status: 'completed', label: 'Complete trip' };
    default: return null;
  }
}

/** The progress steps shown on a live trip, in order. */
export const TRIP_STEPS: { status: RideStatus; label: string }[] = [
  { status: 'searching', label: 'Requested' },
  { status: 'accepted', label: 'Accepted' },
  { status: 'driver_arriving', label: 'On the way' },
  { status: 'in_progress', label: 'On trip' },
  { status: 'completed', label: 'Done' },
];

/** Index into TRIP_STEPS, or -1 for a cancelled ride. */
export function tripStepIndex(status: RideStatus): number {
  return TRIP_STEPS.findIndex((s) => s.status === status);
}

/** Headline for a ride, from the point of view of the person looking at it. */
export function statusHeadline(ride: Pick<RideRequest, 'status' | 'createdAt' | 'driverName' | 'riderName'>, role: RideRole, now: number): string {
  if (role === 'rider') {
    if (isExpired(ride, now)) return 'No driver accepted yet';
    switch (ride.status) {
      case 'searching': return 'Finding you a driver';
      case 'accepted': return `${ride.driverName || 'A driver'} accepted your ride`;
      case 'driver_arriving': return `${ride.driverName || 'Your driver'} is on the way`;
      case 'in_progress': return 'On your trip';
      case 'completed': return 'Trip completed';
      case 'cancelled': return 'Ride cancelled';
    }
  }
  switch (ride.status) {
    case 'searching': return 'Waiting for a driver';
    case 'accepted': return `Head to ${ride.riderName || 'the rider'}`;
    case 'driver_arriving': return `On your way to ${ride.riderName || 'the rider'}`;
    case 'in_progress': return 'Trip in progress';
    case 'completed': return 'Trip completed';
    case 'cancelled': return 'Ride cancelled';
  }
}

/** "just now", "5 min ago", "2 h ago", "3 days ago". */
export function timeAgo(value: unknown, now: number): string {
  const ms = toMillis(value);
  if (ms === null) return 'just now';
  const mins = Math.floor((now - ms) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}

/**
 * Opens the person's own maps app at a point (preferred) or an address, with a
 * geo: link. Never a Google Maps web link: KonnectS keeps people in the app.
 */
export function directionsUrl(target: LatLng | string): string {
  if (typeof target === 'string') return `geo:0,0?q=${encodeURIComponent(target)}`;
  return `geo:${target.lat},${target.lng}?q=${target.lat},${target.lng}`;
}

export function pickupPoint(ride: Pick<RideRequest, 'pickupLat' | 'pickupLng'>): LatLng | null {
  return typeof ride.pickupLat === 'number' && typeof ride.pickupLng === 'number'
    ? { lat: ride.pickupLat, lng: ride.pickupLng }
    : null;
}

/** Open requests a driver can take: searching, not their own, not expired. Oldest first. */
export function openRequestsFor(rides: RideRequest[], driverId: string, now: number): RideRequest[] {
  return rides
    .filter((r) => r.status === 'searching' && !r.driverId && r.riderId !== driverId && !isExpired(r, now))
    .sort((a, b) => (toMillis(a.createdAt) ?? now) - (toMillis(b.createdAt) ?? now));
}

/**
 * The notification for a status change on a ride the person is part of, or
 * null when it is not worth telling them (their own action, or no change).
 */
export function rideUpdateNotice(
  role: RideRole,
  previous: RideStatus,
  ride: Pick<RideRequest, 'status' | 'destination' | 'driverName' | 'riderName' | 'fareEstimatePence'>,
): { title: string; message: string } | null {
  if (previous === ride.status) return null;
  const to = ride.destination;
  if (role === 'rider') {
    switch (ride.status) {
      case 'accepted':
        return { title: 'Driver found', message: `${ride.driverName || 'A driver'} accepted your ride to ${to}.` };
      case 'driver_arriving':
        return { title: 'Your driver is on the way', message: `${ride.driverName || 'Your driver'} is heading to your pickup.` };
      case 'in_progress':
        return { title: 'Trip started', message: `You're on your way to ${to}.` };
      case 'completed':
        return { title: 'Trip completed', message: `You've arrived at ${to}. Fare ${formatPence(ride.fareEstimatePence)}: pay in the app if you haven't already.` };
      case 'searching':
        // Only reached when a driver hands the ride back.
        return { title: 'Finding you another driver', message: `Your driver couldn't make it. Your ride to ${to} is open to other drivers again.` };
      default:
        return null; // cancelled: the rider did that themselves
    }
  }
  if (ride.status === 'cancelled') {
    return { title: 'Ride cancelled', message: `${ride.riderName || 'The rider'} cancelled the ride to ${to}.` };
  }
  return null; // every other change is the driver's own action
}

/** UK PHV: pre-booked fare quoted upfront (not a taximeter). Traditional taxis are metered externally. */
export const TARIFF_VERSION = 'uk-phv-2026-12-v1';
export interface FareQuote { quoteState:'locked'; tariffVersion:string; basePence:number; perMilePence:number; miles:number; durationMinutes:number; surgeMultiplier:number; tollsPence:number; totalPence:number; }
export function buildFareQuote(vehicleClass: VehicleClass, miles: number, tollsPence = 0): FareQuote {
  const f = FARES[vehicleClass];
  const durationMinutes = Math.max(1, Math.round(miles / 18 * 60)); // urban estimate, labelled estimate in UI
  const totalPence = Math.round(f.basePence + f.perMilePence * Math.max(0, miles)) + Math.max(0, Math.round(tollsPence));
  return { quoteState:'locked', tariffVersion:TARIFF_VERSION, basePence:f.basePence, perMilePence:f.perMilePence, miles:Math.round(miles*10)/10, durationMinutes, surgeMultiplier:1, tollsPence:Math.max(0,Math.round(tollsPence)), totalPence };
}
export type DispatchCategory = 'car_phv'|'bike_taxi'|'traditional_cab'|'commercial';
export function dispatchCategory(vehicleType?: string, serviceType?: string): DispatchCategory {
  if (serviceType && serviceType !== 'passenger') return 'commercial';
  if (vehicleType === 'motorcycle') return 'bike_taxi';
  if (vehicleType === 'other') return 'traditional_cab';
  return 'car_phv';
}
export function etaMinutes(from: LatLng, to: LatLng): number { return Math.max(1, Math.round(tripMiles(from,to)/18*60)); }
export function sortByProximity<T extends {pickupLat?:number;pickupLng?:number}>(rides:T[], driver:LatLng|null): T[] {
  if (!driver) return [...rides];
  const d=(r:T)=> typeof r.pickupLat==='number'&&typeof r.pickupLng==='number'?haversineMiles(driver,{lat:r.pickupLat,lng:r.pickupLng}):9999;
  return [...rides].sort((a,b)=>d(a)-d(b));
}
export const ACCEPTANCE_TIMER_SECONDS = 30;
export function acceptanceSecondsLeft(createdAt: unknown, now: number): number {
  const c=toMillis(createdAt); if(c===null) return ACCEPTANCE_TIMER_SECONDS;
  return Math.max(0, ACCEPTANCE_TIMER_SECONDS - Math.floor((now-c)/1000));
}
export function generatePickupPin(random = Math.random): string { return String(Math.floor(random()*10000)).padStart(4,'0'); }
export async function hashPickupPin(pin: string): Promise<string> {
  const data=new TextEncoder().encode(`konnects-pickup:${pin}`);
  const digest=await crypto.subtle.digest('SHA-256',data);
  return [...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');
}
export async function verifyPickupPin(pin: string, hash?: string): Promise<boolean> {
  return Boolean(hash) && /^[0-9]{4}$/.test(pin) && (await hashPickupPin(pin))===hash;
}
export interface ReceiptLine { label:string; pence:number; }
export function buildReceipt(ride: RideRequest, commissionPence = 0, taxReservePence = 0) {
  const quoted = ride.fareEstimatePence;
  const base = ride.paidAmountPence ?? minimumFarePence(ride);
  const extra = ride.extraPaidAmountPence ?? 0;
  const tip = ride.tipPence ?? 0;
  const tolls = ride.tollsPence ?? ride.quoteTollsPence ?? 0;
  const gross = base + extra + tip + tolls;
  const lines: ReceiptLine[] = [
    {label:'Quoted fare (locked)',pence:quoted},{label:'Minimum fare paid at accept',pence:base},
    ...(extra?[{label:ride.extraStatus==='paid_half'?'Diversion extra (50/50 share)':'Diversion extra',pence:extra}]:[]),
    ...(tip?[{label:'Driver tip',pence:tip}]:[]),...(tolls?[{label:'Tolls / charges',pence:tolls}]:[]),
    {label:'Platform commission',pence:-commissionPence},
    {label:'Estimated HMRC tax reserve (estimate only)',pence:-taxReservePence},
  ];
  return { quoteId: ride.id, quotedPence:quoted, actualPence:gross, adjustmentPence:gross-quoted, grossPence:gross, commissionPence, taxReservePence, driverNetPence:gross-commissionPence-taxReservePence, lines };
}
export function detourMiles(actualMiles:number, quotedMiles:number): number { return Math.max(0, Math.round((actualMiles-quotedMiles)*10)/10); }
