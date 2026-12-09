import { describe, it, expect, vi } from 'vitest';
import { installApiAuth } from './apiAuth';

function makeHost() {
  const fetchMock = vi.fn(async () => new Response('{}'));
  return { fetchMock, host: { fetch: fetchMock as unknown as typeof fetch, location: { origin: 'https://app.example' } } };
}
const sentHeaders = (fetchMock: ReturnType<typeof vi.fn>) => new Headers((fetchMock.mock.calls[0] as any)[1].headers);

describe('installApiAuth', () => {
  it('adds the ID token to same-origin /api/ requests', async () => {
    const { host, fetchMock } = makeHost();
    installApiAuth(async () => 'tok123', host);
    await host.fetch('/api/gemini/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
    expect(sentHeaders(fetchMock).get('Authorization')).toBe('Bearer tok123');
    expect(sentHeaders(fetchMock).get('Content-Type')).toBe('application/json');
  });

  it('leaves other requests untouched', async () => {
    const { host, fetchMock } = makeHost();
    const getToken = vi.fn(async () => 'tok123');
    installApiAuth(getToken, host);
    await host.fetch('https://fonts.googleapis.com/css2');
    await host.fetch('/assets/app.js');
    await host.fetch('https://other.example/api/x');
    expect(getToken).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect((fetchMock.mock.calls[0] as any)[1]).toBeUndefined();
  });

  it('does not override an Authorization header the caller set', async () => {
    const { host, fetchMock } = makeHost();
    installApiAuth(async () => 'tok123', host);
    await host.fetch('/api/x', { headers: { Authorization: 'Bearer mine' } });
    expect(sentHeaders(fetchMock).get('Authorization')).toBe('Bearer mine');
  });

  it('still sends the request when there is no token or the lookup fails', async () => {
    const a = makeHost();
    installApiAuth(async () => null, a.host);
    await a.host.fetch('/api/x');
    expect(sentHeaders(a.fetchMock).has('Authorization')).toBe(false);

    const b = makeHost();
    installApiAuth(async () => { throw new Error('offline'); }, b.host);
    await b.host.fetch('/api/x');
    expect(b.fetchMock).toHaveBeenCalledTimes(1);
    expect(sentHeaders(b.fetchMock).has('Authorization')).toBe(false);
  });

  it('captures each URL at call time when a URL object is reused', async () => {
    const { host, fetchMock } = makeHost();
    installApiAuth(async () => 'tok123', host);
    const u = new URL('https://app.example/api/x?id=1');
    const first = host.fetch(u);
    u.searchParams.set('id', '2');
    const second = host.fetch(u);
    await Promise.all([first, second]);
    expect((fetchMock.mock.calls[0] as any)[0]).toBe('https://app.example/api/x?id=1');
    expect((fetchMock.mock.calls[1] as any)[0]).toBe('https://app.example/api/x?id=2');
  });

  it('restores the original fetch when uninstalled', async () => {
    const { host, fetchMock } = makeHost();
    const uninstall = installApiAuth(async () => 'tok', host);
    uninstall();
    await host.fetch('/api/x');
    expect((fetchMock.mock.calls[0] as any)[1]).toBeUndefined();
  });
});
