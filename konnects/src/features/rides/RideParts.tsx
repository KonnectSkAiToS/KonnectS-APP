import { useState, type ReactNode } from 'react';
import { Car, CheckCircle2, Users, XCircle } from 'lucide-react';
import {
  FARES, TRIP_STEPS, formatPence, paymentStatusLabel, timeAgo, tripStepIndex, type RideRequest,
} from './model';
import { secondaryButton } from '../showcase/ui';

/** Pickup and destination, joined by a line like a route on a map. */
export function RouteLine({ pickup, destination, compact = false }: { pickup: string; destination: string; compact?: boolean }) {
  const text = compact ? 'text-sm' : 'text-sm font-medium';
  return (
    <ol className="relative space-y-2 pl-6" aria-label="Route">
      <span aria-hidden="true" className="absolute left-1.75 top-2.5 bottom-2.5 w-px bg-slate-200 dark:bg-slate-700" />
      <li className="relative">
        <span aria-hidden="true" className="absolute -left-6 top-1 h-3.5 w-3.5 rounded-full border-[3px] border-indigo-600 bg-white dark:bg-slate-900" />
        <span className="sr-only">From </span>
        <span className={`block truncate text-slate-900 dark:text-slate-100 ${text}`}>{pickup}</span>
      </li>
      <li className="relative">
        <span aria-hidden="true" className="absolute -left-6 top-1 h-3.5 w-3.5 rounded-sm bg-slate-900 dark:bg-white" />
        <span className="sr-only">To </span>
        <span className={`block truncate text-slate-900 dark:text-slate-100 ${text}`}>{destination}</span>
      </li>
    </ol>
  );
}

/** Requested → Accepted → On the way → On trip → Done. */
export function TripProgress({ ride }: { ride: RideRequest }) {
  const current = tripStepIndex(ride.status);
  if (current < 0) return null;
  return (
    <div>
      <ol className="grid grid-cols-5 gap-1.5" aria-label="Trip progress">
        {TRIP_STEPS.map((step, i) => {
          const done = i <= current;
          return (
            <li key={step.status} className="min-w-0" aria-current={i === current ? 'step' : undefined}>
              <span className={`block h-1.5 rounded-full ${done ? 'bg-indigo-600' : 'bg-slate-200 dark:bg-slate-700'}`} />
              {/* Five labels don't fit a phone; there the current step is spelled out below instead. */}
              <span className={`mt-1.5 hidden truncate text-xs sm:block ${i === current ? 'font-semibold text-slate-900 dark:text-white' : 'text-slate-500 dark:text-slate-400'}`}>
                {step.label}
              </span>
              <span className="sr-only sm:hidden">{step.label}</span>
            </li>
          );
        })}
      </ol>
      <p className="mt-1.5 text-xs text-slate-500 sm:hidden dark:text-slate-400" aria-hidden="true">
        Step {current + 1} of {TRIP_STEPS.length} · <span className="font-semibold text-slate-900 dark:text-white">{TRIP_STEPS[current].label}</span>
      </p>
    </div>
  );
}

export function VehicleBadge({ ride }: { ride: Pick<RideRequest, 'vehicleClass'> }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
      {ride.vehicleClass === 'xl' ? <Users size={12} aria-hidden="true" /> : <Car size={12} aria-hidden="true" />}
      {FARES[ride.vehicleClass].label}
    </span>
  );
}

/**
 * A button that asks "are you sure?" in place, then runs the action. Used for
 * cancelling and handing back a ride, which can't be undone.
 */
export function ConfirmButton({
  label, confirmLabel, question, onConfirm, disabled, children,
}: {
  label: string;
  confirmLabel: string;
  question: string;
  onConfirm: () => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const [askingState, setAsking] = useState(false);
  // While the ride is busy (being updated), show the plain button again.
  const asking = askingState && !disabled;

  if (!asking) {
    return (
      <button type="button" onClick={() => setAsking(true)} disabled={disabled} className={`${secondaryButton} w-full`}>
        {children}{label}
      </button>
    );
  }
  return (
    <div role="group" aria-label={question} className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-3 dark:border-rose-900 dark:bg-rose-950/40">
      <p className="text-sm text-rose-800 dark:text-rose-200">{question}</p>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setAsking(false)} className={secondaryButton}>Keep it</button>
        <button
          type="button"
          onClick={() => { setAsking(false); onConfirm(); }}
          disabled={disabled}
          className="inline-flex min-h-11 items-center justify-center rounded-xl bg-rose-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-rose-700 active:scale-[0.98] disabled:opacity-50 cursor-pointer"
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  );
}

/** One finished ride in a history list. */
export function HistoryRow({ ride, now, counterpart }: { ride: RideRequest; now: number; counterpart?: string }) {
  const done = ride.status === 'completed';
  return (
    <li className="flex items-center gap-3 py-3">
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${done ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400' : 'bg-slate-50 text-slate-400 dark:bg-slate-800'}`}>
        {done ? <CheckCircle2 size={18} aria-hidden="true" /> : <XCircle size={18} aria-hidden="true" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">To {ride.destination}</p>
        <p className="truncate text-xs text-slate-500 dark:text-slate-400">
          {done ? 'Completed' : 'Cancelled'}{' · '}{timeAgo(ride.updatedAt ?? ride.createdAt, now)}
          {counterpart ? ` · ${counterpart}` : ''}{' · '}{paymentStatusLabel(ride, 'rider')}
        </p>
      </div>
      <p className={`shrink-0 text-sm font-semibold ${done ? 'text-slate-900 dark:text-white' : 'text-slate-400 line-through'}`}>
        {formatPence(ride.fareEstimatePence)}
      </p>
    </li>
  );
}
