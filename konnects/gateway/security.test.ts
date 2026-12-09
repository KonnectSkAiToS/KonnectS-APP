import { describe, it, expect } from 'vitest';
import { clientIp, tokenCacheExpiry } from './security';

const req = (headers: Record<string, string>, remoteAddress?: string) =>
  ({ headers, socket: { remoteAddress } }) as any;

const jwt = (expSeconds: number) =>
  `h.${Buffer.from(JSON.stringify({ exp: expSeconds })).toString('base64url')}.s`;

describe('clientIp', () => {
  it('uses the platform-appended last X-Forwarded-For entry, not the client-supplied first', () => {
    expect(clientIp(req({ 'x-forwarded-for': '1.2.3.4, 203.0.113.9' }))).toBe('203.0.113.9');
  });

  it('uses a single X-Forwarded-For entry as-is', () => {
    expect(clientIp(req({ 'x-forwarded-for': '203.0.113.9' }))).toBe('203.0.113.9');
  });

  it('falls back to the socket address without the header', () => {
    expect(clientIp(req({}, '10.0.0.1'))).toBe('10.0.0.1');
    expect(clientIp(req({}))).toBe('unknown');
  });
});

describe('tokenCacheExpiry', () => {
  const now = 1_700_000_000_000;

  it('bounds the cache by the token exp when it is sooner than the TTL', () => {
    expect(tokenCacheExpiry(jwt(now / 1000 + 60), now)).toBe(now + 60_000);
  });

  it('keeps the five-minute TTL when the token outlives it', () => {
    expect(tokenCacheExpiry(jwt(now / 1000 + 3600), now)).toBe(now + 5 * 60_000);
  });

  it('does not cache an expired or unparseable token', () => {
    expect(tokenCacheExpiry(jwt(now / 1000 - 10), now)).toBe(now - 10_000);
    expect(tokenCacheExpiry('not-a-jwt', now)).toBe(now);
  });
});
