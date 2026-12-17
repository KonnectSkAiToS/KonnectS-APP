import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { ArrowLeft, Eye, ImageOff, ShieldCheck, Trash2 } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { showcasePath } from '../../routes';
import type { ToastApi } from '../profile/useToast';
import { BeforeAfterSlider } from './BeforeAfterSlider';
import { formatDate, useBack } from './helpers';
import { coverPhoto, statusNote, type PortfolioItem } from './model';
import { decideOnJobItem, friendlyError, friendlyLoadError, listItemsAboutMyJobs, type CustomerDecision } from './portfolioService';
import { TRADE_LABELS } from './trades';
import { useAsyncResource } from './useAsyncResource';
import { useProfiles } from './useProfiles';
import { Avatar, EmptyState, ErrorPanel, pageClass, panel, primaryButton, secondaryButton } from './ui';

interface Props {
  toast: ToastApi;
}

const CONFIRM: Record<CustomerDecision, (worker: string) => string> = {
  approve: (w) => `Publish these photos? Anyone browsing Showcase will see them on ${w}'s portfolio, with the area but never your name or address.`,
  decline: () => "Don't publish these photos? They will be deleted and no one else will see them.",
  remove: () => 'Remove these photos from Showcase? They will be deleted. This cannot be undone.',
};

const DONE: Record<CustomerDecision, string> = {
  approve: 'Published. Thanks for helping local customers choose.',
  decline: "Not published. The photos are being deleted.",
  remove: 'Removed. The photos are being deleted.',
};

const NEXT_STATUS = { approve: 'live', decline: 'declined_by_customer', remove: 'removed_by_customer' } as const;

/**
 * /showcase/job-photos: photos a worker posted of the signed-in customer's
 * jobs. Nothing goes live without the customer's approval here, and they can
 * remove approved photos at any time (docs/SHOWCASE_SPEC.md, phase 3).
 */
