/** The trades a portfolio item can belong to. Keep in step with `isValidTrade` in firestore.rules. */
export const TRADES = [
  'plumbing',
  'electrical',
  'carpentry',
  'painting',
  'cleaning',
  'handyman',
  'hvac',
  'security',
  'other',
] as const;

export type Trade = (typeof TRADES)[number];

export const TRADE_LABELS: Record<Trade, string> = {
  plumbing: 'Plumbing',
  electrical: 'Electrical',
  carpentry: 'Carpentry',
  painting: 'Painting & decorating',
  cleaning: 'Cleaning',
  handyman: 'Handyman',
  hvac: 'Heating & cooling',
  security: 'Locks & security',
  other: 'Other',
};

export function isTrade(value: unknown): value is Trade {
  return typeof value === 'string' && (TRADES as readonly string[]).includes(value);
}

/**
 * The trade a worker most likely posts, from their profile's worker type
 * (e.g. 'plumber' -> 'plumbing'). Null when no trade fits, so the form asks.
 */
const TRADE_FOR_WORKER_TYPE: Record<string, Trade> = {
  plumber: 'plumbing',
  electrician: 'electrical',
  cleaner: 'cleaning',
  security: 'security',
};

export function tradeForWorkerType(workerType: unknown): Trade | null {
  if (typeof workerType !== 'string' || !Object.hasOwn(TRADE_FOR_WORKER_TYPE, workerType)) return null;
  return TRADE_FOR_WORKER_TYPE[workerType];
}
