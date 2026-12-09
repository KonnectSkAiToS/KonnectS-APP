/**
 * Attaches the signed-in user's Firebase ID token to same-origin /api/ requests.
 *
 * The API gateway rejects /api calls without a valid token, and the ~20 fetch('/api/...') call sites in the
 * app do not send one, so this wraps window.fetch once at start-up instead of editing every call site.
 * Requests that already carry an Authorization header, and any non-/api request, are left untouched.
 */
export type TokenGetter = () => Promise<string | null>;

interface FetchHost {
  fetch: typeof fetch;
  location?: { origin: string };
}

function isApiRequest(url: string, host: FetchHost): boolean {
  const origin = host.location?.origin ?? 'http://localhost';
  try {
    const parsed = new URL(url, origin);
    return parsed.origin === origin && parsed.pathname.startsWith('/api/');
  } catch {
    return false;
  }
}

/** Installs the wrapper and returns a function that restores the original fetch. */
export function installApiAuth(getToken: TokenGetter, host: FetchHost = globalThis as unknown as FetchHost): () => void {
  const originalFetch = host.fetch.bind(host);

  host.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!isApiRequest(url, host)) return originalFetch(input, init);

    const headers = new Headers(init?.headers ?? (typeof input === 'object' && 'headers' in input ? input.headers : undefined));
    if (!headers.has('Authorization')) {
      let token: string | null = null;
      try {
        token = await getToken();
      } catch {
        token = null; // send the request anyway; the server answers 401 and the caller's fallback runs
      }
      if (token) headers.set('Authorization', `Bearer ${token}`);
    }
    // Pass the href captured at call time for URL inputs: a caller may reuse and
    // mutate the same URL object before the token lookup resolves.
    return originalFetch(input instanceof URL ? url : input, { ...init, headers });
  };

  return () => {
    host.fetch = originalFetch;
  };
}
