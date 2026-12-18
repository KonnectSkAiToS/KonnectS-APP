import { describe, expect, it } from 'vitest';
import {
  REQUEST_TTL_MS, directionsUrl, driverCanRelease, estimatePence, formatMiles, formatPence, haversineMiles,
  isExpired, nextDriverStep, openRequestsFor, pickupPoint, riderCanCancel, rideUpdateNotice, statusHeadline,
  extraCapPence, extraHalfPence, minimumFarePence, paymentStatusLabel, riderCanPayBase,
  timeAgo, toMillis, tripMiles, tripProblem, tripStepIndex, type RideRequest,
} from './model';

const NOW = Date.UTC(2026, 11, 17, 12, 0, 0);
const ts = (ms: number) => ({ toMillis: () => ms });

const ride = (extra: Partial<RideRequest> = {}): RideRequest => ({
  id: 'r1',
  riderId: 'cora',
  riderName: 'Cora',
  pickup: 'Camden Town',
  destination: "King's Cross",
  vehicleClass: 'standard',
  fareEstimatePence: 710,
  status: 'searching',
  createdAt: ts(NOW - 60_000),
  ...extra,
});

describe('distance and fares', () => {
  it('measures straight-line miles between two points', () => {
    // Camden Town to King's Cross is roughly 1.2 miles as the crow flies.
    const d = haversineMiles({ lat: 51.5390, lng: -0.1426 }, { lat: 51.5308, lng: -0.1238 });
    expect(d).toBeGreaterThan(0.9);
    expect(d).toBeLessThan(1.3);
    expect(haversineMiles({ lat: 51.5, lng: -0.1 }, { lat: 51.5, lng: -0.1 })).toBe(0);
  });

  it('adds the road factor to the trip distance', () => {
    const a = { lat: 51.5390, lng: -0.1426 };
    const b = { lat: 51.5308, lng: -0.1238 };
    expect(tripMiles(a, b)).toBeCloseTo(haversineMiles(a, b) * 1.3, 6);
  });

  it('prices base fare plus a per-mile rate, in whole pence', () => {
    expect(estimatePence('standard', 0)).toBe(350);
    expect(estimatePence('standard', 2)).toBe(710);
    expect(estimatePence('xl', 2)).toBe(1020);
    expect(Number.isInteger(estimatePence('standard', 1.337))).toBe(true);
    expect(estimatePence('standard', -3)).toBe(350);
  });

  it('only books local trips', () => {
    expect(tripProblem(3)).toBeNull();
    expect(tripProblem(0.05)).toMatch(/same place/);
    expect(tripProblem(240)).toMatch(/up to 100 miles/);
    expect(tripProblem(Number.NaN)).toMatch(/could not work out/);
    // The longest allowed trip still fits the rules' £1,000 cap.
    expect(estimatePence('xl', 100)).toBeLessThanOrEqual(100_000);
  });

  it('formats money and distance', () => {
    expect(formatPence(710)).toBe('£7.10');
    expect(formatPence(5)).toBe('£0.05');
    expect(formatMiles(1.26)).toBe('1.3 mi');
    expect(formatMiles(23.6)).toBe('24 mi');
  });
});

describe('time', () => {
  it('reads Firestore timestamps, dates and numbers', () => {
    expect(toMillis(ts(123))).toBe(123);
    expect(toMillis({ seconds: 2 })).toBe(2000);
    expect(toMillis(new Date(5))).toBe(5);
    expect(toMillis(7)).toBe(7);
    expect(toMillis(null)).toBeNull();
    expect(toMillis('soon')).toBeNull();
  });

  it('says how long ago something happened', () => {
    expect(timeAgo(null, NOW)).toBe('just now');
    expect(timeAgo(ts(NOW - 20_000), NOW)).toBe('just now');
    expect(timeAgo(ts(NOW - 5 * 60_000), NOW)).toBe('5 min ago');
    expect(timeAgo(ts(NOW - 3 * 3_600_000), NOW)).toBe('3 h ago');
    expect(timeAgo(ts(NOW - 24 * 3_600_000), NOW)).toBe('1 day ago');
  });

  it('expires a searching request nobody accepted in time', () => {
    expect(isExpired(ride({ createdAt: ts(NOW - REQUEST_TTL_MS - 1) }), NOW)).toBe(true);
    expect(isExpired(ride({ createdAt: ts(NOW - REQUEST_TTL_MS + 1000) }), NOW)).toBe(false);
    // Pending server time: just created.
    expect(isExpired(ride({ createdAt: null }), NOW)).toBe(false);
    // Only searching requests expire.
    expect(isExpired(ride({ status: 'accepted', createdAt: ts(0) }), NOW)).toBe(false);
  });
});

