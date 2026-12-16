import { useEffect, useRef } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { IntentKind, IntentPayload, isIntentFresh } from './pendingIntent';

/**
 * Picks up what a guest was doing when they were asked to sign in.
 *
 * Call it in the view that owns the action. Once the person has a real account
 * and a saved intent of this `kind` exists, `handler` runs once with its payload.
 * Return `false` from the handler when it cannot act yet (data still loading, or
 * the view is not ready): the intent is kept and the handler runs again when
 * `deps` change. Any other return value means "done" and the intent is cleared.
 */
export function useResumeIntent(
  kind: IntentKind,
  handler: (payload: IntentPayload) => boolean | void,
  deps: ReadonlyArray<unknown> = [],
): void {
  const { user, pendingIntent, clearPendingIntent } = useAuth();
  const handlerRef = useRef(handler);
  // Keep the latest handler without re-running the resume effect on every render.
  useEffect(() => {
    handlerRef.current = handler;
  });

  useEffect(() => {
    if (!user || user.isAnonymous) return;
    if (!pendingIntent || pendingIntent.kind !== kind) return;
    if (!isIntentFresh(pendingIntent)) {
      clearPendingIntent();
      return;
    }
    if (handlerRef.current(pendingIntent.payload) === false) return;
    clearPendingIntent();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, pendingIntent, kind, ...deps]);
}
