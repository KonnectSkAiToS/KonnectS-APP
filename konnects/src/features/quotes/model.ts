/**
 * Direct quote requests (docs/SHOWCASE_SPEC.md, phase 2). A request is a
 * `bookings` document with status 'requested', addressed to one worker
 * (`requestedWorkerId`) and expiring after 48 hours. Pure functions only;
 * the rules in firestore.rules (bookings) enforce the same limits.
 */
import { OUTCODE_PATTERN, type ResolvedArea } from '../showcase/location';
import { isTrade, TRADE_LABELS, type Trade } from '../showcase/trades';

export const QUOTE_TTL_HOURS = 48;
export const MESSAGE_MIN = 10;
export const MESSAGE_MAX = 1000;
export const DECLINE_REASON_MAX = 300;
export const BUDGET_MAX = 100_000;
export const COUNTER_TIME_MAX = 60;

export const TIMINGS = ['asap', 'week', 'month', 'flexible'] as const;
export type Timing = (typeof TIMINGS)[number];
export const TIMING_LABELS: Record<Timing, string> = {
  asap: 'As soon as possible',
  week: 'Within a week',
  month: 'Within a month',
  flexible: "I'm flexible",
};
const isTiming = (v: unknown): v is Timing => typeof v === 'string' && (TIMINGS as readonly string[]).includes(v);

/** "£120", "120.50", "1,200" -> number; '' -> null (no budget); anything else -> NaN. */
export function parseMoney(input: string): number | null {
  const cleaned = input.replace(/[£,\s]/g, '');
  if (!cleaned) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return Number.NaN;
  return Number(cleaned);
}

export interface QuoteDraft {
  trade: Trade | '';
  message: string;
  timing: Timing | '';
  budget: string;
  area: ResolvedArea | null;
}

export type QuoteErrors = Partial<Record<'trade' | 'message' | 'timing' | 'budget' | 'area', string>>;

export function validateQuoteDraft(d: QuoteDraft): QuoteErrors {
  const errors: QuoteErrors = {};
  if (!d.trade) errors.trade = 'Choose the kind of job.';
  const message = d.message.trim();
  if (message.length < MESSAGE_MIN) errors.message = 'Describe the job in a sentence or two, so the worker can quote.';
  else if (message.length > MESSAGE_MAX) errors.message = `Keep this under ${MESSAGE_MAX} characters.`;
  if (!d.timing) errors.timing = 'Choose when you need it done.';
  const budget = parseMoney(d.budget);
  if (budget !== null && (Number.isNaN(budget) || budget <= 0 || budget > BUDGET_MAX)) {
    errors.budget = 'Enter a budget in pounds, like 150, or leave it empty.';
  }
  if (!d.area) errors.area = 'Add the postcode district where the job is.';
  return errors;
}

/** The fields of a new request as written to Firestore (the service adds Timestamps). */
export function buildQuoteRequest(input: {
  customerId: string;
  workerId: string;
  itemId: string | null;
  draft: QuoteDraft & { trade: Trade; timing: Timing; area: ResolvedArea };
  now: Date;
}) {
  const { customerId, workerId, itemId, draft, now } = input;
  if (customerId === workerId) throw new Error('You cannot ask yourself for a quote.');
  if (!OUTCODE_PATTERN.test(draft.area.outcode)) throw new Error('Invalid district');
  const budget = parseMoney(draft.budget);
  return {
    customerId,
    serviceType: TRADE_LABELS[draft.trade],
    trade: draft.trade,
    status: 'requested' as const,
    description: draft.message.trim(),
    requestedWorkerId: workerId,
    origin: 'showcase' as const,
    outcode: draft.area.outcode,
    timing: draft.timing,
    ...(itemId ? { sourceItemId: itemId } : {}),
    ...(budget !== null && !Number.isNaN(budget) ? { suggestedPrice: budget } : {}),
    requestExpiresAt: new Date(now.getTime() + QUOTE_TTL_HOURS * 60 * 60 * 1000),
  };
}

export type BookingStatus = 'pending' | 'accepted' | 'completed' | 'cancelled' | 'timed_out' | 'negotiating' | 'requested' | 'declined' | 'work_done';
const STATUSES: readonly BookingStatus[] = ['pending', 'accepted', 'completed', 'cancelled', 'timed_out', 'negotiating', 'requested', 'declined', 'work_done'];

