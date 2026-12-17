/**
 * The worker's own Services portfolio (years of experience, services offered,
 * work history), kept on this device per account. Nothing here is invented:
 * a new worker starts empty, or with what their profile already says.
 */

export interface WorkHistoryEntry {
  title: string;
  employer: string;
  duration: string;
  details: string;
}

const KEYS = {
  services: 'konnects_jobs_can_do',
  history: 'konnects_work_history',
  years: 'konnects_experience_years',
} as const;
export type PortfolioKey = keyof typeof KEYS;

/** Storage key for one account. Older builds used one key for every account on the device. */
export function portfolioKey(key: PortfolioKey, uid: string | null | undefined): string {
  return `${KEYS[key]}:${uid ?? 'anon'}`;
}

function read(key: PortfolioKey, uid: string | null | undefined): unknown {
  try {
    const raw = localStorage.getItem(portfolioKey(key, uid));
    return raw === null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function savePortfolio(key: PortfolioKey, uid: string | null | undefined, value: unknown): void {
  try {
    localStorage.setItem(portfolioKey(key, uid), JSON.stringify(value));
  } catch {
    /* storage blocked: the change lasts for this visit */
  }
}

const isEntry = (v: unknown): v is WorkHistoryEntry =>
  !!v && typeof v === 'object' &&
  ['title', 'employer', 'duration', 'details'].every((k) => typeof (v as Record<string, unknown>)[k] === 'string');

export function loadServicesOffered(uid: string | null | undefined, fallback: string[]): string[] {
  const v = read('services', uid);
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : fallback;
}

export function loadWorkHistory(uid: string | null | undefined, fromProfile: unknown): WorkHistoryEntry[] {
  const v = read('history', uid);
  if (Array.isArray(v)) return v.filter(isEntry);
  return Array.isArray(fromProfile) ? fromProfile.filter(isEntry) : [];
}

export function loadExperienceYears(uid: string | null | undefined): string {
  const v = read('years', uid);
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isInteger(n) && n >= 0 && n <= 25 ? String(n) : '0';
}
