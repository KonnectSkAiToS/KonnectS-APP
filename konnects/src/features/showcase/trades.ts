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
