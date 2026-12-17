/**
 * "Resume after login": when a guest taps Book / Buy / Chat and has to sign in,
 * we remember what they were trying to do and put them back there afterwards.
 *
 * Pure logic only (no React, no Firebase), so it is easy to test. The intent is
 * kept in sessionStorage so it also survives the page reload of an email-link
 * sign-in or an email-verification round trip, and it expires after 30 minutes.
 */

export const INTENT_STORAGE_KEY = 'konnects_pending_intent';
export const INTENT_TTL_MS = 30 * 60 * 1000;

export const APP_TABS = [
  'home',
  'showcase',
  'marketplace',
  'services',
  'rides',
  'profile',
  'workspace',
] as const;
export type AppTab = (typeof APP_TABS)[number];

/** What the guest was trying to do. Add a kind here, then handle it with useResumeIntent. */
export type IntentKind = 'chat' | 'book-service' | 'market-offer' | 'market-cart' | 'quote-request' | 'ride-request';

export type IntentPayload = Record<string, string | number | null>;

export interface IntentInput {
  kind: IntentKind;
  /** The tab the guest was on, so they land back there after sign-up and onboarding. */
  tab: AppTab;
  payload?: IntentPayload;
}

export interface PendingIntent extends IntentInput {
  payload: IntentPayload;
  createdAt: number;
}

type ReadableStorage = Pick<Storage, 'getItem' | 'removeItem'>;
type WritableStorage = Pick<Storage, 'setItem' | 'removeItem'>;

const KINDS: readonly IntentKind[] = ['chat', 'book-service', 'market-offer', 'market-cart', 'quote-request', 'ride-request'];

export function createIntent(input: IntentInput, now: number = Date.now()): PendingIntent {
  return { kind: input.kind, tab: input.tab, payload: input.payload ?? {}, createdAt: now };
}

export function isIntentFresh(intent: PendingIntent, now: number = Date.now()): boolean {
  const age = now - intent.createdAt;
  return age >= 0 && age <= INTENT_TTL_MS;
}

/** Parses what was stored. Anything malformed, unknown or expired becomes null. */
export function parseIntent(raw: string | null, now: number = Date.now()): PendingIntent | null {
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const { kind, tab, payload, createdAt } = data as Record<string, unknown>;
  if (typeof createdAt !== 'number') return null;
  if (typeof kind !== 'string' || !KINDS.includes(kind as IntentKind)) return null;
  if (typeof tab !== 'string' || !APP_TABS.includes(tab as AppTab)) return null;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const clean: IntentPayload = {};
  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    if (typeof value === 'string') clean[key] = value;
    else if (typeof value === 'number') clean[key] = value;
    else if (value === null) clean[key] = null;
  }
  const intent: PendingIntent = { kind: kind as IntentKind, tab: tab as AppTab, payload: clean, createdAt };
  return isIntentFresh(intent, now) ? intent : null;
}

export function loadIntent(storage: ReadableStorage, now: number = Date.now()): PendingIntent | null {
  try {
    const intent = parseIntent(storage.getItem(INTENT_STORAGE_KEY), now);
    if (!intent) storage.removeItem(INTENT_STORAGE_KEY);
    return intent;
  } catch {
    return null; // storage unavailable (private mode): resume simply does not happen
  }
}

export function saveIntent(storage: WritableStorage, intent: PendingIntent | null): void {
  try {
    if (intent) storage.setItem(INTENT_STORAGE_KEY, JSON.stringify(intent));
    else storage.removeItem(INTENT_STORAGE_KEY);
  } catch {
    /* storage unavailable: the in-memory copy still works for this session */
  }
}

/** Reads a string field from a payload, or '' when it is missing or not a string. */
export function payloadString(payload: IntentPayload, key: string): string {
  const value = payload[key];
  return typeof value === 'string' ? value : '';
}

/** Reads a number field from a payload, or 0 when it is missing or not a number. */
export function payloadNumber(payload: IntentPayload, key: string): number {
  const value = payload[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}
