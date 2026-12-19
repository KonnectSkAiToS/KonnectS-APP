// Order fulfilment tracking: paid -> accepted -> out_for_delivery -> delivered.
// Money state stays in orders.status ('paid'); fulfilment is separate so
// payout/refund logic is untouched. QR handover codes live in private
// order_codes docs (pickup readable only by seller, delivery only by buyer);
// the delivery person proves a scan by submitting the code, rules compare it.
export type FulfilmentStatus = 'paid' | 'accepted' | 'out_for_delivery' | 'delivered';
export interface OrderDoc {
  id: string; buyerId: string; sellerId: string; itemIds?: string[]; itemId?: string;
  grossAmount?: number; amountPence?: number; status?: string; fulfilmentMethod?: 'delivery' | 'collection';
  fulfilmentStatus?: FulfilmentStatus;
  acceptedBy?: string; acceptedName?: string; acceptedAt?: unknown;
  deliveryBy?: string; deliveryName?: string; deliveryClaimedAt?: unknown;
  pickedUpAt?: unknown; deliveredAt?: unknown; createdAt?: unknown;
}
export const fulfilmentOf = (o: OrderDoc): FulfilmentStatus => o.fulfilmentStatus ?? 'paid';
export const STEPS: { key: FulfilmentStatus; label: string }[] = [
  { key: 'paid', label: 'Paid' },
  { key: 'accepted', label: 'Accepted by seller' },
  { key: 'out_for_delivery', label: 'Picked up · out for delivery' },
  { key: 'delivered', label: 'Delivered' },
];
export const stepIndex = (o: OrderDoc) => STEPS.findIndex(s => s.key === fulfilmentOf(o));
export const qrPayload = (side: 'pickup' | 'delivery', orderId: string, code: string) =>
  `konnects:${side}:${orderId}:${code}`;
export function parseQr(text: string): { side: 'pickup' | 'delivery'; orderId: string; code: string } | null {
  const m = /^konnects:(pickup|delivery):([^:]+):(.+)$/.exec(text.trim());
  return m ? { side: m[1] as 'pickup' | 'delivery', orderId: m[2], code: m[3] } : null;
}
export const randomCode = () => {
  const b = new Uint8Array(24); crypto.getRandomValues(b);
  return [...b].map(x => x.toString(16).padStart(2, '0')).join('');
};
export const money = (pence?: number) => `£${((pence ?? 0) / 100).toFixed(2)}`;
