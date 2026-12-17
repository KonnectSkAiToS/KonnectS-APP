import { describe, expect, it } from 'vitest';
import { buildArea } from '../showcase/location';
import {
  buildQuoteRequest, customerActions, formatMoney, isOpen, parseMoney, parseQuoteRequest, quoteState,
  timeLeftLabel, validateQuoteDraft, type QuoteDraft,
} from './model';

const AREA = buildArea('SW11', 'Wandsworth', { lat: 51.4645, lng: -0.1636 });
const draft = (over: Partial<QuoteDraft> = {}): QuoteDraft => ({
  trade: 'plumbing', message: 'Leaking kitchen tap needs fixing.', timing: 'week', budget: '', area: AREA, ...over,
});
const NOW = new Date('2026-12-16T12:00:00Z');
const HOUR = 3600_000;

describe('parseMoney', () => {
  it.each([['120', 120], ['£1,200', 1200], [' 99.50 ', 99.5], ['', null]])('%s -> %s', (input, out) => expect(parseMoney(input)).toBe(out));
  it.each(['abc', '12.345', '-5', '1e3'])('rejects %s', (input) => expect(parseMoney(input)).toBeNaN());
});

describe('validateQuoteDraft', () => {
  it('accepts a complete draft, with or without a budget', () => {
    expect(validateQuoteDraft(draft())).toEqual({});
    expect(validateQuoteDraft(draft({ budget: '£150' }))).toEqual({});
  });
  it('needs a trade, a real description, a timing and an area', () => {
    expect(Object.keys(validateQuoteDraft(draft({ trade: '', message: 'fix it', timing: '', area: null }))).sort())
      .toEqual(['area', 'message', 'timing', 'trade']);
  });
  it('rejects silly budgets and overlong messages', () => {
    expect(validateQuoteDraft(draft({ budget: 'lots' })).budget).toBeDefined();
    expect(validateQuoteDraft(draft({ budget: '0' })).budget).toBeDefined();
    expect(validateQuoteDraft(draft({ budget: '200000' })).budget).toBeDefined();
    expect(validateQuoteDraft(draft({ message: 'x'.repeat(1001) })).message).toBeDefined();
  });
});

describe('buildQuoteRequest', () => {
  const build = (over: Partial<QuoteDraft> = {}, itemId: string | null = 'p1') =>
    buildQuoteRequest({ customerId: 'cora', workerId: 'wanda', itemId, draft: { ...draft(over), trade: 'plumbing', timing: 'week', area: AREA }, now: NOW });

  it('addresses one worker, shares only the district and expires in 48 hours', () => {
    const req = build({ message: '  Leaking tap please  ', budget: '£150' });
    expect(req).toMatchObject({
      customerId: 'cora', requestedWorkerId: 'wanda', status: 'requested', origin: 'showcase',
      serviceType: 'Plumbing', trade: 'plumbing', outcode: 'SW11', timing: 'week',
      description: 'Leaking tap please', suggestedPrice: 150, sourceItemId: 'p1',
    });
    expect(req.requestExpiresAt.getTime() - NOW.getTime()).toBe(48 * HOUR);
    expect(req).not.toHaveProperty('workerId');
    expect(JSON.stringify(req)).not.toMatch(/Wandsworth/); // the display label stays out; the district is enough
  });
  it('leaves out an empty budget and a missing item', () => {
    const req = build({}, null);
    expect(req).not.toHaveProperty('suggestedPrice');
    expect(req).not.toHaveProperty('sourceItemId');
  });
  it('refuses a request to yourself', () => {
    expect(() => buildQuoteRequest({ customerId: 'w', workerId: 'w', itemId: null, draft: { ...draft(), trade: 'plumbing', timing: 'week', area: AREA }, now: NOW })).toThrow();
  });
});

describe('parseQuoteRequest', () => {
  const doc = {
    origin: 'showcase', customerId: 'cora', requestedWorkerId: 'wanda', status: 'requested', trade: 'plumbing',
    serviceType: 'Plumbing', description: 'Tap', outcode: 'SW11', timing: 'week', suggestedPrice: 150,
    requestExpiresAt: { toDate: () => new Date(NOW.getTime() + HOUR) }, createdAt: { toDate: () => NOW },
  };
  it('reads a Showcase request', () => {
    expect(parseQuoteRequest('q1', doc)).toMatchObject({ id: 'q1', requestedWorkerId: 'wanda', price: 150, timing: 'week', message: 'Tap' });
  });
  it('ignores ordinary bookings and junk', () => {
    expect(parseQuoteRequest('b1', { ...doc, origin: undefined })).toBeNull();
    expect(parseQuoteRequest('b1', { ...doc, status: 'weird' })).toBeNull();
    expect(parseQuoteRequest('b1', null)).toBeNull();
  });
  it('tolerates a reposted request without a worker or expiry', () => {
    const q = parseQuoteRequest('q1', { ...doc, status: 'pending', requestedWorkerId: undefined, requestExpiresAt: undefined });
    expect(q).toMatchObject({ requestedWorkerId: null, expiresAt: null, status: 'pending' });
  });
});

describe('quoteState and actions', () => {
  const at = (status: string, expiresInHours: number | null = 10) => quoteState({
    status: status as never, expiresAt: expiresInHours === null ? null : new Date(NOW.getTime() + expiresInHours * HOUR),
  }, NOW);

  it('derives expiry from the clock', () => {
    expect(at('requested', 10)).toBe('waiting');
    expect(at('requested', -1)).toBe('expired');
    expect(at('requested', 0)).toBe('expired');
  });
  it('maps every status', () => {
    expect(at('declined')).toBe('declined');
    expect(at('negotiating')).toBe('countered');
    expect(at('accepted')).toBe('accepted');
    expect(at('pending', null)).toBe('reposted');
    expect(at('timed_out')).toBe('expired');
    expect(at('cancelled')).toBe('cancelled');
    expect(at('work_done')).toBe('done');
    expect(at('completed')).toBe('completed');
  });
  it('asks the customer to confirm a job the worker marked done, then to review it', () => {
    expect(customerActions('done')).toEqual(['confirmDone', 'notFinished', 'message']);
    expect(customerActions('completed')).toContain('review');
    expect(isOpen('done')).toBe(true);
    expect(isOpen('completed')).toBe(false);
  });
  it('offers repost only once the worker said no or ran out of time', () => {
    expect(customerActions('waiting')).not.toContain('repost');
    expect(customerActions('declined')).toContain('repost');
    expect(customerActions('expired')).toContain('repost');
    expect(customerActions('countered')).toEqual(['acceptCounter', 'declineCounter', 'message']);
    expect(customerActions('cancelled')).toEqual([]);
  });
  it('treats finished requests as closed', () => {
    expect(isOpen('waiting')).toBe(true);
    expect(isOpen('cancelled')).toBe(false);
    expect(isOpen('reposted')).toBe(false);
  });
});

describe('labels', () => {
  it('shows time left in hours or minutes', () => {
    expect(timeLeftLabel(new Date(NOW.getTime() + 47.5 * HOUR), NOW)).toBe('47 h left');
    expect(timeLeftLabel(new Date(NOW.getTime() + 35 * 60000), NOW)).toBe('35 min left');
    expect(timeLeftLabel(new Date(NOW.getTime() - 1), NOW)).toBe('Expired');
    expect(timeLeftLabel(null, NOW)).toBe('');
  });
  it('formats money the UK way', () => {
    expect(formatMoney(1200)).toBe('£1,200');
    expect(formatMoney(99.5)).toBe('£99.50');
  });
});
