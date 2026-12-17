import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Clock3, ExternalLink, Inbox, MapPin, MessageCircle } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { showcasePath } from '../../routes';
import { useToast } from '../profile/useToast';
import { Field } from '../showcase/Field';
import { friendlyError } from '../showcase/portfolioService';
import { useProfiles } from '../showcase/useProfiles';
import { Avatar, inputClass, panel, primaryButton, secondaryButton } from '../showcase/ui';
import {
  COUNTER_TIME_MAX, DECLINE_REASON_MAX, formatMoney, parseMoney, BUDGET_MAX, quoteState, timeLeftLabel, TIMING_LABELS,
  type QuoteRequest,
} from './model';
import { acceptRequest, counterRequest, declineRequest, subscribeIncomingRequests } from './quoteService';
import { useNow } from './useNow';

type Mode = { id: string; kind: 'accept' | 'counter' | 'decline' } | null;

interface Props {
  onChat: (userId: string, name: string) => void;
}

/** Quote requests customers sent to this worker from Showcase. Shown at the top of the worker's job requests. */
export function IncomingQuotesPanel({ onChat }: Props) {
  const navigate = useNavigate();
  const { user, requireWorkerMode } = useAuth();
  const uid = user && !user.isAnonymous ? user.uid : null;
  const { toast, ToastHost } = useToast();
  const now = useNow();
  const [requests, setRequests] = useState<QuoteRequest[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [mode, setMode] = useState<Mode>(null);
  const [busy, setBusy] = useState(false);
  const [price, setPrice] = useState('');
  const [time, setTime] = useState('');
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const ids = { price: useId(), time: useId(), reason: useId() };

  useEffect(() => {
    if (!uid) return;
    return subscribeIncomingRequests(
      uid,
      (list) => { setRequests(list); setLoadError(false); },
      (err) => { console.error('[quotes] incoming requests failed', err); setLoadError(true); },
    );
  }, [uid]);

  const customerIds = useMemo(() => requests.map((r) => r.customerId), [requests]);
  const { profiles } = useProfiles(customerIds);

  // Expired requests stay in the database until the customer acts; the worker no longer can.
  const visible = requests.filter((r) => r.status === 'negotiating' || quoteState(r, now) === 'waiting');
  if (!uid || (visible.length === 0 && !loadError)) return ToastHost;

  const openMode = (id: string, kind: 'accept' | 'counter' | 'decline') => {
    if (kind !== 'decline' && !requireWorkerMode('service')) return;
    setMode({ id, kind });
    setPrice('');
    setTime('');
    setReason('');
    setFormError(null);
  };

  const submit = async (e: FormEvent, r: QuoteRequest, name: string) => {
    e.preventDefault();
    if (!mode || busy) return;
    setFormError(null);
    if (time.trim().length > COUNTER_TIME_MAX) { setFormError(`Keep this under ${COUNTER_TIME_MAX} characters.`); return; }
    let amount = 0;
    if (mode.kind === 'counter') {
      const parsed = parseMoney(price);
      if (parsed === null || Number.isNaN(parsed) || parsed <= 0 || parsed > BUDGET_MAX) { setFormError('Enter your price in pounds, like 150.'); return; }
      amount = parsed;
    }
    setBusy(true);
    try {
      if (mode.kind === 'accept') {
        await acceptRequest(r.id, uid, time);
        toast.success(`Accepted. Message ${name} to arrange the job.`);
      } else if (mode.kind === 'counter') {
        await counterRequest(r.id, uid, amount, time);
        toast.success(`Price sent. ${name} can accept it from their requests.`);
      } else {
        await declineRequest(r.id, reason.slice(0, DECLINE_REASON_MAX));
        toast.success(`Declined. ${name} can post the job to the job board instead.`);
      }
      setMode(null);
    } catch (err) {
      console.error('[quotes] worker action failed', err);
      setFormError(friendlyError(err, 'That did not work. The request may have expired or been cancelled.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mb-10" aria-labelledby="quote-requests-title">
      {ToastHost}
      <div className="mb-4 flex items-center justify-between">
        <h3 id="quote-requests-title" className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">Quote requests for you</h3>
        {visible.length > 0 && <span className="rounded-full bg-indigo-600 px-2.5 py-0.5 text-xs font-bold text-white">{visible.length}</span>}
      </div>
      {loadError && <p role="alert" className="mb-3 text-sm text-rose-600 dark:text-rose-400">Couldn't load your quote requests. They will appear when the connection is back.</p>}
      <ul className="space-y-4">
        {visible.map((r) => {
          const customer = profiles.get(r.customerId) ?? null;
          const name = customer?.fullName ?? 'The customer';
          const countered = r.status === 'negotiating';
          const active = mode?.id === r.id ? mode : null;
          return (
            <li key={r.id} className={`${panel} space-y-3 p-4`}>
              <div className="flex items-start gap-3">
                <Avatar profile={customer} size={40} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-slate-900 dark:text-white">{name}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{r.serviceType}</p>
                </div>
                {!countered && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                    <Clock3 size={12} aria-hidden="true" /> {timeLeftLabel(r.expiresAt, now)}
                  </span>
                )}
              </div>
              <p className="whitespace-pre-line text-sm text-slate-700 dark:text-slate-300">{r.message}</p>
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                {r.outcode && <li className="inline-flex items-center gap-1"><MapPin size={12} aria-hidden="true" /> {r.outcode}</li>}
                {r.timing && <li>{TIMING_LABELS[r.timing]}</li>}
                {!countered && r.price !== null && <li>Budget {formatMoney(r.price)}</li>}
              </ul>

              {countered ? (
                <p className="rounded-xl bg-indigo-50 px-3 py-2 text-sm text-indigo-900 dark:bg-indigo-950/50 dark:text-indigo-200">
                  You offered {r.price !== null ? formatMoney(r.price) : 'a new price'}. Waiting for {name} to accept.
                </p>
              ) : active ? (
                <form onSubmit={(e) => void submit(e, r, name)} className="space-y-3 rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
                  {active.kind === 'counter' && (
                    <Field label="Your price" htmlFor={ids.price}>
                      <input id={ids.price} value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="£" maxLength={10} disabled={busy} className={inputClass} autoFocus />
                    </Field>
                  )}
                  {active.kind !== 'decline' && (
                    <Field label="When can you do it? (optional)" htmlFor={ids.time}>
                      <input id={ids.time} value={time} onChange={(e) => setTime(e.target.value)} maxLength={COUNTER_TIME_MAX} placeholder="e.g. Thursday morning, about 2 hours" disabled={busy} className={inputClass} autoFocus={active.kind === 'accept'} />
                    </Field>
                  )}
                  {active.kind === 'decline' && (
                    <Field label="Reason (optional, shown to the customer)" htmlFor={ids.reason}>
                      <input id={ids.reason} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={DECLINE_REASON_MAX} placeholder="e.g. Fully booked this week" disabled={busy} className={inputClass} autoFocus />
                    </Field>
                  )}
                  {formError && <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">{formError}</p>}
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setMode(null)} disabled={busy} className={`${secondaryButton} flex-1`}>Back</button>
                    <button type="submit" disabled={busy} className={`${active.kind === 'decline' ? 'inline-flex min-h-11 items-center justify-center rounded-xl bg-rose-600 px-4 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer' : primaryButton} flex-[2]`}>
                      {busy ? 'Sending…' : active.kind === 'accept' ? 'Accept job' : active.kind === 'counter' ? 'Send price' : 'Decline'}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => openMode(r.id, 'accept')} className={primaryButton}>Accept</button>
                  <button type="button" onClick={() => openMode(r.id, 'counter')} className={secondaryButton}>Offer a price</button>
                  <button type="button" onClick={() => openMode(r.id, 'decline')} className={secondaryButton}>Decline</button>
                </div>
              )}

              <div className="flex flex-wrap gap-3 border-t border-slate-100 pt-3 text-sm dark:border-slate-800">
                <button type="button" onClick={() => onChat(r.customerId, name)} className="inline-flex items-center gap-1.5 font-semibold text-indigo-600 hover:underline cursor-pointer dark:text-indigo-400">
                  <MessageCircle size={15} aria-hidden="true" /> Message {name === 'The customer' ? 'customer' : name.split(' ')[0]}
                </button>
                {r.sourceItemId && (
                  <button type="button" onClick={() => navigate(showcasePath({ view: 'item', itemId: r.sourceItemId as string }))} className="inline-flex items-center gap-1.5 font-semibold text-slate-600 hover:underline cursor-pointer dark:text-slate-300">
                    <ExternalLink size={15} aria-hidden="true" /> The work they saw
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {visible.length === 0 && !loadError && <p className="flex items-center gap-2 text-sm text-slate-500"><Inbox size={16} aria-hidden="true" /> No requests right now.</p>}
    </section>
  );
}
