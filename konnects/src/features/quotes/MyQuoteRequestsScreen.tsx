import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { ArrowLeft, CheckCircle2, ClipboardList, ExternalLink, MessageCircle, Star } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { showcasePath } from '../../routes';
import { confirmJobDone, reopenJob } from '../jobs/jobService';
import { ReviewSheet } from '../jobs/ReviewSheet';
import { useMyReviewedBookings } from '../jobs/useMyReviewedBookings';
import type { ToastApi } from '../profile/useToast';
import { useBack, formatDate } from '../showcase/helpers';
import { friendlyError, friendlyLoadError } from '../showcase/portfolioService';
import { useProfiles } from '../showcase/useProfiles';
import { Avatar, EmptyState, ErrorPanel, pageClass, panel, primaryButton, secondaryButton } from '../showcase/ui';
import {
  customerActions, formatMoney, isOpen, quoteState, timeLeftLabel, TIMING_LABELS,
  type CustomerAction, type QuoteRequest,
} from './model';
import { acceptCounter, cancelRequest, declineCounter, repostRequest, subscribeMyQuoteRequests } from './quoteService';
import { QuoteStatusBadge } from './QuoteStatusBadge';
import { useNow } from './useNow';

interface Props {
  toast: ToastApi;
  onChat: (userId: string, name: string) => void;
}

const CONFIRM: Partial<Record<CustomerAction, string>> = {
  cancel: 'Cancel this request?',
  declineCounter: 'Turn down this price? The request will be cancelled.',
  repost: 'Post this job to the open job board? Any verified worker nearby can then take it.',
  confirmDone: 'Confirm the job is finished? You can then leave a review.',
  notFinished: "Tell the worker the job isn't finished yet? It goes back to in progress.",
};

