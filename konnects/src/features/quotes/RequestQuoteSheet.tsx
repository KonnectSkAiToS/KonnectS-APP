import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Check, Loader2, Lock, X } from 'lucide-react';
import { FirebaseError } from 'firebase/app';
import { useAuth } from '../../contexts/AuthContext';
import { publishPublicProfile } from '../profile/publicProfile';
import { Field } from '../showcase/Field';
import { normalizeOutcode, outcodeFromAddress, resolveOutcode, type ResolvedArea } from '../showcase/location';
import { friendlyError, getPortfolioItem } from '../showcase/portfolioService';
import { isTrade, TRADE_LABELS, TRADES, type Trade } from '../showcase/trades';
import { useAsyncResource } from '../showcase/useAsyncResource';
import { useProfiles } from '../showcase/useProfiles';
import { Avatar, inputClass, primaryButton, secondaryButton } from '../showcase/ui';
import { MESSAGE_MAX, QUOTE_TTL_HOURS, TIMING_LABELS, TIMINGS, validateQuoteDraft, type QuoteErrors, type Timing } from './model';
import { createQuoteRequest } from './quoteService';

const LAST_DISTRICT_KEY = 'konnects_quote_district_v1';

interface Props {
  workerId: string;
  /** The portfolio item the customer was looking at, if any. */
  itemId: string | null;
  onClose: () => void;
  onSent: (workerName: string) => void;
}

function initialDistrict(address: string | undefined): string {
  try {
    const last = localStorage.getItem(LAST_DISTRICT_KEY);
    if (last) return last;
  } catch { /* storage blocked */ }
  return outcodeFromAddress(address) ?? '';
}

