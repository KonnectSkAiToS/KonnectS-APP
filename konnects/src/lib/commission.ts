/**
 * KonnectS commission, shown to workers/sellers. Must match the payment
 * server (payments/lib.js), which is what actually charges:
 *
 * Advertised launch offer: 0% commission for the first two months.
 * Standard rate after that window: 5%.
 *
 * The window is dated config: VITE_LAUNCH_START_DATE (app) and
 * LAUNCH_START_DATE (payments parameter) are the launch start date,
 * YYYY-MM-DD, and 0% runs until start + 2 calendar months (exclusive, UTC).
 * Safe default is the advertised launch date, 2026-12-17, so 0% runs through
 * 16 February 2027 and 5% applies from 17 February 2027. Kamal must confirm
 * the exact start date before merge/deploy and set both values to the real
 * date if launch slips. Unset/invalid falls back to the default date, never
 * to 5% inside the advertised window and never to 0% forever.
 */
export const DEFAULT_LAUNCH_START_DATE = '2026-12-17';
export const STANDARD_COMMISSION_RATE = 0.05;
export const LAUNCH_COMMISSION_RATE = 0;

function parseLaunchStartDate(value?: string | null): { date: string; startMs: number } {
  const text = typeof value === 'string' ? value.trim() : '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const ms = Date.UTC(y, mo - 1, d);
    const back = new Date(ms);
    if (back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d) {
      return { date: text, startMs: ms };
    }
  }
  const [y, mo, d] = DEFAULT_LAUNCH_START_DATE.split('-').map(Number);
  return { date: DEFAULT_LAUNCH_START_DATE, startMs: Date.UTC(y, mo - 1, d) };
}

function addCalendarMonthsUtc(startMs: number, months: number): number {
  const start = new Date(startMs);
  const target = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(start.getUTCDate(), lastDay));
}

export interface LaunchWindow {
  startDate: string;
  startMs: number;
  /** First instant the standard rate applies. */
  endMs: number;
  endDate: string;
}

export function launchWindow(launchStart?: string | null): LaunchWindow {
  const { date, startMs } = parseLaunchStartDate(launchStart);
  const endMs = addCalendarMonthsUtc(startMs, 2);
  return { startDate: date, startMs, endMs, endDate: new Date(endMs).toISOString().slice(0, 10) };
}

export function commissionRateAt(nowMs: number, launchStart?: string | null): number {
  return nowMs < launchWindow(launchStart).endMs ? LAUNCH_COMMISSION_RATE : STANDARD_COMMISSION_RATE;
}

function formatDateUtc(ms: number): string {
  return new Date(ms).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
}

export interface CommissionInfo {
  rate: number;
  percent: number;
  inLaunchWindow: boolean;
  window: LaunchWindow;
  headline: string;
  detail: string;
}

/** True commission right now, for display. Reads VITE_LAUNCH_START_DATE. */
export function commissionInfo(nowMs: number = Date.now(), launchStart?: string | null): CommissionInfo {
  const start = launchStart === undefined ? import.meta.env.VITE_LAUNCH_START_DATE : launchStart;
  const window = launchWindow(start);
  const rate = commissionRateAt(nowMs, start);
  const inLaunchWindow = rate === LAUNCH_COMMISSION_RATE;
  const lastFreeDay = formatDateUtc(window.endMs - 24 * 60 * 60 * 1000);
  const standardFrom = formatDateUtc(window.endMs);
  return {
    rate,
    percent: Math.round(rate * 100),
    inLaunchWindow,
    window,
    headline: inLaunchWindow
      ? `0% commission until ${lastFreeDay}`
      : '5% commission',
    detail: inLaunchWindow
      ? `Launch offer: KonnectS takes 0% commission on marketplace sales, services and rides for the first two months, through ${lastFreeDay}. From ${standardFrom} the standard commission is 5%. There is no premium subscription to buy.`
      : `KonnectS takes 5% commission on marketplace sales, services and rides. The 0% launch offer ended on ${lastFreeDay}. There is no premium subscription to buy.`,
  };
}
