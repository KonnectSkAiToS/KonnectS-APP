import { useEffect, useState } from 'react';
import type { FirestoreError } from 'firebase/firestore';

export interface Feed<T> {
  /** null while loading. */
  data: T | null;
  error: FirestoreError | null;
}

type Watch<T> = (onData: (d: T) => void, onError: (e: FirestoreError) => void) => () => void;

/** One live query. `key` null means "not now"; results for an older key are never shown. */
export function useFeed<T>(key: string | null, watch: Watch<T>): Feed<T> {
  const [state, setState] = useState<{ key: string | null; data: T | null; error: FirestoreError | null }>({ key: null, data: null, error: null });
  useEffect(() => {
    if (!key) return;
    return watch(
      (data) => setState({ key, data, error: null }),
      (error) => {
        console.warn('[errands] live query failed', key, error);
        setState((cur) => ({ key, data: cur.key === key ? cur.data : null, error }));
      },
    );
    // `watch` is rebuilt every render; `key` says when the query really changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state.key === key && key ? { data: state.data, error: state.error } : { data: null, error: null };
}