export function JobPhotosScreen({ toast }: Props) {
  const navigate = useNavigate();
  const back = useBack();
  const { user, isGuest, requireAccount } = useAuth();
  const uid = user && !user.isAnonymous ? user.uid : null;
  const { data, error: loadError, reload, mutate } = useAsyncResource(uid, () => listItemsAboutMyJobs(uid as string));
  useEffect(() => { if (loadError) console.error('[showcase] job photos failed', loadError); }, [loadError]);
  const items = useMemo(() => data ?? [], [data]);
  const { profiles } = useProfiles(items.map((i) => i.workerId));
  const [busyId, setBusyId] = useState<string | null>(null);

  const [waiting, live, past] = useMemo(() => [
    items.filter((i) => i.status === 'pending_consent'),
    items.filter((i) => i.status === 'live'),
    items.filter((i) => i.status !== 'pending_consent' && i.status !== 'live'),
  ], [items]);

  const decide = async (item: PortfolioItem, decision: CustomerDecision, workerName: string) => {
    if (!window.confirm(CONFIRM[decision](workerName))) return;
    setBusyId(item.id);
    try {
      await decideOnJobItem(item.id, decision);
      mutate((cur) => cur.map((i) => (i.id === item.id ? { ...i, status: NEXT_STATUS[decision] } : i)));
      toast.success(DONE[decision]);
    } catch (err) {
      console.error('[showcase] decision failed', decision, err);
      toast.error(friendlyError(err, 'That did not work. Please try again.'));
    } finally {
      setBusyId(null);
    }
  };

  const header = (
    <>
      <button type="button" onClick={back} className="mb-4 inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-slate-900 cursor-pointer dark:text-slate-300 dark:hover:text-white">
        <ArrowLeft size={16} aria-hidden="true" /> Back
      </button>
      <h1 className="mb-1 text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">Photos of your jobs</h1>
      <p className="mb-5 text-sm text-slate-600 dark:text-slate-400">
        Workers can ask to show photos of jobs they did for you. Nothing is published without your approval, and you can remove it any time.
      </p>
    </>
  );

  if (isGuest || !uid) {
    return (
      <div className={pageClass}>
        {header}
        <EmptyState icon={<ShieldCheck size={22} />} title="Sign in to see photos of your jobs">
          <button type="button" onClick={() => requireAccount()} className={`${primaryButton} mt-2`}>Sign in</button>
        </EmptyState>
      </div>
    );
  }

  const workerOf = (item: PortfolioItem) => profiles.get(item.workerId) ?? null;

  const waitingCard = (item: PortfolioItem) => {
    const worker = workerOf(item);
    const name = worker?.fullName ?? 'Your worker';
    const busy = busyId === item.id;
    return (
      <li key={item.id} className={`${panel} space-y-4 p-4`}>
        <div className="flex items-center gap-3">
          <Avatar profile={worker} size={40} />
          <p className="min-w-0 text-sm text-slate-700 dark:text-slate-300">
            <strong className="text-slate-900 dark:text-white">{name}</strong> would like to show these photos of your job on their portfolio.
          </p>
        </div>
        {item.before && item.after && <BeforeAfterSlider before={item.before} after={item.after} title={item.title} />}
        {item.photos.length > 0 && (
          <div className="grid grid-cols-3 gap-2">
            {item.photos.map((p, i) => (
              <img key={p.path} src={p.url} alt={`${item.title}, photo ${i + 1}`} loading="lazy" className="aspect-square w-full rounded-xl bg-slate-100 object-cover dark:bg-slate-800" />
            ))}
          </div>
        )}
        <div>
          <span className="text-xs font-bold uppercase tracking-wide text-indigo-600 dark:text-indigo-400">{TRADE_LABELS[item.trade]}</span>
          <p className="text-base font-bold text-slate-900 dark:text-white">{item.title}</p>
          {item.caption && <p className="mt-1 whitespace-pre-line text-sm text-slate-700 dark:text-slate-300">{item.caption}</p>}
        </div>
        <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
          If you approve, anyone browsing Showcase sees these photos, the text above and the area “{item.area}”, with a Verified job badge. Never your name or address. If you review {name}, your review and first name are shown with it.
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => void decide(item, 'approve', name)} className={primaryButton}>Approve and publish</button>
          <button type="button" disabled={busy} onClick={() => void decide(item, 'decline', name)} className={secondaryButton}>Don't publish</button>
        </div>
      </li>
    );
  };

  const liveRow = (item: PortfolioItem) => {
    const worker = workerOf(item);
    const cover = coverPhoto(item);
    const busy = busyId === item.id;
    return (
      <li key={item.id} className={`${panel} flex flex-wrap items-center gap-3 p-3`}>
        <div className="h-16 w-20 shrink-0 overflow-hidden rounded-lg bg-slate-100 dark:bg-slate-800">
          {cover && <img src={cover.url} alt="" loading="lazy" className="h-full w-full object-cover" />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-slate-900 dark:text-white">{item.title}</p>
          <p className="truncate text-xs text-slate-500 dark:text-slate-400">{worker?.fullName ?? 'Worker'}{formatDate(item.createdAt) ? ` · ${formatDate(item.createdAt)}` : ''}</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => navigate(showcasePath({ view: 'item', itemId: item.id }))} className={`${secondaryButton} !min-h-9 !px-3 text-xs`}>
            <Eye size={14} aria-hidden="true" /> View
          </button>
          <button type="button" disabled={busy} onClick={() => void decide(item, 'remove', worker?.fullName ?? 'the worker')} className={`${secondaryButton} !min-h-9 !px-3 text-xs`}>
            <Trash2 size={14} aria-hidden="true" /> Remove
          </button>
        </div>
      </li>
    );
  };

  return (
    <div className={pageClass}>
      {header}
      {loadError ? (
        <ErrorPanel message={friendlyLoadError(loadError, "We couldn't load these photos. Please try again.")} onRetry={reload} />
      ) : data === undefined ? (
        <div className="space-y-3" aria-busy="true">{[0, 1].map((i) => <div key={i} className={`${panel} h-40 animate-pulse`} />)}</div>
      ) : items.length === 0 ? (
        <EmptyState icon={<ImageOff size={22} />} title="Nothing here yet">
          <p>When a worker asks to show photos of a job they did for you, you'll approve them here.</p>
        </EmptyState>
      ) : (
        <div className="space-y-8">
          {waiting.length > 0 && (
            <section aria-labelledby="jp-waiting">
              <h2 id="jp-waiting" className="mb-3 text-base font-bold text-slate-900 dark:text-white">Waiting for you ({waiting.length})</h2>
              <ul className="space-y-4">{waiting.map(waitingCard)}</ul>
            </section>
          )}
          {live.length > 0 && (
            <section aria-labelledby="jp-live">
              <h2 id="jp-live" className="mb-3 text-base font-bold text-slate-900 dark:text-white">Published</h2>
              <ul className="space-y-3">{live.map(liveRow)}</ul>
            </section>
          )}
          {past.length > 0 && (
            <section aria-labelledby="jp-past">
              <h2 id="jp-past" className="mb-3 text-base font-bold text-slate-900 dark:text-white">Not published</h2>
              <ul className="space-y-2">
                {past.map((item) => (
                  <li key={item.id} className="text-sm text-slate-600 dark:text-slate-400">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">{item.title}</span> · {statusNote(item, 'customer')}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
