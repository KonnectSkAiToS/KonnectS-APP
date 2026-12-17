/**
 * The open job board on the worker dashboard: which pending bookings a worker
 * sees and how their price reads. Pure functions only.
 */

export interface BoardBooking {
  id: string;
  customerId: string;
  price?: unknown;
  suggestedPrice?: unknown;
}

/**
 * Jobs this worker can take. Their own bookings are left out (one account is
 * both customer and worker, and the rules refuse taking your own job), and so
 * are jobs they chose to hide with "Not for me".
 */
export function boardJobs<T extends BoardBooking>(bookings: readonly T[], uid: string | null, hidden: ReadonlySet<string>): T[] {
  return bookings.filter((b) => b.customerId !== uid && !hidden.has(b.id));
}

const positive = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

/** The price to show: the customer's suggested price, then the listed one, or null when there is none. */
export function boardPrice(b: Pick<BoardBooking, 'price' | 'suggestedPrice'>): number | null {
  return positive(b.suggestedPrice) ?? positive(b.price);
}

const HIDDEN_KEY = 'konnects_hidden_board_jobs';
const HIDDEN_MAX = 200;

/** Job IDs this worker hid on this device. */
export function readHiddenJobs(uid: string): Set<string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(`${HIDDEN_KEY}:${uid}`) ?? '[]');
    return new Set(Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

export function writeHiddenJobs(uid: string, ids: ReadonlySet<string>): void {
  try {
    localStorage.setItem(`${HIDDEN_KEY}:${uid}`, JSON.stringify([...ids].slice(-HIDDEN_MAX)));
  } catch {
    /* storage blocked: the job stays hidden for this visit */
  }
}
