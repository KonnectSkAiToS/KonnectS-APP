/**
 * Jobs: bookings once a worker has taken them, how they are finished, and the
 * reviews that follow (docs/SHOWCASE_SPEC.md, phase 3). Pure functions only.
 *
 * Finishing takes both sides: the worker marks the job done ('work_done'),
 * then the customer confirms it ('completed'). Only then can the customer
 * review the worker, once per booking, and can the worker post its photos as
 * a "Verified job". firestore.rules enforces all of this.
 */
import type { BookingStatus } from '../quotes/model';
import { isTrade, type Trade } from '../showcase/trades';

export const REVIEW_COMMENT_MAX = 1000;
export const REVIEWER_NAME_MAX = 40;
/** How long after confirming a job Home keeps asking for a review. */
export const REVIEW_PROMPT_DAYS = 30;

const BOOKING_STATUSES: readonly BookingStatus[] = [
  'pending', 'accepted', 'completed', 'cancelled', 'timed_out', 'negotiating', 'requested', 'declined', 'work_done',
];

export interface Job {
  id: string;
  customerId: string;
  workerId: string | null;
  serviceType: string;
  trade: Trade | null;
  description: string;
  status: BookingStatus;
  /** The agreed or suggested price, if there is one. */
  price: number | null;
  createdAt: Date | null;
  workDoneAt: Date | null;
  completedAt: Date | null;
}

function toDate(value: unknown): Date | null {
  if (value instanceof Date) return value;
  if (value && typeof value === 'object' && typeof (value as { toDate?: unknown }).toDate === 'function') {
    try { return (value as { toDate: () => Date }).toDate(); } catch { return null; }
  }
  if (typeof value === 'string') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const positive = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

/** Reads any bookings document. Anything unusable becomes null and is skipped. */
export function parseJob(id: string, data: unknown): Job | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (typeof d.customerId !== 'string' || !d.customerId) return null;
  if (typeof d.status !== 'string' || !(BOOKING_STATUSES as readonly string[]).includes(d.status)) return null;
  return {
    id,
    customerId: d.customerId,
    workerId: typeof d.workerId === 'string' && d.workerId ? d.workerId : null,
    serviceType: str(d.serviceType) || 'Job',
    trade: isTrade(d.trade) ? d.trade : null,
    description: str(d.description),
    status: d.status as BookingStatus,
    price: positive(d.suggestedPrice) ?? positive(d.price),
    createdAt: toDate(d.createdAt),
    workDoneAt: toDate(d.workDoneAt),
    completedAt: toDate(d.completedAt),
  };
}

/**
 * The name shown on a review: the first word of the reviewer's first or full
 * name, never their surname, email or username handle if a real name exists.
 */
export function reviewerFirstName(profile: { firstName?: string; fullName?: string; username?: string } | null | undefined): string {
  const source = profile?.firstName?.trim() || profile?.fullName?.trim() || profile?.username?.trim() || '';
  const first = source.split(/\s+/)[0] ?? '';
  return first.slice(0, REVIEWER_NAME_MAX);
}

export interface ReviewDraft {
  rating: number;
  comment: string;
}

export function validateReview(draft: ReviewDraft): string | null {
  if (!Number.isInteger(draft.rating) || draft.rating < 1 || draft.rating > 5) return 'Choose a rating from 1 to 5 stars.';
  if (draft.comment.trim().length > REVIEW_COMMENT_MAX) return `Keep your review under ${REVIEW_COMMENT_MAX} characters.`;
  return null;
}

/** The review document for a completed job (the service adds createdAt). Its ID must be the booking's ID. */
export function buildJobReview(job: Pick<Job, 'id' | 'workerId'>, uid: string, draft: ReviewDraft, reviewerName: string) {
  if (!job.workerId) throw new Error('This job has no worker to review.');
  const fields: Record<string, string | number> = {
    userId: uid,
    providerId: job.workerId,
    bookingId: job.id,
    rating: draft.rating,
    comment: draft.comment.trim(),
  };
  const name = reviewerName.trim().slice(0, REVIEWER_NAME_MAX);
  if (name) fields.reviewerName = name;
  return fields;
}

/**
 * Should Home ask the customer to review this job? Only jobs they confirmed
 * recently through the two-step flow (which sets completedAt), not yet reviewed.
 */
export function needsReview(job: Pick<Job, 'id' | 'status' | 'workerId' | 'completedAt'>, reviewed: ReadonlySet<string>, now: Date): boolean {
  if (job.status !== 'completed' || !job.workerId || !job.completedAt || reviewed.has(job.id)) return false;
  return now.getTime() - job.completedAt.getTime() <= REVIEW_PROMPT_DAYS * 24 * 60 * 60 * 1000;
}

export interface JobReview {
  id: string;
  bookingId: string;
  providerId: string;
  userId: string;
  reviewerName: string;
  rating: number;
  comment: string;
  createdAt: Date | null;
}

/** Reads a review written for a completed job (its ID is the booking ID). Other reviews become null. */
export function parseJobReview(id: string, data: unknown): JobReview | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.bookingId !== id || typeof d.providerId !== 'string' || typeof d.userId !== 'string') return null;
  if (typeof d.rating !== 'number' || !Number.isInteger(d.rating) || d.rating < 1 || d.rating > 5) return null;
  return {
    id,
    bookingId: id,
    providerId: d.providerId,
    userId: d.userId,
    reviewerName: str(d.reviewerName).split(/\s+/)[0] ?? '',
    rating: d.rating,
    comment: str(d.comment),
    createdAt: toDate(d.createdAt),
  };
}
