import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { BriefcaseBusiness, ImagePlus } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { showcasePath } from '../../routes';
import { useToast } from '../profile/useToast';
import { formatMoney } from '../quotes/model';
import { AddWorkSheet } from '../showcase/AddWorkSheet';
import { formatDate } from '../showcase/helpers';
import { isVerifiedJob, statusNote, type PortfolioItem } from '../showcase/model';
import { friendlyLoadError, listMyItems } from '../showcase/portfolioService';
import { useAsyncResource } from '../showcase/useAsyncResource';
import { useProfiles } from '../showcase/useProfiles';
import { Avatar, EmptyState, ErrorPanel, panel, secondaryButton, Stars, VerifiedJobBadge } from '../showcase/ui';
import type { Job, JobReview } from './model';
import { listWorkerCompletedJobs, listWorkerJobReviews } from './jobService';

interface Loaded {
  jobs: Job[];
  items: Map<string, PortfolioItem>;
  reviews: Map<string, JobReview>;
}

/**
 * The worker's completed jobs (confirmed by the customer), with the review
 * each customer left and a way to add photos of the job to the portfolio.
 */
export function CompletedJobsPanel() {
  const navigate = useNavigate();
  const { user, requireWorkerMode } = useAuth();
  const uid = user && !user.isAnonymous ? user.uid : null;
  const { toast, ToastHost } = useToast();
  const { data, error: loadError, reload } = useAsyncResource<Loaded>(uid, async () => {
    const [jobs, mine, reviews] = await Promise.all([
      listWorkerCompletedJobs(uid as string),
      listMyItems(uid as string),
      listWorkerJobReviews(uid as string),
    ]);
    return { jobs, items: new Map(mine.map((i) => [i.id, i])), reviews };
  });
  useEffect(() => { if (loadError) console.error('[jobs] completed jobs failed', loadError); }, [loadError]);
  const jobs = useMemo(() => data?.jobs ?? [], [data]);
  const { profiles } = useProfiles(jobs.map((j) => j.customerId));
  const [adding, setAdding] = useState<Job | null>(null);

  if (!uid) return null;
  if (loadError) return <ErrorPanel message={friendlyLoadError(loadError, "We couldn't load your completed jobs. Please try again.")} onRetry={reload} />;
  if (!data) {
    return <div className="space-y-3" aria-busy="true">{[0, 1].map((i) => <div key={i} className={`${panel} h-28 animate-pulse`} />)}</div>;
  }
  if (jobs.length === 0) {
    return (
      <EmptyState icon={<BriefcaseBusiness size={22} />} title="No completed jobs yet">
        <p>When you mark a job done and the customer confirms it, it appears here. You can then add photos of it to your portfolio as a Verified job.</p>
      </EmptyState>
    );
  }

  return (
    <div>
      {ToastHost}
      <ul className="space-y-3">
        {jobs.map((job) => {
          const customer = profiles.get(job.customerId) ?? null;
          const item = data.items.get(job.id) ?? null;
          const review = data.reviews.get(job.id) ?? null;
          const note = item ? statusNote(item, 'worker') : null;
          return (
            <li key={job.id} className={`${panel} space-y-3 p-4`}>
              <div className="flex items-start gap-3">
                <Avatar profile={customer} size={40} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold capitalize text-slate-900 dark:text-white">{job.serviceType}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {customer?.fullName ?? 'Customer'}{formatDate(job.completedAt ?? job.createdAt) ? ` · ${formatDate(job.completedAt ?? job.createdAt)}` : ''}
                  </p>
                </div>
                {job.price !== null && <p className="shrink-0 text-sm font-bold text-slate-900 dark:text-white">{formatMoney(job.price)}</p>}
              </div>

              {review ? (
                <div className="rounded-xl bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
                  <Stars rating={review.rating} />
                  {review.comment && <p className="mt-1 line-clamp-3 text-sm text-slate-700 dark:text-slate-300">“{review.comment}”</p>}
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">No review yet.</p>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {item && isVerifiedJob(item) ? (
                  <button type="button" onClick={() => navigate(showcasePath({ view: 'item', itemId: item.id }))} className="cursor-pointer border-none bg-transparent p-0">
                    <VerifiedJobBadge />
                  </button>
                ) : item ? (
                  <button type="button" onClick={() => navigate(showcasePath({ view: 'mine' }))} className="text-left text-xs font-semibold text-amber-800 hover:underline cursor-pointer dark:text-amber-300">
                    {note}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => { if (requireWorkerMode('post')) setAdding(job); }}
                    className={secondaryButton}
                  >
                    <ImagePlus size={16} aria-hidden="true" /> Add photos to portfolio
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {adding && (
        <AddWorkSheet
          linkedJob={adding}
          onClose={() => setAdding(null)}
          onSaved={(message) => {
            setAdding(null);
            toast.success(message);
            reload();
          }}
        />
      )}
    </div>
  );
}
