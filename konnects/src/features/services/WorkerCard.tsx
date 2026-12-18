import { ChevronRight, Heart, MessageSquare } from 'lucide-react';
import type { PublicProfile } from '../profile/publicProfile';
import { Avatar, RatingLine, VerifiedTick } from '../showcase/ui';
import { categoryOf, formatRate, roleLabel } from './model';
import { CategoryIcon } from './CategoryIcon';
import { VehicleSummaryLine } from '../vehicle/VehicleProfileForm';

interface Props {
  worker: PublicProfile;
  saved: boolean;
  onOpen: () => void;
  onToggleSave: () => void;
  onRequestQuote: () => void;
  onChat: () => void;
}

/**
 * One provider in the Services list. Everything shown comes from the
 * worker's public profile, whose trust fields (rating, reviews, verified)
 * the rules keep equal to their real account.
 */
export function WorkerCard({ worker, saved, onOpen, onToggleSave, onRequestQuote, onChat }: Props) {
  const rate = formatRate(worker.hourlyRate);
  const category = categoryOf(worker.workerType);

  return (
    <article className="group flex h-full w-full flex-col rounded-2xl border border-slate-200 bg-white transition-colors hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700">
      <div className="flex items-start gap-3 p-4 pb-3">
        <button
          type="button"
          onClick={onOpen}
          className="flex min-w-0 flex-1 items-start gap-3 rounded-xl text-left cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
          aria-label={`View ${worker.fullName}'s profile`}
        >
          <Avatar profile={worker} size={52} />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="truncate text-sm font-semibold text-slate-900 group-hover:text-brand dark:text-slate-100">{worker.fullName}</span>
              {worker.verified && <VerifiedTick />}
            </span>
            <span className="mt-1 inline-flex max-w-full items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-slate-50 text-brand dark:bg-slate-800">
                <CategoryIcon category={category} size={12} />
              </span>
              <span className="truncate">{roleLabel(worker.workerType)}</span>
            </span>
          </span>
        </button>
        <button
          type="button"
          onClick={onToggleSave}
          aria-pressed={saved}
          aria-label={saved ? `Remove ${worker.fullName} from saved` : `Save ${worker.fullName}`}
          title={saved ? 'Saved' : 'Save'}
          className={`-mr-1 -mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors cursor-pointer ${
            saved ? 'text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40' : 'text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800'
          }`}
        >
          <Heart size={18} className={saved ? 'fill-current' : ''} aria-hidden="true" />
        </button>
      </div>

      {worker.vehicle && (
        <div className="mx-4 border-t border-slate-100 pt-3 dark:border-slate-800">
          <VehicleSummaryLine vehicle={worker.vehicle} />
        </div>
      )}

      <div className="mx-4 flex items-center justify-between gap-3 border-t border-slate-100 py-3 text-xs dark:border-slate-800">
        <span className="min-w-0 truncate">
          <RatingLine profile={worker} />
        </span>
        {rate ? (
          <span className="shrink-0 text-slate-500 dark:text-slate-400">
            From <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">{rate}</span>
          </span>
        ) : (
          <span className="shrink-0 text-slate-500 dark:text-slate-400">Price on request</span>
        )}
      </div>

      <div className="mt-auto flex gap-2 px-4 pb-4">
        <button
          type="button"
          onClick={onRequestQuote}
          className="inline-flex min-h-10 flex-1 items-center justify-center rounded-xl bg-brand px-3 text-sm font-semibold text-white transition hover:opacity-90 active:scale-[0.98] cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
        >
          Request a quote
        </button>
        <button
          type="button"
          onClick={onChat}
          aria-label={`Message ${worker.fullName}`}
          title="Message"
          className="inline-flex min-h-10 w-11 items-center justify-center rounded-xl border border-slate-200 text-slate-600 transition hover:bg-slate-50 active:scale-[0.98] cursor-pointer dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <MessageSquare size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onOpen}
          aria-label={`View ${worker.fullName}'s profile and work`}
          title="Profile and work"
          className="inline-flex min-h-10 w-11 items-center justify-center rounded-xl border border-slate-200 text-slate-600 transition hover:bg-slate-50 active:scale-[0.98] cursor-pointer dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
    </article>
  );
}

export function WorkerCardSkeleton() {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900" aria-hidden="true">
      <div className="flex items-start gap-3">
        <div className="h-[52px] w-[52px] shrink-0 animate-pulse rounded-full bg-slate-100 dark:bg-slate-800" />
        <div className="flex-1 space-y-2 pt-1">
          <div className="h-3.5 w-2/5 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
          <div className="h-3 w-1/4 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
        </div>
      </div>
      <div className="mt-4 h-px bg-slate-100 dark:bg-slate-800" />
      <div className="mt-4 flex gap-2">
        <div className="h-10 flex-1 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
        <div className="h-10 w-11 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
        <div className="h-10 w-11 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
      </div>
    </div>
  );
}
