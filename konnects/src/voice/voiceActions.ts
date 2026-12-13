/**
 * Hands a voice request to the screen that can carry it out.
 *
 * The assistant switches tab first, and the target view may not be mounted
 * yet (tabs animate in). So the action is kept as "pending" for a few seconds
 * and the view takes it when it mounts, or straight away if it is already open.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';

export type VoiceAction =
  | { type: 'search'; tab: 'marketplace' | 'services'; term: string }
  | { type: 'ride'; destination: string }
  | { type: 'sell'; term: string }
  | { type: 'post' }
  | { type: 'portfolio' };

const EVENT = 'konnects:voice-action';
const MAX_AGE_MS = 8000;

let pending: { action: VoiceAction; at: number } | null = null;

export function sendVoiceAction(action: VoiceAction): void {
  pending = { action, at: Date.now() };
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EVENT, { detail: action }));
  }
}

/** For tests. */
export function clearPendingVoiceAction(): void {
  pending = null;
}

/**
 * Run `handler` for voice actions. Return true from it when the view handled
 * the action, so it is not handled again by another view or on remount.
 */
export function useVoiceAction(handler: (action: VoiceAction) => boolean): void {
  const handlerRef = useRef(handler);
  useLayoutEffect(() => {
    handlerRef.current = handler;
  });

  useEffect(() => {
    const take = (action: VoiceAction) => {
      if (!pending || pending.action !== action) return;
      if (handlerRef.current(action)) pending = null;
    };
    if (pending && Date.now() - pending.at < MAX_AGE_MS) {
      const action = pending.action;
      // After mount, so the view's own state setters are ready.
      queueMicrotask(() => take(action));
    }
    const onAction = (e: Event) => take((e as CustomEvent<VoiceAction>).detail);
    window.addEventListener(EVENT, onAction);
    return () => window.removeEventListener(EVENT, onAction);
  }, []);
}
