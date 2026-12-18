import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { inputClass, primaryButton } from '../showcase/ui';
import {
  BLOCK_MINUTES, ERRAND_STEPS, MAX_BLOCKS, blocksLabel, errandBreakdown, errandStepIndex, formatPence, parsePounds,
  poundsInput, quoteProblem, type ErrandStatus, type QuotePrices,
} from './model';

/** The price breakdown, line by line. `estimate` marks the items line as a guess. */
export function Breakdown({ itemsPence, quote, estimate }: { itemsPence: number; quote: QuotePrices; estimate: boolean }) {
  const b = errandBreakdown(itemsPence, quote);
  const row = (label: string, pence: number, hint?: string) => (
    <div className="flex items-baseline justify-between gap-3 py-1">
      <dt className="text-slate-600 dark:text-slate-300">
        {label}
        {hint && <span className="block text-xs text-slate-400">{hint}</span>}
      </dt>
      <dd className="tabular-nums text-slate-900 dark:text-white">{formatPence(pence)}</dd>
    </div>
  );
  return (
    <dl className="text-sm" aria-label="Price breakdown">
      {row(estimate ? 'Shopping (your estimate)' : 'Shopping (receipt total)', b.itemsTotal)}
      {row('Travel allowance', b.travelAllowance)}
      {row('Driver time', b.timeBlockFee, `${quote.timeBlocks} × ${BLOCK_MINUTES} min at ${formatPence(quote.timeBlockPence)} (${blocksLabel(quote.timeBlocks)})`)}
      {row('Driver commission', b.driverCommission, b.driverCommission === 0 ? 'Free: set by the driver' : 'Set by the driver')}
      {row('KonnectS fee', b.platformFee, '5% of the driver’s charges, never of your shopping')}
      <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-slate-200 pt-2 font-semibold dark:border-slate-700">
        <dt className="text-slate-900 dark:text-white">{estimate ? 'Estimated total' : 'Total'}</dt>
        <dd className="tabular-nums text-slate-900 dark:text-white">{formatPence(b.totalCharge)}</dd>
      </div>
    </dl>
  );
}

/** Progress dots for an order. Cancelled orders show none. */
export function ErrandProgress({ status }: { status: ErrandStatus }) {
  const at = errandStepIndex(status);
  if (at < 0) return null;
  return (
    <ol className="grid grid-cols-6 gap-1" aria-label={`Step ${at + 1} of ${ERRAND_STEPS.length}: ${ERRAND_STEPS[at].label}`}>
      {ERRAND_STEPS.map((s, i) => (
        <li key={s.status} className="min-w-0">
          <span className={`block h-1.5 rounded-full ${i <= at ? 'bg-indigo-600' : 'bg-slate-200 dark:bg-slate-700'}`} aria-hidden="true" />
          <span className={`mt-1 truncate text-[11px] ${i === at ? 'block whitespace-nowrap overflow-visible font-semibold text-slate-900 dark:text-white' : 'hidden text-slate-400 sm:block'}`}>{s.label}</span>
        </li>
      ))}
    </ol>
  );
}

function MoneyField({ id, label, hint, value, onChange }: { id: string; label: string; hint: string; value: string; onChange: (v: string) => void }) {
  return (
    <label htmlFor={id} className="block text-sm">
      <span className="font-semibold text-slate-900 dark:text-white">{label}</span>
      <span className="mt-1 flex items-center rounded-xl border border-slate-200 bg-white pl-3 focus-within:ring-2 focus-within:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950">
        <span className="text-slate-500" aria-hidden="true">£</span>
        <input
          id={id}
          className="w-full rounded-xl bg-transparent px-2 py-2.5 text-sm text-slate-900 focus:outline-none dark:text-slate-100"
          inputMode="decimal"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => { const p = parsePounds(value); if (p != null) onChange(poundsInput(p)); }}
        />
      </span>
      <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">{hint}</span>
    </label>
  );
}

/** A driver's prices for one request. £0 is allowed for anything except the number of blocks. */
export function QuoteForm({
  itemsEstimatePence, initial, initialNote, sending, submitLabel, onSubmit,
}: {
  itemsEstimatePence: number;
  initial?: QuotePrices;
  initialNote?: string;
  sending: boolean;
  submitLabel: string;
  onSubmit: (prices: QuotePrices, note: string) => void;
}) {
  const [travel, setTravel] = useState(poundsInput(initial?.travelAllowancePence ?? 300));
  const [rate, setRate] = useState(poundsInput(initial?.timeBlockPence ?? 600));
  const [blocks, setBlocks] = useState(initial?.timeBlocks ?? 2);
  const [commission, setCommission] = useState(poundsInput(initial?.driverCommissionPence ?? 0));
  const [note, setNote] = useState(initialNote ?? '');

  const prices: QuotePrices | null = (() => {
    const t = parsePounds(travel);
    const r = parsePounds(rate);
    const c = parsePounds(commission);
    return t == null || r == null || c == null ? null : { travelAllowancePence: t, timeBlockPence: r, timeBlocks: blocks, driverCommissionPence: c };
  })();
  const problem = prices ? quoteProblem(prices) : 'Enter each price in pounds, for example 3.50 or 0.';

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => { e.preventDefault(); if (prices && !problem) onSubmit(prices, note); }}
      noValidate
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <MoneyField id="q-travel" label="Travel allowance" hint="Fuel and parking for the whole trip." value={travel} onChange={setTravel} />
        <MoneyField id="q-rate" label={`Rate per ${BLOCK_MINUTES} minutes`} hint="Your time, per block." value={rate} onChange={setRate} />
        <label className="block text-sm">
          <span className="font-semibold text-slate-900 dark:text-white">How long you expect</span>
          <select className={`${inputClass} mt-1`} value={blocks} onChange={(e) => setBlocks(Number(e.target.value))}>
            {Array.from({ length: MAX_BLOCKS }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>{blocksLabel(n)} ({n} × {BLOCK_MINUTES} min)</option>
            ))}
          </select>
          <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">Fixed in your quote: the customer sees it before choosing.</span>
        </label>
        <MoneyField id="q-commission" label="Your commission" hint="Your own fee. Enter 0 to do it for free." value={commission} onChange={setCommission} />
      </div>
      <label className="block text-sm">
        <span className="font-semibold text-slate-900 dark:text-white">Message (optional)</span>
        <input className={`${inputClass} mt-1`} value={note} onChange={(e) => setNote(e.target.value.slice(0, 300))} placeholder="e.g. I can go within the hour" />
      </label>

      {prices && !problem && (
        <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
          <p className="mb-1 text-xs font-semibold text-slate-500 dark:text-slate-400">What the customer sees</p>
          <Breakdown itemsPence={itemsEstimatePence} quote={prices} estimate />
        </div>
      )}
      {problem && <p className="text-sm text-rose-600 dark:text-rose-400" role="alert">{problem}</p>}

      <button type="submit" disabled={sending || Boolean(problem)} className={`${primaryButton} w-full`}>
        {sending && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
        {submitLabel}
      </button>
    </form>
  );
}
