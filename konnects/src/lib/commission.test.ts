import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { commissionInfo, commissionRateAt, launchWindow } from './commission';

const START = '2026-12-17';

describe('commission launch window', () => {
  it('0% in the window, 5% from start + 2 months', () => {
    expect(launchWindow(START).endDate).toBe('2027-02-17');
    expect(commissionRateAt(Date.UTC(2026, 11, 17), START)).toBe(0);
    expect(commissionRateAt(Date.UTC(2027, 1, 16, 23, 59), START)).toBe(0);
    expect(commissionRateAt(Date.UTC(2027, 1, 17), START)).toBe(0.05);
    expect(commissionRateAt(Date.UTC(2027, 5, 1), START)).toBe(0.05);
  });

  it('unset or invalid config falls back to the advertised launch date', () => {
    expect(launchWindow(undefined).startDate).toBe(START);
    expect(launchWindow('not-a-date').startDate).toBe(START);
    expect(launchWindow('2027-02-30').startDate).toBe(START);
  });

  it('shows the true rate and dates, with no premium promise', () => {
    const during = commissionInfo(Date.UTC(2026, 11, 18), START);
    expect(during.percent).toBe(0);
    expect(during.headline).toContain('0% commission until 16 February 2027');
    expect(during.detail).toContain('From 17 February 2027 the standard commission is 5%');
    const after = commissionInfo(Date.UTC(2027, 2, 1), START);
    expect(after.percent).toBe(5);
    expect(after.headline).toBe('5% commission');
  });
});

describe('fake premium upgrade is gone', () => {
  it('WorkerView has no premium timer, checkout or 15% to 5% promise', () => {
    const workerView = readFileSync(new URL('../components/WorkerView.tsx', import.meta.url), 'utf8');
    expect(workerView).not.toContain('handleSubscribePremium');
    expect(workerView).not.toContain('isUpgradingPremium');
    expect(workerView).not.toContain('Cut commission fees from 15% to 5%');
    expect(workerView).not.toContain('£14.99/mo');
    expect(workerView).toContain('commissionInfo');
  });
});