/** The customer's Showcase quote requests and what they can do next. */
export function MyQuoteRequestsScreen({ toast, onChat }: Props) {
  const navigate = useNavigate();
  const back = useBack();
  const { user, isGuest, requireAccount } = useAuth();
  const uid = user && !user.isAnonymous ? user.uid : null;
  const now = useNow();
  const [requests, setRequests] = useState<QuoteRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showPast, setShowPast] = useState(false);
  const [reviewing, setReviewing] = useState<{ request: QuoteRequest; name: string } | null>(null);
  const reviewed = useMyReviewedBookings(uid);

  useEffect(() => {
    if (!uid) return;
    return subscribeMyQuoteRequests(
      uid,
      (list) => { setRequests(list); setError(null); },
      (err) => {
        console.error('[quotes] my requests failed', err);
        setError(friendlyLoadError(err, "We couldn't load your requests. Please try again."));
      },
    );
  }, [uid, attempt]);

  const workerIds = useMemo(() => (requests ?? []).map((r) => r.workerId ?? r.requestedWorkerId ?? '').filter(Boolean), [requests]);
  const { profiles } = useProfiles(workerIds);

  const [open, past] = useMemo(() => {
    const o: QuoteRequest[] = [];
    const p: QuoteRequest[] = [];
    for (const r of requests ?? []) {
      const state = quoteState(r, now);
      // A finished job the customer has not reviewed yet still needs them.
      const awaitingReview = state === 'completed' && r.workerId !== null && reviewed !== null && !reviewed.has(r.id);
      (isOpen(state) || awaitingReview ? o : p).push(r);
    }
    return [o, p];
  }, [requests, now, reviewed]);

  const run = async (request: QuoteRequest, action: CustomerAction, name: string) => {
    const question = CONFIRM[action];
    if (question && !window.confirm(question)) return;
    const who = request.workerId ?? request.requestedWorkerId;
    if (action === 'message') {
      if (who) onChat(who, name);
      return;
    }
    if (action === 'review') {
      setReviewing({ request, name });
      return;
    }
    setBusyId(request.id);
    try {
      if (action === 'cancel') { await cancelRequest(request.id); toast.success('Request cancelled.'); }
      if (action === 'repost') { await repostRequest(request.id); toast.success('Posted to the job board. Workers nearby can now take it.'); }
      if (action === 'acceptCounter') { await acceptCounter(request.id); toast.success(`You accepted ${name}'s price. Message them to arrange the job.`); }
      if (action === 'declineCounter') { await declineCounter(request.id); toast.success('Price turned down.'); }
      if (action === 'confirmDone') { await confirmJobDone(request.id); toast.success(`Thanks for confirming. How did ${name} do?`); setReviewing({ request: { ...request, status: 'completed' }, name }); }
      if (action === 'notFinished') { await reopenJob(request.id); toast.success(`${name} has been told it isn't finished yet.`); }
    } catch (err) {
      console.error('[quotes] action failed', action, err);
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
      <h1 className="mb-1 text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">My quote requests</h1>
      <p className="mb-5 text-sm text-slate-600 dark:text-slate-400">Quotes you asked for from workers in Showcase.</p>
    </>
  );

  if (isGuest || !uid) {
    return (
      <div className={pageClass}>
        {header}
        <EmptyState icon={<ClipboardList size={22} />} title="Sign in to see your requests">
          <button type="button" onClick={() => requireAccount()} className={`${primaryButton} mt-2`}>Sign in</button>
        </EmptyState>
      </div>
    );
  }

  const card = (r: QuoteRequest) => {
    const state = quoteState(r, now);
    const workerId = r.workerId ?? r.requestedWorkerId;
    const worker = workerId ? profiles.get(workerId) ?? null : null;
    const name = worker?.fullName ?? 'The worker';
    const actions = customerActions(state).filter((a) =>
      (a !== 'message' || workerId) && (a !== 'review' || (r.workerId !== null && reviewed !== null && !reviewed.has(r.id))));
    const busy = busyId === r.id;
    return (
      <li key={r.id} className={`${panel} space-y-3 p-4`}>
        <div className="flex items-start gap-3">
          {state === 'reposted' ? <span className="h-10 w-10 shrink-0 rounded-full bg-sky-100 dark:bg-sky-950" aria-hidden="true" /> : <Avatar profile={worker} size={40} />}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="truncate text-sm font-bold text-slate-900 dark:text-white">{state === 'reposted' ? 'Open job board' : name}</p>
              <QuoteStatusBadge state={state} />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {r.serviceType}{r.outcode ? ` · ${r.outcode}` : ''}{r.timing ? ` · ${TIMING_LABELS[r.timing]}` : ''}{formatDate(r.createdAt) ? ` · ${formatDate(r.createdAt)}` : ''}
            </p>
          </div>
        </div>
        <p className="line-clamp-3 whitespace-pre-line text-sm text-slate-700 dark:text-slate-300">{r.message}</p>

        {state === 'waiting' && <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">{name} has {timeLeftLabel(r.expiresAt, now).replace(' left', '')} to reply.</p>}
        {state === 'expired' && <p className="text-xs text-slate-600 dark:text-slate-400">{name} didn't reply in time. You can post the job to the open job board instead.</p>}
        {state === 'declined' && (
          <p className="text-xs text-slate-600 dark:text-slate-400">{name} can't take this job{r.declineReason ? `: “${r.declineReason}”` : '.'}</p>
        )}
        {state === 'countered' && r.price !== null && (
          <p className="rounded-xl bg-indigo-50 px-3 py-2 text-sm text-indigo-900 dark:bg-indigo-950/50 dark:text-indigo-200">
            {name} can do it for <strong>{formatMoney(r.price)}</strong>{r.estimatedTime ? `, ${r.estimatedTime}` : ''}.
          </p>
        )}
        {state === 'accepted' && (
          <p className="text-xs text-emerald-700 dark:text-emerald-300">
            {name} accepted{r.price !== null ? ` at ${formatMoney(r.price)}` : ''}{r.estimatedTime ? `, ${r.estimatedTime}` : ''}. Message them to arrange a time and share your address.
          </p>
        )}

        {state === 'done' && (
          <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
            {name} says the job is done. Is it finished?
          </p>
        )}
        {state === 'completed' && reviewed?.has(r.id) && (
          <p className="text-xs text-slate-600 dark:text-slate-400">Finished. Thanks for your review.</p>
        )}

        {(actions.length > 0 || r.sourceItemId) && (
          <div className="flex flex-wrap gap-2">
            {actions.includes('confirmDone') && (
              <button type="button" disabled={busy} onClick={() => void run(r, 'confirmDone', name)} className={primaryButton}>
                <CheckCircle2 size={16} aria-hidden="true" /> Yes, it's done
              </button>
            )}
            {actions.includes('notFinished') && (
              <button type="button" disabled={busy} onClick={() => void run(r, 'notFinished', name)} className={secondaryButton}>Not finished yet</button>
            )}
            {actions.includes('review') && (
              <button type="button" disabled={busy} onClick={() => void run(r, 'review', name)} className={primaryButton}>
                <Star size={16} aria-hidden="true" /> Review {name === 'The worker' ? 'the worker' : name}
              </button>
            )}
            {actions.includes('acceptCounter') && r.price !== null && (
              <button type="button" disabled={busy} onClick={() => void run(r, 'acceptCounter', name)} className={primaryButton}>Accept {formatMoney(r.price)}</button>
            )}
            {actions.includes('repost') && (
              <button type="button" disabled={busy} onClick={() => void run(r, 'repost', name)} className={primaryButton}>Post to job board</button>
            )}
            {actions.includes('message') && (
              <button type="button" disabled={busy} onClick={() => void run(r, 'message', name)} className={secondaryButton}>
                <MessageCircle size={16} aria-hidden="true" /> Message
              </button>
            )}
            {actions.includes('declineCounter') && (
              <button type="button" disabled={busy} onClick={() => void run(r, 'declineCounter', name)} className={secondaryButton}>No thanks</button>
            )}
            {actions.includes('cancel') && (
              <button type="button" disabled={busy} onClick={() => void run(r, 'cancel', name)} className={secondaryButton}>Cancel request</button>
            )}
            {r.sourceItemId && (
              <button type="button" onClick={() => navigate(showcasePath({ view: 'item', itemId: r.sourceItemId as string }))} className={secondaryButton}>
                <ExternalLink size={15} aria-hidden="true" /> See the work
              </button>
            )}
          </div>
        )}
      </li>
    );
  };

  return (
    <div className={pageClass}>
      {header}
      {error ? (
        <ErrorPanel message={error} onRetry={() => setAttempt((n) => n + 1)} />
      ) : requests === null ? (
        <div className="space-y-3" aria-busy="true">{[0, 1].map((i) => <div key={i} className={`${panel} h-32 animate-pulse`} />)}</div>
      ) : requests.length === 0 ? (
        <EmptyState icon={<ClipboardList size={22} />} title="No quote requests yet">
          <p>Find work you like in Showcase and tap “Request a quote”.</p>
          <button type="button" onClick={() => navigate(showcasePath({ view: 'browse' }))} className={`${secondaryButton} mt-4`}>See local work</button>
        </EmptyState>
      ) : (
        <div className="space-y-6">
          {open.length > 0 ? <ul className="space-y-3">{open.map(card)}</ul> : <p className="text-sm text-slate-600 dark:text-slate-400">No open requests.</p>}
          {reviewing && (
            <ReviewSheet
              job={{ id: reviewing.request.id, workerId: reviewing.request.workerId, serviceType: reviewing.request.serviceType }}
              workerName={reviewing.name}
              onClose={() => setReviewing(null)}
              onDone={() => { setReviewing(null); toast.success('Thanks. Your review is posted.'); }}
            />
          )}
          {past.length > 0 && (
            <section>
              <button type="button" onClick={() => setShowPast((v) => !v)} aria-expanded={showPast} className="mb-3 text-sm font-semibold text-indigo-600 hover:underline cursor-pointer dark:text-indigo-400">
                {showPast ? 'Hide' : 'Show'} past requests ({past.length})
              </button>
              {showPast && <ul className="space-y-3">{past.map(card)}</ul>}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
