import { describe, expect, it } from 'vitest';
import {
  buildJobReview, needsReview, parseJob, parseJobReview, REVIEW_COMMENT_MAX, REVIEW_PROMPT_DAYS, reviewerFirstName, validateReview,
} from './model';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-16T12:00:00Z');

describe('parseJob', () => {
  const valid = { customerId: 'c1', workerId: 'w1', serviceType: 'Plumbing', status: 'accepted', description: 'Tap', createdAt: { toDate: () => new Date(5) } };

  it('reads a booking', () => {
    expect(parseJob('b1', valid)).toMatchObject({ id: 'b1', customerId: 'c1', workerId: 'w1', status: 'accepted', price: null });
    expect(parseJob('b1', valid)?.createdAt?.getTime()).toBe(5);
  });
  it('prefers the suggested (agreed) price and ignores nonsense prices', () => {
    expect(parseJob('b1', { ...valid, price: 80, suggestedPrice: 95 })?.price).toBe(95);
    expect(parseJob('b1', { ...valid, price: 80 })?.price).toBe(80);
    expect(parseJob('b1', { ...valid, price: -1 })?.price).toBeNull();
  });
  it('reads the finishing timestamps and the new status', () => {
    const job = parseJob('b1', { ...valid, status: 'work_done', workDoneAt: { toDate: () => new Date(7) } });
    expect(job?.status).toBe('work_done');
    expect(job?.workDoneAt?.getTime()).toBe(7);
  });
  it('skips unusable documents', () => {
    expect(parseJob('b1', { ...valid, status: 'done-ish' })).toBeNull();
    expect(parseJob('b1', { ...valid, customerId: '' })).toBeNull();
    expect(parseJob('b1', null)).toBeNull();
  });
});

describe('reviews', () => {
  it('shows only a first name', () => {
    expect(reviewerFirstName({ firstName: 'Cora', fullName: 'Cora Smith' })).toBe('Cora');
    expect(reviewerFirstName({ fullName: '  Cora   Smith ' })).toBe('Cora');
    expect(reviewerFirstName({ username: 'cora_s' })).toBe('cora_s');
    expect(reviewerFirstName(null)).toBe('');
    expect(reviewerFirstName({ firstName: 'x'.repeat(60) })).toHaveLength(40);
  });
  it('needs 1 to 5 whole stars; the comment is optional but limited', () => {
    expect(validateReview({ rating: 5, comment: '' })).toBeNull();
    expect(validateReview({ rating: 0, comment: '' })).not.toBeNull();
    expect(validateReview({ rating: 4.5, comment: '' })).not.toBeNull();
    expect(validateReview({ rating: 3, comment: 'x'.repeat(REVIEW_COMMENT_MAX + 1) })).not.toBeNull();
  });
  it('builds the document the rules accept', () => {
    expect(buildJobReview({ id: 'b1', workerId: 'w1' }, 'c1', { rating: 4, comment: '  Tidy  ' }, 'Cora')).toEqual({
      userId: 'c1', providerId: 'w1', bookingId: 'b1', rating: 4, comment: 'Tidy', reviewerName: 'Cora',
    });
    expect(buildJobReview({ id: 'b1', workerId: 'w1' }, 'c1', { rating: 4, comment: '' }, '')).not.toHaveProperty('reviewerName');
    expect(() => buildJobReview({ id: 'b1', workerId: null }, 'c1', { rating: 4, comment: '' }, 'Cora')).toThrow();
  });
  it('reads only reviews stored under their booking ID', () => {
    const data = { bookingId: 'b1', providerId: 'w1', userId: 'c1', rating: 5, comment: 'Great', reviewerName: 'Cora Smith' };
    expect(parseJobReview('b1', data)).toMatchObject({ rating: 5, reviewerName: 'Cora' });
    expect(parseJobReview('other', data)).toBeNull();
    expect(parseJobReview('b1', { ...data, rating: 9 })).toBeNull();
  });
});

describe('needsReview', () => {
  const job = { id: 'b1', status: 'completed' as const, workerId: 'w1', completedAt: new Date(NOW.getTime() - DAY) };

  it('asks after a recent confirmed job that has no review yet', () => {
    expect(needsReview(job, new Set(), NOW)).toBe(true);
    expect(needsReview(job, new Set(['b1']), NOW)).toBe(false);
  });
  it('stops asking after a while, and never for jobs finished the old way or not finished', () => {
    expect(needsReview({ ...job, completedAt: new Date(NOW.getTime() - (REVIEW_PROMPT_DAYS + 1) * DAY) }, new Set(), NOW)).toBe(false);
    expect(needsReview({ ...job, completedAt: null }, new Set(), NOW)).toBe(false);
    expect(needsReview({ ...job, status: 'work_done' }, new Set(), NOW)).toBe(false);
  });
});
