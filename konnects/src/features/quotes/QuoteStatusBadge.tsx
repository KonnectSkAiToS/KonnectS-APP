import type { QuoteState } from './model';

const STYLES: Record<QuoteState, { label: string; className: string }> = {
  waiting: { label: 'Waiting for reply', className: 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200' },
  expired: { label: 'No reply in time', className: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300' },
  declined: { label: 'Declined', className: 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300' },
  countered: { label: 'New price offered', className: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300' },
  accepted: { label: 'Accepted', className: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300' },
  done: { label: 'Job done? Confirm', className: 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200' },
  completed: { label: 'Completed', className: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300' },
  cancelled: { label: 'Cancelled', className: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400' },
  reposted: { label: 'On the job board', className: 'bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300' },
};

export function QuoteStatusBadge({ state }: { state: QuoteState }) {
  const { label, className } = STYLES[state];
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-bold ${className}`}>{label}</span>;
}
