import { describe, expect, it } from 'vitest';
import {
  INTENT_STORAGE_KEY,
  INTENT_TTL_MS,
  createIntent,
  isIntentFresh,
  loadIntent,
  parseIntent,
  payloadNumber,
  payloadString,
  saveIntent,
} from './pendingIntent';

function fakeStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => (k in data ? data[k] : null),
    setItem: (k: string, v: string) => { data[k] = v; },
    removeItem: (k: string) => { delete data[k]; },
  };
}

const NOW = 1_700_000_000_000;

describe('pendingIntent', () => {
  it('creates an intent with an empty payload by default', () => {
    const intent = createIntent({ kind: 'chat', tab: 'services' }, NOW);
    expect(intent).toEqual({ kind: 'chat', tab: 'services', payload: {}, createdAt: NOW });
  });

  it('is fresh for 30 minutes and not after', () => {
    const intent = createIntent({ kind: 'chat', tab: 'home' }, NOW);
    expect(isIntentFresh(intent, NOW + INTENT_TTL_MS)).toBe(true);
    expect(isIntentFresh(intent, NOW + INTENT_TTL_MS + 1)).toBe(false);
    expect(isIntentFresh(intent, NOW - 1)).toBe(false); // clock went backwards
  });

  it('round-trips through storage', () => {
    const storage = fakeStorage();
    const intent = createIntent(
      { kind: 'book-service', tab: 'services', payload: { proId: 'p1', price: 40, note: null } },
      NOW,
    );
    saveIntent(storage, intent);
    expect(loadIntent(storage, NOW + 1000)).toEqual(intent);
  });

  it('round-trips a Showcase quote request', () => {
    const storage = fakeStorage();
    const intent = createIntent({ kind: 'quote-request', tab: 'showcase', payload: { workerId: 'w1', itemId: null } }, NOW);
    saveIntent(storage, intent);
    expect(loadIntent(storage, NOW + 1000)).toEqual(intent);
  });

  it('clears storage when saving null', () => {
    const storage = fakeStorage();
    saveIntent(storage, createIntent({ kind: 'chat', tab: 'home' }, NOW));
    saveIntent(storage, null);
    expect(storage.data[INTENT_STORAGE_KEY]).toBeUndefined();
  });

  it('drops and removes an expired intent when loading', () => {
    const storage = fakeStorage();
    saveIntent(storage, createIntent({ kind: 'chat', tab: 'home' }, NOW));
    expect(loadIntent(storage, NOW + INTENT_TTL_MS + 5)).toBeNull();
    expect(storage.data[INTENT_STORAGE_KEY]).toBeUndefined();
  });

  it('rejects malformed, unknown and tampered values', () => {
    expect(parseIntent(null, NOW)).toBeNull();
    expect(parseIntent('not json', NOW)).toBeNull();
    expect(parseIntent('"text"', NOW)).toBeNull();
    const base = { kind: 'chat', tab: 'home', payload: {}, createdAt: NOW };
    expect(parseIntent(JSON.stringify({ ...base, kind: 'drop-database' }), NOW)).toBeNull();
    expect(parseIntent(JSON.stringify({ ...base, tab: 'admin' }), NOW)).toBeNull();
    expect(parseIntent(JSON.stringify({ ...base, createdAt: 'yesterday' }), NOW)).toBeNull();
    expect(parseIntent(JSON.stringify({ ...base, payload: [1, 2] }), NOW)).toBeNull();
  });

  it('keeps only string, number and null payload values', () => {
    const raw = JSON.stringify({
      kind: 'chat', tab: 'home', createdAt: NOW,
      payload: { a: 'x', b: 2, c: null, d: { nested: true }, e: [1], f: true },
    });
    expect(parseIntent(raw, NOW)?.payload).toEqual({ a: 'x', b: 2, c: null });
  });

  it('reads payload fields safely', () => {
    const payload = { id: 'abc', price: 12, bad: null };
    expect(payloadString(payload, 'id')).toBe('abc');
    expect(payloadString(payload, 'price')).toBe('');
    expect(payloadString(payload, 'missing')).toBe('');
    expect(payloadNumber(payload, 'price')).toBe(12);
    expect(payloadNumber(payload, 'id')).toBe(0);
    expect(payloadNumber(payload, 'bad')).toBe(0);
  });

  it('does not throw when storage is unavailable', () => {
    const broken = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); },
    };
    expect(loadIntent(broken, NOW)).toBeNull();
    expect(() => saveIntent(broken, createIntent({ kind: 'chat', tab: 'home' }, NOW))).not.toThrow();
  });
});
