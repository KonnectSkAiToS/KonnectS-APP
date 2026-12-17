import { describe, expect, it } from 'vitest';
import { tradeForWorkerType } from './trades';

describe('tradeForWorkerType', () => {
  it('maps profile worker types to portfolio trades', () => {
    expect(tradeForWorkerType('plumber')).toBe('plumbing');
    expect(tradeForWorkerType('electrician')).toBe('electrical');
    expect(tradeForWorkerType('cleaner')).toBe('cleaning');
    expect(tradeForWorkerType('security')).toBe('security');
  });
  it('leaves the choice to the worker when nothing fits', () => {
    expect(tradeForWorkerType('mechanic')).toBeNull();
    expect(tradeForWorkerType('other')).toBeNull();
    expect(tradeForWorkerType(undefined)).toBeNull();
    expect(tradeForWorkerType('constructor')).toBeNull();
  });
});
