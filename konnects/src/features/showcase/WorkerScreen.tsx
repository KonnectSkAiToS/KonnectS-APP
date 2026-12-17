import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { ArrowLeft, Bookmark, BookmarkCheck, ClipboardList, ImageOff, MessageCircle } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { showcasePath } from '../../routes';
import { useBack } from './helpers';
import { ItemCard } from './ItemCard';
import type { PortfolioItem } from './model';
import { friendlyLoadError, listWorkerItems } from './portfolioService';
import { useAsyncResource } from './useAsyncResource';
import { useProfiles } from './useProfiles';
import type { useSavedWorkers } from './useSavedWorkers';
import { Avatar, CardSkeleton, EmptyState, ErrorPanel, gridClass, pageClass, panel, primaryButton, RatingLine, secondaryButton, VerifiedTick } from './ui';

interface Props {
  workerId: string;
  saved: ReturnType<typeof useSavedWorkers>;
  onChat: (workerId: string, name: string) => void;
  onRequestQuote: (workerId: string, itemId: string | null) => void;
}

/** A worker's public portfolio: their safe public profile plus every live item. */
export function WorkerScreen({ workerId, saved, onChat, onRequestQuote }: Props) {
  const navigate = useNavigate();
  const back = useBack();
  const { user } = useAuth();
  const { data, error: loadError, reload } = useAsyncResource(workerId, () => listWorkerItems(workerId));
  useEffect(() => { if (loadError) console.error('[showcase] worker portfolio failed', loadError); }, [loadError]);
  const items: PortfolioItem[] | null = data ?? null;
  const error = loadError ? friendlyLoadError(loadError, "We couldn't load this portfolio. Please try again.") : null;
  const { profiles, loading: profileLoading } = useProfiles([workerId]);
  const worker = profiles.get(workerId) ?? null;
  const isSelf = Boolean(user && !user.isAnonymous && user.uid === workerId);

  const name = worker?.fullName ?? (profileLoading ? '' : 'KonnectS worker');

  return (
    <div className={pageClass}>
      <button type="button" onClick={back} className="mb-4 inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-slate-900 cursor-pointer dark:text-slate-300 dark:hover:text-white">
        <ArrowLeft size={16} aria-hidden="true" /> Back
      </button>

      <section className={`${panel} mb-6 flex flex-col gap-4 p-5 sm:flex-row sm:items-center`}>
        <Avatar profile={worker} size={64} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-extrabold text-slate-900 dark:text-white">{name || ' '}</h1>
          {worker?.workerType && <p className="text-sm capitalize text-slate-500 dark:text-slate-400">{worker.workerType}</p>}
          {worker && (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
              {worker.verified && <VerifiedTick />}
              <RatingLine profile={worker} />
              {worker.hourlyRate && <span className="text-xs text-slate-600 dark:text-slate-300">£{worker.hourlyRate}/hour</span>}
            </div>
          )}
        </div>
        {isSelf ? (
          <button type="button" onClick={() => navigate(showcasePath({ view: 'mine' }))} className={secondaryButton}>Manage my portfolio</button>
        ) : (
          <div className="flex flex-wrap gap-2">
            {worker?.isWorker !== false && (
              <button type="button" onClick={() => onRequestQuote(workerId, null)} className={primaryButton}>
                <ClipboardList size={16} aria-hidden="true" /> Request a quote
              </button>
            )}
            <button type="button" onClick={() => onChat(workerId, worker?.fullName ?? 'Worker')} className={secondaryButton}>
              <MessageCircle size={16} aria-hidden="true" /> Message
            </button>
            <button type="button" onClick={() => void saved.toggle(workerId)} aria-pressed={saved.isSaved(workerId)} className={secondaryButton}>
              {saved.isSaved(workerId)
                ? <><BookmarkCheck size={16} aria-hidden="true" className="text-indigo-600" /> Saved</>
                : <><Bookmark size={16} aria-hidden="true" /> Save</>}
            </button>
          </div>
        )}
      </section>

      <h2 className="mb-3 text-base font-bold text-slate-900 dark:text-white">Portfolio</h2>
      {error ? (
        <ErrorPanel message={error} onRetry={reload} />
      ) : items === null ? (
        <div className={gridClass} aria-busy="true">{Array.from({ length: 4 }, (_, i) => <CardSkeleton key={i} />)}</div>
      ) : items.length === 0 ? (
        <EmptyState icon={<ImageOff size={22} />} title="No work posted yet" />
      ) : (
        <ul className={gridClass}>
          {items.map((item) => (
            <li key={item.id} className="flex">
              <ItemCard item={item} worker={worker} showWorker={false} onOpen={() => navigate(showcasePath({ view: 'item', itemId: item.id }))} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