export interface QuoteRequest {
  id: string;
  customerId: string;
  /** Who was asked. Null once the customer reposted it to the job board. */
  requestedWorkerId: string | null;
  /** Who took the job (after accepting or countering). */
  workerId: string | null;
  trade: Trade | null;
  serviceType: string;
  message: string;
  outcode: string;
  timing: Timing | null;
  /** The customer's budget while waiting; the worker's price after a counter-offer. */
  price: number | null;
  estimatedTime: string;
  declineReason: string;
  sourceItemId: string | null;
  status: BookingStatus;
  createdAt: Date | null;
  expiresAt: Date | null;
}

function toDate(value: unknown): Date | null {
  if (value instanceof Date) return value;
  if (value && typeof value === 'object' && typeof (value as { toDate?: unknown }).toDate === 'function') {
    try { return (value as { toDate: () => Date }).toDate(); } catch { return null; }
  }
  return null;
}
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** Reads a bookings document that came from Showcase. Anything else becomes null. */
export function parseQuoteRequest(id: string, data: unknown): QuoteRequest | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.origin !== 'showcase' || typeof d.customerId !== 'string') return null;
  if (typeof d.status !== 'string' || !(STATUSES as readonly string[]).includes(d.status)) return null;
  const price = typeof d.suggestedPrice === 'number' && Number.isFinite(d.suggestedPrice) && d.suggestedPrice > 0 ? d.suggestedPrice : null;
  return {
    id,
    customerId: d.customerId,
    requestedWorkerId: typeof d.requestedWorkerId === 'string' ? d.requestedWorkerId : null,
    workerId: typeof d.workerId === 'string' ? d.workerId : null,
    trade: isTrade(d.trade) ? d.trade : null,
    serviceType: str(d.serviceType),
    message: str(d.description),
    outcode: str(d.outcode),
    timing: isTiming(d.timing) ? d.timing : null,
    price,
    estimatedTime: str(d.estimatedCompletionTime),
    declineReason: str(d.declineReason),
    sourceItemId: typeof d.sourceItemId === 'string' ? d.sourceItemId : null,
    status: d.status as BookingStatus,
    createdAt: toDate(d.createdAt),
    expiresAt: toDate(d.requestExpiresAt),
  };
}

/** Where a request stands, from the customer's point of view. */
export type QuoteState = 'waiting' | 'expired' | 'declined' | 'countered' | 'accepted' | 'done' | 'completed' | 'cancelled' | 'reposted';

export function quoteState(q: Pick<QuoteRequest, 'status' | 'expiresAt'>, now: Date): QuoteState {
  switch (q.status) {
    case 'requested':
      return q.expiresAt && q.expiresAt.getTime() <= now.getTime() ? 'expired' : 'waiting';
    case 'declined': return 'declined';
    case 'negotiating': return 'countered';
    case 'accepted': return 'accepted';
    case 'work_done': return 'done';
    case 'completed': return 'completed';
    case 'cancelled': return 'cancelled';
    case 'timed_out': return 'expired';
    case 'pending': return 'reposted';
  }
}

export type CustomerAction = 'cancel' | 'repost' | 'acceptCounter' | 'declineCounter' | 'message' | 'confirmDone' | 'notFinished' | 'review';

/** What the customer can do next. The rules allow exactly these. */
export function customerActions(state: QuoteState): CustomerAction[] {
  switch (state) {
    case 'waiting': return ['message', 'cancel'];
    case 'expired': return ['repost', 'cancel'];
    case 'declined': return ['repost', 'cancel'];
    case 'countered': return ['acceptCounter', 'declineCounter', 'message'];
    case 'accepted': return ['message'];
    case 'done': return ['confirmDone', 'notFinished', 'message'];
    case 'completed': return ['review', 'message'];
    default: return [];
  }
}

/** True while the request still needs the customer or the worker to do something. */
export function isOpen(state: QuoteState): boolean {
  return state === 'waiting' || state === 'expired' || state === 'declined' || state === 'countered' || state === 'accepted' || state === 'done';
}

/** "47 h left", "35 min left", or "Expired". */
export function timeLeftLabel(expiresAt: Date | null, now: Date): string {
  if (!expiresAt) return '';
  const ms = expiresAt.getTime() - now.getTime();
  if (ms <= 0) return 'Expired';
  const minutes = Math.ceil(ms / 60000);
  if (minutes < 60) return `${minutes} min left`;
  return `${Math.floor(minutes / 60)} h left`;
}

export function formatMoney(n: number): string {
  return `£${Number.isInteger(n) ? n.toLocaleString('en-GB') : n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
