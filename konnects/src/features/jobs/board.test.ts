import { describe, expect, it } from 'vitest';
import { boardJobs, boardPrice } from './board';

describe('boardJobs', () => {
  const jobs = [
    { id: 'a', customerId: 'me' },
    { id: 'b', customerId: 'alice' },
    { id: 'c', customerId: 'bob' },
  ];

  it("leaves out the worker's own bookings and hidden jobs", () => {
    expect(boardJobs(jobs, 'me', new Set(['c'])).map((j) => j.id)).toEqual(['b']);
  });

  it('shows everything else', () => {
    expect(boardJobs(jobs, 'zoe', new Set()).map((j) => j.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('boardPrice', () => {
  it('prefers the suggested price, then the listed price', () => {
    expect(boardPrice({ suggestedPrice: 80, price: 40 })).toBe(80);
    expect(boardPrice({ price: 40 })).toBe(40);
  });

  it('is null when there is no usable price', () => {
    expect(boardPrice({})).toBeNull();
    expect(boardPrice({ price: 0 })).toBeNull();
    expect(boardPrice({ price: '40' })).toBeNull();
  });
});
