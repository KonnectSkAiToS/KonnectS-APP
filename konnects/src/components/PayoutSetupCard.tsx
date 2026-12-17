import { useEffect, useRef, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { Banknote, CheckCircle2, Clock, AlertCircle, ExternalLink } from 'lucide-react';
import { db, functions } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';

// Written only by the payment server (payments/index.js); see payout_accounts in firestore.rules.
type PayoutAccount = {
  status: 'onboarding' | 'pending_verification' | 'restricted' | 'active';
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  requirementsDue: number;
  livemode?: boolean;
};

const createOnboardingLink = httpsCallable<{ returnUrl: string }, { url: string }>(functions, 'createPayoutOnboardingLink');
const refreshStatus = httpsCallable<void, unknown>(functions, 'refreshPayoutStatus');
const createDashboardLink = httpsCallable<void, { url: string }>(functions, 'createPayoutDashboardLink');

function friendlyError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  const msg = (err as { message?: string })?.message || '';
  // not-found: the payment server is not deployed. Anything else carries a reason from the server.
  if (code.endsWith('not-found')) return 'Payouts are not switched on yet. Please try again later.';
  if (!msg || msg === 'internal') return 'Something went wrong on the payment server. Please try again.';
  return msg;
}

// Lets a worker connect a bank account through Stripe so KonnectS can pay them.
// Bank and ID details go to Stripe's own pages, never to KonnectS.
export function PayoutSetupCard() {
  const { user } = useAuth();
  const [account, setAccount] = useState<PayoutAccount | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const refreshed = useRef(false);

  useEffect(() => {
    if (!user?.uid) return;
    return onSnapshot(
      doc(db, 'payout_accounts', user.uid),
      snap => { setAccount(snap.exists() ? (snap.data() as PayoutAccount) : null); setLoaded(true); },
      () => setLoaded(true),
    );
  }, [user?.uid]);

  // Coming back from Stripe (or opening the card mid-setup): ask the server for the latest status once.
  useEffect(() => {
    // Also when active: the server clears a record left over from test mode after the switch to live.
    if (!loaded || refreshed.current || !account) return;
    refreshed.current = true;
    refreshStatus().catch(() => { /* the webhook will catch up */ });
    const url = new URL(window.location.href);
    if (url.searchParams.has('payouts')) {
      url.searchParams.delete('payouts');
      window.history.replaceState(window.history.state, '', url.toString());
    }
  }, [loaded, account]);

  const go = async (fn: () => Promise<{ data: { url: string } }>) => {
    setBusy(true); setError('');
    try {
      const { data } = await fn();
      window.location.assign(data.url);
    } catch (err) {
      setError(friendlyError(err));
      setBusy(false);
    }
  };
  const startOnboarding = () => go(() => createOnboardingLink({ returnUrl: window.location.origin + window.location.pathname }));
  const openDashboard = () => go(() => createDashboardLink());

  if (!user || !loaded) return null;

  const status = account?.status;
  const view = !account
    ? { icon: Banknote, tone: 'bg-white border-slate-200', title: 'Get paid through KonnectS', text: 'Connect your bank account with Stripe so customers can pay you in the app. It takes about 5 minutes. Stripe checks your ID and holds your bank details; KonnectS never sees them.', cta: 'Set up payouts' }
    : status === 'active'
      ? { icon: CheckCircle2, tone: 'bg-emerald-50 border-emerald-200', title: 'Payouts are on', text: 'You can be paid for jobs and sales. Money goes straight to your bank account.', cta: '' }
      : status === 'pending_verification'
        ? { icon: Clock, tone: 'bg-amber-50 border-amber-200', title: 'Stripe is checking your details', text: 'This usually takes a few minutes. You can keep working; we will switch payouts on as soon as Stripe is done.', cta: account.requirementsDue > 0 ? 'Add missing details' : '' }
        : status === 'restricted'
          ? { icon: AlertCircle, tone: 'bg-rose-50 border-rose-200', title: 'Stripe needs more information', text: `Payouts are paused until you update ${account.requirementsDue || 'some'} detail${account.requirementsDue === 1 ? '' : 's'} on Stripe.`, cta: 'Update details' }
          : { icon: Banknote, tone: 'bg-white border-slate-200', title: 'Finish setting up payouts', text: 'You started but have not finished. Pick up where you left off on Stripe.', cta: 'Continue setup' };
  const Icon = view.icon;

  return (
    <div className={`p-6 rounded-[32px] border shadow-sm space-y-3 ${view.tone}`}>
      <div className="flex items-start gap-3">
        <div className="p-2.5 bg-white rounded-2xl border border-slate-100"><Icon size={20} className="text-slate-800" /></div>
        <div className="flex-1">
          <p className="text-sm font-black text-slate-900 flex items-center gap-2">
            {view.title}
            {account && account.livemode === false && (
              <span className="text-[9px] font-black uppercase tracking-wider bg-slate-900 text-white px-2 py-0.5 rounded-full">Test mode</span>
            )}
          </p>
          <p className="text-xs text-slate-600 font-semibold leading-relaxed mt-1">{view.text}</p>
        </div>
      </div>
      {error && <p className="text-xs font-bold text-rose-600">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {view.cta && (
          <button type="button" disabled={busy} onClick={startOnboarding}
            className="px-5 py-3 bg-slate-900 text-white text-[10px] font-black uppercase tracking-widest rounded-2xl border-none cursor-pointer disabled:opacity-50 active:scale-95 transition-all">
            {busy ? 'Opening Stripe…' : view.cta}
          </button>
        )}
        {account?.detailsSubmitted && (
          <button type="button" disabled={busy} onClick={openDashboard}
            className="px-5 py-3 bg-white text-slate-900 text-[10px] font-black uppercase tracking-widest rounded-2xl border border-slate-200 cursor-pointer disabled:opacity-50 flex items-center gap-1.5">
            Payout history <ExternalLink size={12} />
          </button>
        )}
      </div>
    </div>
  );
}
