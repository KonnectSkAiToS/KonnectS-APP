import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Hourglass, MessageCircle } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../profile/useToast';
import { formatMoney } from '../quotes/model';
import { formatDate } from '../showcase/helpers';
import { friendlyError } from '../showcase/portfolioService';
import { useProfiles } from '../showcase/useProfiles';
import { Avatar, panel, primaryButton, secondaryButton } from '../showcase/ui';
import type { Job } from './model';
import { markJobDone, reopenJob, subscribeWorkerActiveJobs } from './jobService';

interface Props {
  onChat: (userId: string, name: string) => void;
}

/**
 * The worker's jobs in progress, at the top of the worker dashboard. "Mark
 * job done" asks the customer to confirm; only their confirmation completes
 * the job, which unlocks their review and "Verified job" photos.
 */
export function WorkerJobsPanel({ onChat }: Props) {
  const { user } = useAuth();
  const uid = user && !user.isAnonymous ? user.uid : null;
  const { toast, ToastHost } = useToast();
  const [state, setState] = useState<{ uid: string; jobs: Job[] } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!uid) return;
    return subscribeWorkerActiveJobs(
      uid,
      (jobs) => setState({ uid, jobs }),
      (err) => console.error('[jobs] active jobs failed', err),
    );
  }, [uid]);

  const jobs = useMemo(() => (state && state.uid === uid ? state.jobs : []), [state, uid]);
  const { profiles } = useProfiles(jobs.map((j) => j.customerId));

  if (!uid || jobs.length === 0) return ToastHost;

  const run = async (job: Job, action: 'done' | 'reopen', customerName: string) => {
    if (action === 'done' && !window.confirm(`Mark “${job.serviceType}” as done? ${customerName} will be asked to confirm.`)) return;
    setBusyId(job.id);
    try {
      if (action === 'done') {
        await markJobDone(job.id);
        toast.success(`Marked as done. ${customerName} has been asked to confirm.`);
      } else {
        await reopenJob(job.id);
        toast.success('Moved back to in progress.');
      }
    } catch (err) {
      console.error('[jobs] update failed', action, err);
      toast.error(friendlyError(err, 'That did not work. Please try again.'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="mb-8" aria-labelledby="worker-jobs-title">
      {ToastHost}
      <div className="mb-3 flex items-center justify-between">
        <h3 id="worker-jobs-title" className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">Your jobs</h3>
        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">{jobs.length} in progress</span>
      </div>
      <ul className="space-y-3">
        {jobs.map((job) => {
          const customer = profiles.get(job.customerId) ?? null;
          const name = customer?.fullName ?? 'The customer';
          const busy = busyId === job.id;
          const waiting = job.status === 'work_done';
          return (
            <li key={job.id} className={`${panel} space-y-3 p-4`}>
              <div className="flex items-start gap-3">
                <Avatar profile={customer} size={40} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold capitalize text-slate-900 dark:text-white">{job.serviceType}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {name}{job.price !== null ? ` · ${formatMoney(job.price)}` : ''}{formatDate(job.createdAt) ? ` · ${formatDate(job.createdAt)}` : ''}
                  </p>
                </div>
              </div>
              {job.description && <p className="line-clamp-2 text-sm text-slate-700 dark:text-slate-300">{job.description}</p>}
              {waiting ? (
                <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                  <Hourglass size={14} aria-hidden="true" /> Waiting for {name === 'The customer' ? 'the customer' : name} to confirm it's done.
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {waiting ? (
                  <button type="button" disabled={busy} onClick={() => void run(job, 'reopen', name)} className={secondaryButton}>Not finished yet</button>
                ) : (
                  <button type="button" disabled={busy} onClick={() => void run(job, 'done', name)} className={primaryButton}>
                    <CheckCircle2 size={16} aria-hidden="true" /> Mark job done
                  </button>
                )}
                <button type="button" onClick={() => onChat(job.customerId, name)} className={secondaryButton}>
                  <MessageCircle size={16} aria-hidden="true" /> Message
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