export function RequestQuoteSheet({ workerId, itemId, onClose, onSent }: Props) {
  const { user, profile } = useAuth();
  const ids = { trade: useId(), message: useId(), budget: useId(), district: useId() };
  const { profiles } = useProfiles([workerId]);
  const worker = profiles.get(workerId) ?? null;
  const workerName = worker?.fullName ?? 'this worker';
  const { data: item } = useAsyncResource(itemId, () => getPortfolioItem(itemId as string));

  const [tradeChoice, setTradeChoice] = useState<Trade | '' | null>(null); // null = not chosen yet, use the default
  const defaultTrade: Trade | '' = item?.trade ?? (isTrade(worker?.workerType) ? worker.workerType : '');
  const trade = tradeChoice ?? defaultTrade;
  const [message, setMessage] = useState('');
  const [timing, setTiming] = useState<Timing | ''>('');
  const [budget, setBudget] = useState('');
  const [district, setDistrict] = useState(() => initialDistrict(profile?.location?.address));
  const [area, setArea] = useState<ResolvedArea | null>(null);
  const [areaBusy, setAreaBusy] = useState(false);
  const [areaError, setAreaError] = useState<string | null>(null);
  const [errors, setErrors] = useState<QuoteErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const messageRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { messageRef.current?.focus(); }, []);

  const dirty = message.trim() !== '' || budget.trim() !== '';
  const requestClose = () => {
    if (sending) return;
    if (dirty && !window.confirm('Discard this request?')) return;
    onClose();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') requestClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const checkDistrict = async (): Promise<ResolvedArea | null> => {
    if (!district.trim()) { setAreaError('Enter the postcode district, like SW11.'); return null; }
    setAreaBusy(true);
    setAreaError(null);
    try {
      const resolved = await resolveOutcode(district);
      setArea(resolved);
      setDistrict(resolved.outcode);
      return resolved;
    } catch (err) {
      setArea(null);
      setAreaError(err instanceof Error ? err.message : 'Could not check that area.');
      return null;
    } finally {
      setAreaBusy(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (sending || !user || user.isAnonymous) return;
    setSubmitError(null);
    const resolved = area && area.outcode === normalizeOutcode(district) ? area : await checkDistrict();
    const draft = { trade, message, timing, budget, area: resolved };
    const found = validateQuoteDraft(draft);
    setErrors(found);
    if (Object.keys(found).length || !trade || !timing || !resolved) return;

    setSending(true);
    try {
      // So the worker sees who is asking (name and picture only).
      if (profile?.username) await publishPublicProfile(user.uid, profile).catch((err) => console.warn('[quotes] public profile not refreshed', err));
      await createQuoteRequest({ customerId: user.uid, workerId, itemId, draft: { ...draft, trade, timing, area: resolved } });
      try { localStorage.setItem(LAST_DISTRICT_KEY, resolved.outcode); } catch { /* ignore */ }
      onSent(workerName);
    } catch (err) {
      console.error('[quotes] request failed', err);
      setSubmitError(err instanceof FirebaseError && err.code === 'permission-denied'
        ? `${workerName === 'this worker' ? 'This worker' : workerName} can't take quote requests right now. Try messaging them instead.`
        : friendlyError(err, 'Could not send your request. Please try again.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-end justify-center bg-slate-950/50 backdrop-blur-sm sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) requestClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="quote-title" className="flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-3xl bg-white shadow-2xl dark:bg-slate-900 sm:rounded-3xl">
        <div className="flex items-center gap-3 border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <Avatar profile={worker} size={40} />
          <div className="min-w-0 flex-1">
            <h2 id="quote-title" className="truncate text-lg font-extrabold text-slate-900 dark:text-white">Ask {worker ? worker.fullName.split(' ')[0] : 'for'} a quote</h2>
            {item && <p className="truncate text-xs text-slate-500 dark:text-slate-400">About: {item.title}</p>}
          </div>
          <button type="button" onClick={requestClose} disabled={sending} aria-label="Close" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 cursor-pointer dark:hover:bg-slate-800">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5">
            <Field label="What do you need done?" htmlFor={ids.message} error={errors.message} hint={`${message.trim().length}/${MESSAGE_MAX}`}>
              <textarea
                id={ids.message}
                ref={messageRef}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                maxLength={MESSAGE_MAX}
                rows={4}
                placeholder="e.g. Kitchen tap has been dripping for a week. Mixer tap, about 5 years old."
                disabled={sending}
                aria-invalid={Boolean(errors.message)}
                className={`${inputClass} resize-y`}
              />
            </Field>

            <Field label="Kind of job" htmlFor={ids.trade} error={errors.trade}>
              <select id={ids.trade} value={trade} onChange={(e) => setTradeChoice(isTrade(e.target.value) ? e.target.value : '')} disabled={sending} className={inputClass}>
                <option value="">Choose</option>
                {TRADES.map((t) => <option key={t} value={t}>{TRADE_LABELS[t]}</option>)}
              </select>
            </Field>

            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold text-slate-800 dark:text-slate-200">When do you need it?</legend>
              <div className="grid grid-cols-2 gap-2">
                {TIMINGS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={timing === t}
                    onClick={() => setTiming(t)}
                    disabled={sending}
                    className={`min-h-11 rounded-xl border px-3 text-sm font-semibold transition cursor-pointer ${
                      timing === t
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                    }`}
                  >
                    {TIMING_LABELS[t]}
                  </button>
                ))}
              </div>
              {errors.timing && <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">{errors.timing}</p>}
            </fieldset>

            <div className="grid grid-cols-2 gap-3">
              <Field label="Postcode district" htmlFor={ids.district} error={areaError ?? errors.area}>
                <div className="flex gap-2">
                  <input
                    id={ids.district}
                    value={district}
                    onChange={(e) => { setDistrict(e.target.value); setArea(null); setAreaError(null); }}
                    onBlur={() => { if (district.trim() && !area) void checkDistrict(); }}
                    maxLength={8}
                    autoCapitalize="characters"
                    autoComplete="off"
                    placeholder="SW11"
                    disabled={sending}
                    aria-invalid={Boolean(areaError ?? errors.area)}
                    className={inputClass}
                  />
                  {areaBusy ? <Loader2 size={18} className="mt-3 shrink-0 animate-spin text-slate-400" aria-label="Checking" /> : area ? <Check size={18} className="mt-3 shrink-0 text-emerald-600" aria-label="Checked" /> : null}
                </div>
              </Field>
              <Field label="Budget (optional)" htmlFor={ids.budget} error={errors.budget}>
                <input id={ids.budget} value={budget} onChange={(e) => setBudget(e.target.value)} inputMode="decimal" placeholder="£" maxLength={10} disabled={sending} className={inputClass} />
              </Field>
            </div>

            <p className="flex items-start gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
              <Lock size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>{workerName === 'this worker' ? 'The worker' : workerName} sees your name, this message and your district only. Share your address in chat once they accept. They have {QUOTE_TTL_HOURS} hours to reply.</span>
            </p>
          </div>

          <div className="space-y-2 border-t border-slate-100 px-5 py-4 dark:border-slate-800">
            {submitError && <p role="alert" className="text-sm font-semibold text-rose-600 dark:text-rose-400">{submitError}</p>}
            <div className="flex gap-2">
              <button type="button" onClick={requestClose} disabled={sending} className={`${secondaryButton} flex-1`}>Cancel</button>
              <button type="submit" disabled={sending} className={`${primaryButton} flex-[2]`}>
                {sending ? <><Loader2 size={16} className="animate-spin" aria-hidden="true" /> Sending…</> : 'Send request'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
