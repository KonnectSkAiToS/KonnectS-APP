import { useEffect, useState } from 'react';
import { subscribeMyReviewedBookingIds } from './jobService';

/** Booking IDs the signed-in customer has already reviewed, kept live. Null while loading. */
export function useMyReviewedBookings(uid: string | null): ReadonlySet<string> | null {
  const [state, setState] = useState<{ uid: string; ids: Set<string> } | null>(null);
  useEffect(() => {
    if (!uid) return;
    return subscribeMyReviewedBookingIds(
      uid,
      (ids) => setState({ uid, ids }),
      (err) => {
        console.warn('[jobs] reviewed bookings failed', err);
        // Better to offer a review that the rules then refuse than to hide every prompt.
        setState({ uid, ids: new Set() });
      },
    );
  }, [uid]);
  return state && state.uid === uid ? state.ids : null;
}