describe('who can do what (matches firestore.rules)', () => {
  it('lets the rider cancel until the trip starts', () => {
    expect(riderCanCancel('searching')).toBe(true);
    expect(riderCanCancel('accepted')).toBe(true);
    expect(riderCanCancel('driver_arriving')).toBe(true);
    expect(riderCanCancel('in_progress')).toBe(false);
    expect(riderCanCancel('completed')).toBe(false);
  });

  it('lets the driver hand a ride back until the trip starts', () => {
    expect(driverCanRelease('accepted')).toBe(true);
    expect(driverCanRelease('driver_arriving')).toBe(true);
    expect(driverCanRelease('in_progress')).toBe(false);
    expect(driverCanRelease('searching')).toBe(false);
  });

  it('moves the driver on one step at a time', () => {
    expect(nextDriverStep('accepted')?.status).toBe('driver_arriving');
    expect(nextDriverStep('driver_arriving')?.status).toBe('in_progress');
    expect(nextDriverStep('in_progress')?.status).toBe('completed');
    expect(nextDriverStep('completed')).toBeNull();
    expect(nextDriverStep('searching')).toBeNull();
  });

  it('places each status on the progress bar', () => {
    expect(tripStepIndex('searching')).toBe(0);
    expect(tripStepIndex('completed')).toBe(4);
    expect(tripStepIndex('cancelled')).toBe(-1);
  });
});

describe('open requests for a driver', () => {
  it('hides own, taken and expired requests and lists the oldest first', () => {
    const list = openRequestsFor([
      ride({ id: 'new', createdAt: ts(NOW - 60_000) }),
      ride({ id: 'old', createdAt: ts(NOW - 10 * 60_000) }),
      ride({ id: 'mine', riderId: 'dave' }),
      ride({ id: 'taken', driverId: 'will' }),
      ride({ id: 'stale', createdAt: ts(NOW - REQUEST_TTL_MS - 1) }),
      ride({ id: 'done', status: 'completed' }),
      ride({ id: 'pending', createdAt: null }),
    ], 'dave', NOW);
    expect(list.map((r) => r.id)).toEqual(['old', 'new', 'pending']);
  });
});

describe('wording', () => {
  it('describes the ride from each side', () => {
    expect(statusHeadline(ride({ status: 'accepted', driverName: 'Will' }), 'rider', NOW)).toBe('Will accepted your ride');
    expect(statusHeadline(ride({ status: 'accepted' }), 'driver', NOW)).toBe('Head to Cora');
    expect(statusHeadline(ride({ createdAt: ts(0) }), 'rider', NOW)).toBe('No driver accepted yet');
  });

  it('tells the rider about the driver, and the driver only about a cancellation', () => {
    const accepted = ride({ status: 'accepted', driverName: 'Will' });
    expect(rideUpdateNotice('rider', 'searching', accepted)?.title).toBe('Driver found');
    expect(rideUpdateNotice('rider', 'accepted', ride({ status: 'searching' }))?.title).toBe('Finding you another driver');
    expect(rideUpdateNotice('rider', 'searching', ride({ status: 'cancelled' }))).toBeNull();
    expect(rideUpdateNotice('rider', 'accepted', accepted)).toBeNull();
    expect(rideUpdateNotice('driver', 'accepted', ride({ status: 'cancelled' }))?.title).toBe('Ride cancelled');
    expect(rideUpdateNotice('driver', 'accepted', ride({ status: 'driver_arriving' }))).toBeNull();
    expect(rideUpdateNotice('rider', 'in_progress', ride({ status: 'completed' }))?.message).toMatch(/£7\.10/);
  });
});

