import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { CheckCircle2, Images, Star } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { showcasePath } from '../../routes';
import { useToast } from '../profile/useToast';
import type { PortfolioItem } from '../showcase/model';
import { friendlyError, subscribeItemsAwaitingMyApproval } from '../showcase/portfolioService';
import { useProfiles } from '../showcase/useProfiles';
import { Avatar, panel, primaryButton, secondaryButton } from '../showcase/ui';
import { needsReview, parseJob, type Job } from './model';
import { confirmJobDone, reopenJob } from './jobService';
import { ReviewSheet } from './ReviewSheet';
import { useMyReviewedBookings } from './useMyReviewedBookings';

interface Props {
  /** The customer's bookings, as Home already loads them. */
  bookings: ReadonlyArray<{ id: string }>;
}

/**
 * "Needs your attention" on Home: jobs a worker marked done (confirm them),
 * confirmed jobs not reviewed yet, and job photos waiting for approval.
 * Renders nothing when there is nothing to do.
 */
export function CustomerJobPrompts({ bookings }: Props) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const uid = user && !user.isAnonymous ? user.uid : null;
  const { toast, ToastHost } = useToast();
  const reviewed = useMyReviewedBookings(uid);
  const [photoState, setPhotoState] = useState<{ uid: string; items: PortfolioItem[] } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<Job | null>(null);
  // The review window is measured in days, so the time the screen opened is precise enough.
  const [now] = useState(() => new Date());

  useEffect(() => {
    if (!uid) return;
    return subscribeItemsAwaitingMyApproval(uid, (items) => setPhotoState({ uid, items }), (err) => console.warn('[jobs] job photos failed', err));
  }, [uid]);

  const jobs = useMemo(
    () => bookings.map((b) => parseJob(b.id, b)).filter((j): j is Job => j !== null && j.customerId === uid),
    [bookings, uid],
  );
  const toConfirm = jobs.filter((j) => j.status === 'work_done');
  const toReview = reviewed ? jobs.filter((j) => needsReview(j, reviewed, now)) : [];
  const photos = photoState && photoState.uid === uid ? photoState.items : [];
  const { profiles } = useProfiles([...jobs.map((j) => j.workerId ?? ''), ...photos.map((p) => p.workerId)]);
  const nameOf = (workerId: string | null) => (workerId ? profiles.get(workerId)?.fullName : null) ?? 'Your worker';

  if (!uid || (toConfirm.length === 0 && toReview.length === 0 && photos.length === 0)) return ToastHost;

  const answer = async (job: Job, finished: boolean) => {
    const name = nameOf(job.workerId);
    if (finished && !window.confirm(`Confirm ${name} finished “${job.serviceType}”? You can then leave a review.`)) return;
    setBusyId(job.id);
    try {
      if (finished) {
        await confirmJobDone(job.id);
        toast.success(`Thanks for confirming. How did ${name} do?`);
        setReviewing({ ...job, status: 'completed' });
      } else {
        await reopenJob(job.id);
        toast.success(`${name} has been told it isn't finished yet.`);
      }
    } catch (err) {
      console.error('[jobs] confirm failed', err);
      toast.error(friendlyError(err, 'That did not work. Please try again.'));
    } finally {
      setBusyId(null);
    }
  };

  const row = (key: string, workerId: string | null, text: string, actions: ReactNode) => (
    <li key={key} className={`${panel} flex flex-col gap-3 p-4 sm:flex-row sm:items-center`}>
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <Avatar profile={workerId ? profiles.get(workerId) ?? null : null} size={40} />
        <p className="min-w-0 text-sm text-slate-700 dark:text-slate-300">{text}</p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>
    </li>
  );

  return (
    <section aria-labelledby="needs-attention-title">
      {ToastHost}
      <h2 id="needs-attention-title" className="mb-3 text-base font-semibold text-slate-900 dark:text-white">Needs your attention</h2>
      <ul className="space-y-3">
        {toConfirm.map((job) => row(job.id, job.workerId, `${nameOf(job.workerId)} says “${job.serviceType}” is done. Is it finished?`, (
          <>
            <button type="button" disabled={busyId === job.id} onClick={() => void answer(job, true)} className={primaryButton}>
              <CheckCircle2 size={16} aria-hidden="true" /> Yes, it's done
            </button>
            <button type="button" disabled={busyId === job.id} onClick={() => void answer(job, false)} className={secondaryButton}>Not yet</button>
          </>
        )))}
        {toReview.map((job) => row(`r-${job.id}`, job.workerId, `How did ${nameOf(job.workerId)} do with “${job.serviceType}”?`, (
          <button type="button" onClick={() => setReviewing(job)} className={primaryButton}>
            <Star size={16} aria-hidden="true" /> Leave a review
          </button>
        )))}
        {photos.length > 0 && row('photos', photos[0].workerId,
          photos.length === 1
            ? `${nameOf(photos[0].workerId)} would like to show photos of your job. Nothing is published without your approval.`
            : `Photos of ${photos.length} of your jobs are waiting for your approval. Nothing is published without it.`,
          (
            <button type="button" onClick={() => navigate(showcasePath({ view: 'job-photos' }))} className={primaryButton}>
              <Images size={16} aria-hidden="true" /> Review photos
            </button>
          ),
        )}
      </ul>

      {reviewing && (
        <ReviewSheet
          job={reviewing}
          workerName={nameOf(reviewing.workerId)}
          onClose={() => setReviewing(null)}
          onDone={() => { setReviewing(null); toast.success('Thanks. Your review is posted.'); }}
        />
      )}
    </section>
  );
}
