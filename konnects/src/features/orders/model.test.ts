import { describe, expect, it } from 'vitest';
import { fulfilmentOf, parseQr, qrPayload, stepIndex } from './model';
describe('order tracking model', () => {
  it('defaults old paid orders to paid step', () => {
    expect(fulfilmentOf({ id: '1', buyerId: 'b', sellerId: 's', status: 'paid' })).toBe('paid');
    expect(stepIndex({ id: '1', buyerId: 'b', sellerId: 's', fulfilmentStatus: 'delivered' })).toBe(3);
  });
  it('round-trips QR payloads and rejects junk', () => {
    expect(parseQr(qrPayload('pickup', 'cs_123', 'abc'))).toEqual({ side: 'pickup', orderId: 'cs_123', code: 'abc' });
    expect(parseQr('https://example.com')).toBeNull();
  });
});