describe('maps', () => {
  it('links directions to a point or an address', () => {
    expect(directionsUrl({ lat: 51.5, lng: -0.12 })).toBe('https://www.google.com/maps/dir/?api=1&destination=51.5%2C-0.12');
    expect(directionsUrl("King's Cross")).toBe("https://www.google.com/maps/dir/?api=1&destination=King's%20Cross");
  });

  it('only uses a pickup point when both coordinates are there', () => {
    expect(pickupPoint({ pickupLat: 51.5, pickupLng: -0.1 })).toEqual({ lat: 51.5, lng: -0.1 });
    expect(pickupPoint({ pickupLat: 51.5 })).toBeNull();
  });
});
describe('ride payment', () => {
  it('rider can pay the minimum fare from accept until after completion, never while searching/cancelled/paid', () => {
    for (const status of ['accepted', 'driver_arriving', 'in_progress', 'completed'] as const) {
      expect(riderCanPayBase(ride({ status, driverId: 'dave' }))).toBe(true);
    }
    expect(riderCanPayBase(ride({ status: 'searching' }))).toBe(false);
    expect(riderCanPayBase(ride({ status: 'cancelled', driverId: 'dave' }))).toBe(false);
    expect(riderCanPayBase(ride({ status: 'completed', driverId: 'dave', paymentStatus: 'paid' }))).toBe(false);
  });
  it('extra is capped at the fare and £50; reject pays half', () => {
    expect(extraCapPence(ride())).toBe(710);
    expect(extraCapPence(ride({ fareEstimatePence: 9000 }))).toBe(5000);
    expect(extraHalfPence(500)).toBe(250);
    expect(extraHalfPence(501)).toBe(251);
  });
  it('labels payment state for both sides', () => {
    expect(paymentStatusLabel(ride({ status: 'accepted', driverId: 'dave' }), 'rider')).toMatch(/Not paid yet — pay £7\.10/);
    expect(paymentStatusLabel(ride({ status: 'accepted', driverId: 'dave' }), 'driver')).toBe('Not paid yet');
    expect(paymentStatusLabel(ride({ status: 'completed', paymentStatus: 'paid', paidAmountPence: 710 }), 'driver')).toBe('Paid £7.10');
  });
});

describe('minimum fare seam', () => {
  it('uses driver per-mile x distance when set, else the estimate', () => {
    expect(minimumFarePence(ride())).toBe(710);
    expect(minimumFarePence(ride({ driverPerMilePence: 200, tripDistanceMiles: 4.25 }))).toBe(850);
  });
});

describe('UK flow map: fare lock, PIN, receipt', () => {
  it('locks an upfront PHV quote with no surge', async () => {
    const m = await import('./model');
    const q = m.buildFareQuote('standard', 10);
    expect(q.quoteState).toBe('locked'); expect(q.surgeMultiplier).toBe(1);
    expect(q.totalPence).toBe(350 + 1800); expect(q.durationMinutes).toBeGreaterThan(0);
  });
  it('PIN is hashed and verifies only the right PIN', async () => {
    const m = await import('./model');
    const pin = m.generatePickupPin(() => 0.1234); expect(pin).toBe('1234');
    const hash = await m.hashPickupPin(pin);
    expect(hash).toHaveLength(64); expect(await m.verifyPickupPin('1234', hash)).toBe(true);
    expect(await m.verifyPickupPin('9999', hash)).toBe(false);
  });
  it('receipt splits gross, commission, tax estimate and driver net', async () => {
    const m = await import('./model');
    const ride = { id:'abc', fareEstimatePence:1000, paidAmountPence:1000, extraPaidAmountPence:250, extraStatus:'paid_half', tipPence:100 } as never;
    const r = m.buildReceipt(ride, 0, 200);
    expect(r.grossPence).toBe(1350); expect(r.driverNetPence).toBe(1150); expect(r.adjustmentPence).toBe(350);
  });
  it('dispatch categories are UK-adapted', async () => {
    const m = await import('./model');
    expect(m.dispatchCategory('car','passenger')).toBe('car_phv');
    expect(m.dispatchCategory('motorcycle','passenger')).toBe('bike_taxi');
    expect(m.dispatchCategory('van','packers_movers')).toBe('commercial');
  });
});
