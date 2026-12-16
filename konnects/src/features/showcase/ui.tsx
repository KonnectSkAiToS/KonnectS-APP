import type { ReactNode } from 'react';
import { BadgeCheck, ShieldCheck, Star, UserRound } from 'lucide-react';
import type { PublicProfile } from '../profile/publicProfile';

export const primaryButton =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white ' +
  'shadow-sm transition hover:bg-indigo-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ' +
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600';

export const secondaryButton =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold ' +
  'text-slate-700 shadow-sm transition hover:bg-slate-50 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ' +
  'dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 ' +
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600';

export const panel = 'rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900';

export const inputClass =
  'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 ' +
  'focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 ' +
  'dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

export const pageClass = 'mx-auto w-full max-w-md px-4 pb-28 pt-5 sm:px-6 md:max-w-2xl lg:max-w-5xl lg:px-8 lg:pb-12 xl:max-w-6xl';

export function Avatar({ profile, size = 36 }: { profile: Pick<PublicProfile, 'avatarUrl' | 'fullName'> | null; size?: number }) {
  if (profile?.avatarUrl) {
    return (
      <img
        src={profile.avatarUrl}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        referrerPolicy="no-referrer"
        className="shrink-0 rounded-full bg-slate-100 object-cover"
        style={{ width: size, height: size }}
      />
    );
  }
  const initial = profile?.fullName?.trim()[0]?.toUpperCase();
  return (
    <span
      aria-hidden="true"
      className="flex shrink-0 items-center justify-center rounded-full bg-indigo-100 font-bold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"
      style={{ width: size, height: size, fontSize: size * 0.42 }}
    >
      {initial ?? <UserRound size={size * 0.5} />}
    </span>
  );
}

export function VerifiedTick({ label = true }: { label?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400" title="ID verified by KonnectS">
      <BadgeCheck size={14} aria-hidden="true" />
      {label ? 'Verified' : <span className="sr-only">Verified</span>}
    </span>
  );
}

/**
 * "Verified job": a KonnectS booking its customer confirmed was done, shown
 * with that customer's approval. Different from VerifiedTick, which is about
 * the worker's ID.
 */
export function VerifiedJobBadge({ compact = false }: { compact?: boolean }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-600 font-bold text-white ${compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'}`}
      title="A KonnectS booking. The customer confirmed the job was done and approved these photos."
    >
      <ShieldCheck size={compact ? 12 : 14} aria-hidden="true" /> Verified job
    </span>
  );
}

/** Read-only stars, with the number for screen readers. */
export function Stars({ rating, size = 14 }: { rating: number; size?: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" role="img" aria-label={`${rating} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} size={size} aria-hidden="true" className={n <= rating ? 'fill-amber-400 text-amber-400' : 'text-slate-300 dark:text-slate-600'} />
      ))}
    </span>
  );
}

/** Shows a rating only when there are real reviews behind it. */
export function RatingLine({ profile }: { profile: Pick<PublicProfile, 'rating' | 'reviewCount'> }) {
  if (profile.reviewCount <= 0) return <span className="text-xs text-slate-500 dark:text-slate-400">No reviews yet</span>;
  return (
    <span className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300">
      <Star size={13} className="fill-amber-400 text-amber-400" aria-hidden="true" />
      <span className="font-semibold">{profile.rating.toFixed(1)}</span>
      <span className="text-slate-500 dark:text-slate-400">({profile.reviewCount} {profile.reviewCount === 1 ? 'review' : 'reviews'})</span>
    </span>
  );
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className={`${panel} flex flex-col items-center gap-3 px-6 py-12 text-center`}>
      <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-300">{icon}</span>
      <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">{title}</h3>
      {children && <div className="max-w-sm text-sm text-slate-600 dark:text-slate-400">{children}</div>}
    </div>
  );
}

export function ErrorPanel({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-6 py-8 text-center dark:border-rose-900 dark:bg-rose-950/40">
      <p className="text-sm font-semibold text-rose-800 dark:text-rose-200">{message}</p>
      {onRetry && <button type="button" onClick={onRetry} className={secondaryButton}>Try again</button>}
    </div>
  );
}

export function CardSkeleton() {
  return (
    <div className={`${panel} overflow-hidden`} aria-hidden="true">
      <div className="aspect-[4/3] animate-pulse bg-slate-100 dark:bg-slate-800" />
      <div className="space-y-2 p-3">
        <div className="h-4 w-3/4 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
        <div className="h-3 w-1/2 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
      </div>
    </div>
  );
}

export const gridClass = 'grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4';
