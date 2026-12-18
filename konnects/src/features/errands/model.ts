/**
 * Shop & Drop: pure logic only (no React, no Firebase).
 *
 * A customer picks a store, writes a shopping list and a drop-off address.
 * Approved drivers see an anonymised listing and send a quote with their own
 * prices: a travel allowance, a rate per 30-minute block, how many blocks they
 * expect, and their own commission (which can be £0). The customer accepts one
 * quote. The driver shops, uploads the receipt and enters the real items total.
 * The customer then pays the whole breakdown through KonnectS checkout, and the
 * driver drops the shopping off.
 *
 * Firestore (rules in firestore.rules, "Shop & Drop"):
 *   errand_orders/{id}                       private: buyer, assigned driver, admins
 *   errand_orders/{id}/errand_quotes/{uid}   one quote per driver
 *   errand_listings/{id}                     what approved drivers see while it is open
 *
 * The platform fee formula is repeated in firestore.rules and payments/lib.js.
 * Change all three together.
 */
import { restrictedItemProblem } from '../../lib/restrictedItems';

export type ErrandStatus =
  | 'open' // waiting for quotes
  | 'accepted' // the customer chose a driver
  | 'shopping' // the driver is in the store
  | 'awaiting_payment' // receipt uploaded, real total entered
  | 'paid' // set by the payment server only
  | 'delivered'
  | 'cancelled';

export interface ErrandPlace {
  name: string;
  address: string;
  lat: number;
  lng: number;
}

export interface ErrandItem {
  id: string;
  name: string;
  qty: number;
  note: string;
}

export interface QuotePrices {
  travelAllowancePence: number;
  timeBlockPence: number;
  timeBlocks: number;
  driverCommissionPence: number;
}

export interface ErrandQuote extends QuotePrices {
  driverId: string;
  driverName: string;
  note: string;
  status: 'offered' | 'withdrawn';
  /** Copied from the listing so a driver's "My quotes" list needs nothing else. */
  storeName: string;
  dropoffArea: string;
  createdAt?: unknown;
}

export interface AcceptedQuote extends QuotePrices {
  platformFeePence: number;
}

