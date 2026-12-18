import { describe, expect, it } from 'vitest';
import {
  areaOf, blocksLabel, errandBreakdown, nextDriverStep, openListingsFor, outcode, parsePounds, platformFeePence,
  quoteProblem, requestProblem, statusText, type ErrandListing,
} from './model';

const q = { travelAllowancePence: 300, timeBlockPence: 600, timeBlocks: 2, driverCommissionPence: 200 };

describe('errandBreakdown', () => {
  it('adds every part and keeps 5% of the service charge', () => {
    const b = errandBreakdown(4235, q);
    expect(b).toEqual({
      itemsTotal: 4235, travelAllowance: 300, timeBlockFee: 1200, driverCommission: 200,
      platformFee: 85, totalCharge: 4235 + 1700 + 85, driverReceives: 4235 + 1700,
    });
  });

  it('a free service has no platform fee', () => {
    const b = errandBreakdown(1000, { travelAllowancePence: 0, timeBlockPence: 0, timeBlocks: 1, driverCommissionPence: 0 });
    expect(b.platformFee).toBe(0);
    expect(b.totalCharge).toBe(1000);
  });

  it('rounds the fee half up, in whole pence', () => {
    expect(platformFeePence(10)).toBe(1); // 0.5p
    expect(platformFeePence(9)).toBe(0);
    expect(platformFeePence(1700)).toBe(85);
  });
});

describe('parsePounds', () => {
  it('reads pounds and pence', () => {
    expect(parsePounds('12.5')).toBe(1250);
    expect(parsePounds('£3')).toBe(300);
    expect(parsePounds('0')).toBe(0);
    expect(parsePounds('0.10')).toBe(10);
  });
  it('rejects nonsense', () => {
    expect(parsePounds('')).toBeNull();
    expect(parsePounds('1.234')).toBeNull();
    expect(parsePounds('-2')).toBeNull();
    expect(parsePounds('abc')).toBeNull();
  });
});

describe('quoteProblem', () => {
  it('allows a £0 commission', () => {
    expect(quoteProblem({ ...q, driverCommissionPence: 0 })).toBeNull();
  });
  it('needs at least one time block, at most 8', () => {
    expect(quoteProblem({ ...q, timeBlocks: 0 })).toMatch(/1 to 8/);
    expect(quoteProblem({ ...q, timeBlocks: 9 })).toMatch(/1 to 8/);
  });
  it('caps each price', () => {
    expect(quoteProblem({ ...q, travelAllowancePence: 5001 })).toMatch(/Travel/);
    expect(quoteProblem({ ...q, driverCommissionPence: -1 })).toMatch(/commission/);
  });
});

describe('requestProblem', () => {
  const place = { name: 'Tesco', address: 'Camden, NW1 7JE', lat: 51.5, lng: -0.1 };
  const ok = { store: place, dropoff: place, items: [{ name: 'Milk', qty: 2, note: '' }], itemsEstimatePence: 500, notes: '' };
  it('passes a complete request', () => expect(requestProblem(ok)).toBeNull());
  it('asks for the store, the address and items', () => {
    expect(requestProblem({ ...ok, store: null })).toMatch(/store/);
    expect(requestProblem({ ...ok, dropoff: null })).toMatch(/drop-off/);
    expect(requestProblem({ ...ok, items: [{ name: ' ', qty: 1, note: '' }] })).toMatch(/at least one/);
  });
  it('checks quantities and the estimate', () => {
    expect(requestProblem({ ...ok, items: [{ name: 'Eggs', qty: 0, note: '' }] })).toMatch(/Eggs: Quantity/);
    expect(requestProblem({ ...ok, itemsEstimatePence: null })).toMatch(/rough total/);
    expect(requestProblem({ ...ok, itemsEstimatePence: 50001 })).toMatch(/£500/);
  });
});

describe('places', () => {
  it('finds the postcode district', () => {
    expect(outcode('12 High Street, Camden, NW1 7JE')).toBe('NW1');
    expect(outcode('Flat 2, 5 Road, SW1A 1AA')).toBe('SW1A');
    expect(areaOf('Tesco Express, Camden High Street, Camden Town')).toBe('Camden Town');
  });
});

describe('status', () => {
  it('words each side', () => {
    expect(statusText({ status: 'awaiting_payment', driverName: 'Dave', buyerName: 'Cora' }, 'buyer')).toBe('Check the receipt and pay');
    expect(statusText({ status: 'awaiting_payment', driverName: 'Dave', buyerName: 'Cora' }, 'driver')).toBe('Waiting for Cora to pay');
    expect(statusText({ status: 'cancelled', driverName: 'Dave', cancelledBy: 'driver', buyerName: 'Cora' }, 'buyer')).toMatch(/Dave cancelled/);
  });
  it('drivers never mark payment themselves', () => {
    expect(nextDriverStep('accepted')?.status).toBe('shopping');
    expect(nextDriverStep('shopping')).toBeNull();
    expect(nextDriverStep('awaiting_payment')).toBeNull();
    expect(nextDriverStep('paid')?.status).toBe('delivered');
  });
  it('time blocks read as minutes and hours', () => {
    expect(blocksLabel(1)).toBe('30 min');
    expect(blocksLabel(3)).toBe('1 h 30 min');
    expect(blocksLabel(4)).toBe('2 h');
  });
  it('drivers never see their own requests', () => {
    const l = (id: string, buyerId: string, status: 'open' | 'closed' = 'open') => ({ id, buyerId, status } as ErrandListing);
    expect(openListingsFor([l('a', 'me'), l('b', 'you'), l('c', 'you', 'closed')], 'me').map((x) => x.id)).toEqual(['b']);
  });
});

describe('restricted goods', () => {
  const place = { name: 'Tesco', address: 'Camden, NW1 7JE', lat: 51.5, lng: -0.1 };
  const ok = { store: place, dropoff: place, items: [{ name: 'Milk', qty: 1, note: '' }], itemsEstimatePence: 500, notes: '' };
  it('refuses alcohol, tobacco, knives and medicines on the list or in notes', () => {
    expect(requestProblem({ ...ok, items: [{ name: 'Vodka 70cl', qty: 1, note: '' }] })).toMatch(/Vodka 70cl: Alcohol/);
    expect(requestProblem({ ...ok, items: [{ name: 'Bread', qty: 1, note: 'and some vapes' }] })).toMatch(/Tobacco/);
    expect(requestProblem({ ...ok, notes: 'a kitchen knife too' })).toMatch(/^Notes: Weapons/);
  });
  it('lets everyday items through', () => {
    expect(requestProblem({ ...ok, items: [{ name: 'Ginger beer', qty: 2, note: 'or wine gums' }] })).toBeNull();
  });
});
