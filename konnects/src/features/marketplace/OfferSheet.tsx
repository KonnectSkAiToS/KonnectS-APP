import { useId, useState, type FormEvent } from 'react';
import { Loader2, MessageCircle } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { haptics } from '../../utils/haptics';
import { Field } from '../showcase/Field';
import { inputClass, primaryButton, secondaryButton } from '../showcase/ui';
import { friendlyError, sendOffer } from './listingService';
import { money, offerProblem, offerSuggestions, type Listing } from './model';
import { Sheet } from './Sheet';

const NOTE_MAX = 300;

interface Props {
  listing: Listing;
  sellerName: string;
  onClose: () => void;
  onSent: () => void;
}

export function OfferSheet({ listing, sellerName, onClose, onSent }: Props) {
  const { user, profile } = useAuth();
  const ids = { amount: useId(), note: useId() };
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const suggestions = offerSuggestions(listing.price);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!user || sending) return;
    const problem = offerProblem(amount, listing.price);
    if (problem) { setError(problem); return; }
    setSending(true);
    setError(null);
    try {
      await sendOffer({ listing, buyerId: user.uid, buyerName: profile?.username || 'KonnectS member', amount: Number(amount), note });
      haptics.success();
      onSent();
    } catch (err) {
      console.error('[marketplace] offer failed', err);
      setError(err instanceof Error && !('code' in err) ? err.message : friendlyError(err, "We couldn't send your offer. Please try again."));
      setSending(false);
    }
  };

  const pct = Number(amount) > 0 ? Math.round((1 - Number(amount) / listing.price) * 100) : null;

  return (
    <Sheet
      title="Make an offer"
      subtitle={listing.title}
      onClose={onClose}
      busy={sending}
      footer={(
        <div className="flex gap-2">
          <button type="button" onClick={onClose} disabled={sending} className={`${secondaryButton} flex-1`}>Cancel</button>
          <button type="button" onClick={() => void submit()} disabled={sending} className={`${primaryButton} flex-[2]`}>
            {sending ? <><Loader2 size={16} className="animate-spin" aria-hidden="true" />Sending…</> : 'Send offer'}
          </button>
        </div>
      )}
    >
      <form onSubmit={submit} noValidate className="space-y-5">
        <div className="flex items-center gap-3 rounded-2xl bg-slate-50 p-3 dark:bg-slate-800">
          {listing.images[0] && <img src={listing.images[0]} alt="" className="h-14 w-14 shrink-0 rounded-xl object-cover" />}
          <div className="min-w-0">
            <p className="text-xs text-slate-500 dark:text-slate-400">Asking price</p>
            <p className="text-lg font-semibold text-slate-900 dark:text-white">{money(listing.price)}</p>
          </div>
        </div>

        <Field label="Your offer" htmlFor={ids.amount} error={error} hint={pct !== null && pct > 0 && pct < 100 ? `${pct}% below the asking price` : undefined}>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-base text-slate-500">£</span>
            <input
              id={ids.amount}
              autoFocus
              inputMode="decimal"
              value={amount}
              onChange={(e) => { setAmount(e.target.value.replace(/[^\d.]/g, '')); setError(null); }}
              placeholder="0"
              className={`${inputClass} pl-7 text-base font-semibold`}
              aria-invalid={Boolean(error)}
            />
          </div>
        </Field>

        {suggestions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => { setAmount(String(s)); setError(null); }}
                className={`min-h-10 rounded-full border px-4 text-sm font-medium transition cursor-pointer ${
                  Number(amount) === s ? 'border-indigo-600 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                {money(s)}
              </button>
            ))}
          </div>
        )}

        <Field label="Message (optional)" htmlFor={ids.note} hint={`${note.length}/${NOTE_MAX}`}>
          <textarea
            id={ids.note}
            value={note}
            maxLength={NOTE_MAX}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            placeholder="e.g. I can collect this weekend."
            className={`${inputClass} resize-none`}
          />
        </Field>

        <p className="flex items-start gap-2 text-xs text-slate-500 dark:text-slate-400">
          <MessageCircle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          {sellerName} gets your offer as a chat message and can reply there. An offer isn't a payment: if they agree, they can lower the price and you pay as normal.
        </p>
      </form>
    </Sheet>
  );
}
