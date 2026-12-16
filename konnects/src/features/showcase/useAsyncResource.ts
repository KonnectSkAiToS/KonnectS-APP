import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

interface State<T> {
  key: string | null;
  data?: T;
  error?: unknown;
}

/**
 * Loads data for `key` and reloads whenever the key changes. Pass null to load
 * nothing. "Loading" is derived (the stored result belongs to a different key),
 * so effects never reset state synchronously and a slow, stale response can
 * never overwrite a newer one.
 */
export function useAsyncResource<T>(key: string | null, load: () => Promise<T>) {
  const [reloads, setReloads] = useState(0);
  const requestKey = key === null ? null : `${key}#${reloads}`;
  const [state, setState] = useState<State<T>>({ key: null });
  const loadRef = useRef(load);
  useLayoutEffect(() => { loadRef.current = load; });

  useEffect(() => {
    if (requestKey === null) return;
    let cancelled = false;
    loadRef.current().then(
      (data) => { if (!cancelled) setState({ key: requestKey, data }); },
      (error: unknown) => { if (!cancelled) setState({ key: requestKey, error }); },
    );
    return () => { cancelled = true; };
  }, [requestKey]);

  const current = requestKey !== null && state.key === requestKey;
  const reload = useCallback(() => setReloads((n) => n + 1), []);
  /** Change the loaded data in place, e.g. after an optimistic update. */
  const mutate = useCallback((update: (data: T) => T) => {
    setState((s) => (s.key === requestKey && s.data !== undefined ? { ...s, data: update(s.data) } : s));
  }, [requestKey]);

  return {
    data: current ? state.data : undefined,
    error: current ? state.error : undefined,
    loading: requestKey !== null && !current,
    reload,
    mutate,
  };
}