export interface ErrandOrder {
  id: string;
  buyerId: string;
  buyerName: string;
  store: ErrandPlace;
  dropoff: ErrandPlace;
  items: ErrandItem[];
  itemsEstimatePence: number;
  notes: string;
  status: ErrandStatus;
  driverId?: string;
  driverName?: string;
  quote?: AcceptedQuote;
  picked?: Record<string, boolean>;
  itemsTotalPence?: number;
  receipts?: string[];
  cancelledBy?: 'buyer' | 'driver';
  /** Written by the payment server. */
  payment?: { status: 'paid'; totalPence: number; paidAt?: unknown };
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ErrandListing {
  id: string;
  buyerId: string;
  storeName: string;
  storeArea: string;
  storeLat: number;
  storeLng: number;
  dropoffArea: string;
  /** Rounded to about 1 km, so the customer's home is not on the open listing. */
  dropoffLat: number;
  dropoffLng: number;
  itemCount: number;
  itemsEstimatePence: number;
  status: 'open' | 'closed';
  createdAt?: unknown;
}

// ---------- Limits (firestore.rules uses the same numbers) ----------

export const BLOCK_MINUTES = 30;
export const MAX_ITEMS = 40;
export const ITEM_NAME_MAX = 80;
export const ITEM_NOTE_MAX = 120;
export const MAX_QTY = 99;
export const NOTES_MAX = 500;
export const MAX_ITEMS_PENCE = 50_000; // £500 of shopping
export const MAX_TRAVEL_PENCE = 5_000; // £50
export const MAX_BLOCK_PENCE = 5_000; // £50 per 30 minutes
export const MAX_BLOCKS = 8; // 4 hours
export const MAX_COMMISSION_PENCE = 5_000; // £50
export const MAX_RECEIPTS = 5;
/** KonnectS keeps 5% of the driver's service charge (travel + time + commission), never of the shopping. */
export const PLATFORM_FEE_PERCENT = 5;

/** Common UK supermarkets, offered as quick picks. Any other shop works by name or address. */
export const STORE_BRANDS = ['Tesco', "Sainsbury's", 'Asda', 'Morrisons', 'Aldi', 'Lidl', 'Co-op', 'Waitrose', 'Iceland', 'M&S Food'] as const;

// ---------- Money ----------

export function platformFeePence(serviceSubtotalPence: number): number {
  return Math.floor((serviceSubtotalPence * PLATFORM_FEE_PERCENT + 50) / 100);
}

export interface ErrandBreakdown {
  itemsTotal: number;
  travelAllowance: number;
  timeBlockFee: number;
  driverCommission: number;
  platformFee: number;
  totalCharge: number;
  /** What the driver receives: everything except the platform fee. */
  driverReceives: number;
}

/** The whole charge, in pence. `itemsTotalPence` is the receipt total, or the estimate before shopping. */
export function errandBreakdown(itemsTotalPence: number, q: QuotePrices): ErrandBreakdown {
  const timeBlockFee = q.timeBlockPence * q.timeBlocks;
  const service = q.travelAllowancePence + timeBlockFee + q.driverCommissionPence;
  const platformFee = platformFeePence(service);
  const totalCharge = itemsTotalPence + service + platformFee;
  return {
    itemsTotal: itemsTotalPence,
    travelAllowance: q.travelAllowancePence,
    timeBlockFee,
    driverCommission: q.driverCommissionPence,
    platformFee,
    totalCharge,
    driverReceives: totalCharge - platformFee,
  };
}

export function formatPence(pence: number): string {
  return `£${(pence / 100).toFixed(2)}`;
}

/** "£12.50" or "12.5" → 1250 pence; null when it is not a sensible amount. */
export function parsePounds(text: string): number | null {
  const t = text.trim().replace(/^£/, '');
  if (t === '') return null;
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

export const poundsInput = (pence: number | null | undefined) => (pence == null ? '' : (pence / 100).toFixed(2));

export function blocksLabel(blocks: number): string {
  const minutes = blocks * BLOCK_MINUTES;
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

// ---------- Validation ----------

export function itemProblem(item: Pick<ErrandItem, 'name' | 'qty' | 'note'>): string | null {
  const name = item.name.trim();
  if (!name) return 'Add the item name.';
  if (name.length > ITEM_NAME_MAX) return `Keep item names under ${ITEM_NAME_MAX} characters.`;
  if (!Number.isInteger(item.qty) || item.qty < 1 || item.qty > MAX_QTY) return `Quantity must be 1 to ${MAX_QTY}.`;
  if (item.note.length > ITEM_NOTE_MAX) return `Keep notes under ${ITEM_NOTE_MAX} characters.`;
  // Age-restricted and banned goods: a driver can't run a Challenge 25 check. The payment server
  // checks the same words again (payments/restrictedItems.js).
  return restrictedItemProblem(name, item.note);
}

export interface RequestDraftInput {
  store: ErrandPlace | null;
  dropoff: ErrandPlace | null;
  items: Pick<ErrandItem, 'name' | 'qty' | 'note'>[];
  itemsEstimatePence: number | null;
  notes: string;
}

/** Why a request can't be sent yet, or null. */
export function requestProblem(d: RequestDraftInput): string | null {
  if (!d.store) return 'Choose the store.';
  if (!d.dropoff) return 'Add your drop-off address.';
  const items = d.items.filter((i) => i.name.trim());
  if (items.length === 0) return 'Add at least one item to your list.';
  if (items.length > MAX_ITEMS) return `Lists can have up to ${MAX_ITEMS} items.`;
  for (const item of items) {
    const p = itemProblem(item);
    if (p) return `${item.name.trim() || 'An item'}: ${p}`;
  }
  if (d.itemsEstimatePence == null || d.itemsEstimatePence < 1) return 'Give a rough total for the shopping, so drivers know what to expect.';
  if (d.itemsEstimatePence > MAX_ITEMS_PENCE) return `Shop & Drop is for shops up to ${formatPence(MAX_ITEMS_PENCE)}.`;
  if (d.notes.length > NOTES_MAX) return `Keep notes under ${NOTES_MAX} characters.`;
  const notesProblem = restrictedItemProblem(d.notes);
  if (notesProblem) return `Notes: ${notesProblem}`;
  return null;
}

export function quoteProblem(q: QuotePrices): string | null {
  const whole = (n: number) => Number.isInteger(n) && n >= 0;
  if (!whole(q.travelAllowancePence) || q.travelAllowancePence > MAX_TRAVEL_PENCE) return `Travel allowance must be £0 to ${formatPence(MAX_TRAVEL_PENCE)}.`;
  if (!whole(q.timeBlockPence) || q.timeBlockPence > MAX_BLOCK_PENCE) return `The 30-minute rate must be £0 to ${formatPence(MAX_BLOCK_PENCE)}.`;
  if (!Number.isInteger(q.timeBlocks) || q.timeBlocks < 1 || q.timeBlocks > MAX_BLOCKS) return `Time must be 1 to ${MAX_BLOCKS} blocks of ${BLOCK_MINUTES} minutes.`;
  if (!whole(q.driverCommissionPence) || q.driverCommissionPence > MAX_COMMISSION_PENCE) return `Your commission must be £0 to ${formatPence(MAX_COMMISSION_PENCE)}.`;
  return null;
}

// ---------- Places ----------

/** The postcode district ("NW1") from an address, or null. */
export function outcode(address: string): string | null {
  const m = address.toUpperCase().match(/\b([A-Z]{1,2}\d[A-Z\d]?)\s*\d[A-Z]{2}\b/);
  if (m) return m[1];
  const d = address.toUpperCase().match(/\b([A-Z]{1,2}\d[A-Z\d]?)\b(?!.*\b[A-Z]{1,2}\d)/);
  return d ? d[1] : null;
}

/** A public area name for an address: the postcode district, else the last named part. */
export function areaOf(address: string): string {
  const code = outcode(address);
  if (code) return code;
  const parts = address.split(',').map((s) => s.trim()).filter(Boolean);
  return (parts.length > 1 ? parts[parts.length - 1] : parts[0] ?? 'UK').slice(0, 60);
}

/** About 1 km: what an open listing shows of the drop-off point. */
export const roundCoord = (n: number) => Math.round(n * 100) / 100;

// ---------- Status ----------

export function isActive(status: ErrandStatus): boolean {
  return status !== 'delivered' && status !== 'cancelled';
}

export const buyerCanCancel = (status: ErrandStatus) => status === 'open' || status === 'accepted';
export const driverCanCancel = (status: ErrandStatus) => status === 'accepted';

export const ERRAND_STEPS: { status: ErrandStatus; label: string }[] = [
  { status: 'open', label: 'Requested' },
  { status: 'accepted', label: 'Driver chosen' },
  { status: 'shopping', label: 'Shopping' },
  { status: 'awaiting_payment', label: 'Pay' },
  { status: 'paid', label: 'On the way' },
  { status: 'delivered', label: 'Delivered' },
];

export const errandStepIndex = (status: ErrandStatus) => ERRAND_STEPS.findIndex((s) => s.status === status);

export function statusText(order: Pick<ErrandOrder, 'status' | 'driverName' | 'buyerName' | 'cancelledBy'>, role: 'buyer' | 'driver'): string {
  const driver = order.driverName || 'Your driver';
  const buyer = order.buyerName || 'the customer';
  switch (order.status) {
    case 'open': return role === 'buyer' ? 'Waiting for driver quotes' : 'Open for quotes';
    case 'accepted': return role === 'buyer' ? `${driver} will do your shopping` : `Head to the store for ${buyer}`;
    case 'shopping': return role === 'buyer' ? `${driver} is shopping now` : 'Shopping';
    case 'awaiting_payment': return role === 'buyer' ? 'Check the receipt and pay' : `Waiting for ${buyer} to pay`;
    case 'paid': return role === 'buyer' ? `Paid. ${driver} is bringing your shopping` : 'Paid. Drop the shopping off';
    case 'delivered': return 'Delivered';
    case 'cancelled':
      if (order.cancelledBy === 'driver') return role === 'buyer' ? `${driver} cancelled. You can request again` : 'You cancelled this job';
      return role === 'buyer' ? 'You cancelled this request' : `${buyer} cancelled`;
  }
}

/** The next step the assigned driver can take themselves, or null. Payment is not theirs to mark. */
export function nextDriverStep(status: ErrandStatus): { status: ErrandStatus; label: string } | null {
  if (status === 'accepted') return { status: 'shopping', label: "I'm at the store: start shopping" };
  if (status === 'paid') return { status: 'delivered', label: 'Mark as delivered' };
  return null;
}

/** Open listings a driver can quote on: open, not their own, oldest first. */
export function openListingsFor(listings: ErrandListing[], driverId: string): ErrandListing[] {
  return listings.filter((l) => l.status === 'open' && l.buyerId !== driverId);
}

/** An item id that is safe as a Firestore map key. */
export function newItemId(): string {
  return `i${Math.random().toString(36).slice(2, 10)}`;
}
