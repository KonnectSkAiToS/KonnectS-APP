import { useEffect, useState } from 'react';
import type { FirestoreError } from 'firebase/firestore';
import type { RideRequest } from './model';
import { watchDriverRides, watchOpenRequests, watchRiderRides } from './rideService';

export interface RideFeed {
  /** null while the first snapshot is loading. */
  rides: RideRequest[] | null;
  error: FirestoreError | null;
}

type Watch = (onData: (rides: RideRequest[]) => void, onError: (err: FirestoreError) => void) => () => void;

/** One live query. `key` null means "not now" (signed out, or the wrong mode). */
function useRideFeed(key: string | null, watch: Watch): RideFeed {
  const [state, setState] = useState<RideFeed & { key: string | null }>({ key: null, rides: null, error: null });

  useEffect(() => {
    if (!key) return;
    return watch(
      (rides) => setState({ key, rides, error: null }),
      (error) => {
        console.warn('[rides] live query failed', error);
        setState((cur) => ({ key, rides: cur.key === key ? cur.rides : null, error }));
      },
    );
    // `watch` is rebuilt every render; `key` says when the query really changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Results for an older key (another account, or after a mode switch) are never shown.
  return state.key === key && key ? { rides: state.rides, error: state.error } : { rides: null, error: null };
}

// `retry`: bump it to run the query again after an error.

export function useRiderRides(uid: string | null | undefined, count = 5, retry = 0): RideFeed {
  return useRideFeed(uid ? `rider:${uid}:${count}:${retry}` : null, (onData, onError) => watchRiderRides(uid!, count, onData, onError));
}

export function useDriverRides(uid: string | null | undefined, enabled: boolean, count = 5, retry = 0): RideFeed {
  return useRideFeed(uid && enabled ? `driver:${uid}:${count}:${retry}` : null, (onData, onError) => watchDriverRides(uid!, count, onData, onError));
}

export function useOpenRequests(enabled: boolean, retry = 0): RideFeed {
  return useRideFeed(enabled ? `open:${retry}` : null, watchOpenRequests);
}

/** The current time, updated every `intervalMs`, for "5 min ago" and expiry. */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
