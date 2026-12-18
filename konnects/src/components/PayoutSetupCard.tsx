import { useEffect, useRef, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { Banknote, CheckCircle2, Clock, AlertCircle, ExternalLink, Wallet } from 'lucide-react';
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

// The seller's in-app balance, written only by the payment server (wallets in firestore.rules). Pence.
type WalletDoc = {
  pendingBalance?: number;
  availableBalance?: number;
  taxReserveBalance?: number;
  withdrawalInProgress?: string;
  livemode?: boolean;
};

const pounds = (pence: number) => `£${(pence / 100).toFixed(2)}`;
const cleanPence = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 0);

const syncWallet = httpsCallable<void, unknown>(functions, 'syncSellerWallet');
const requestWithdrawal = httpsCallable<void, { amount: number; transferId: string }>(functions, 'requestSellerWithdrawal');
const releaseTaxReserve = httpsCallable<{ confirm: true }, { released: number }>(functions, 'releaseTaxReserve');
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
interface PayoutSetupCardProps {
  /**
   * Whether the seller passed every withdrawal check (bank, ID, right to work, admin approval), from the
   * seller verification checklist. Withdraw stays disabled until it is true; the payment server checks
   * the same things again, so this only saves a pointless tap.
   */
  withdrawalReady?: boolean;
}

export function PayoutSetupCard({ withdrawalReady = false }: PayoutSetupCardProps = {}) {
  const { user } = useAuth();
  const [account, setAccount] = useState<PayoutAccount | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const refreshed = useRef(false);
  const [wallet, setWallet] = useState<WalletDoc | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const [confirmRelease, setConfirmRelease] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!user?.uid) return;
    // Move sales past their hold into "available" (best effort: the card still shows the last balance).
    syncWallet().catch(() => {});
    return onSnapshot(
      doc(db, 'wallets', user.uid),
      snap => setWallet(snap.exists() ? (snap.data() as WalletDoc) : null),
      () => setWallet(null),
    );
  }, [user?.uid]);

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

  const withdraw = async () => {
    setWithdrawing(true); setError(''); setNotice('');
    try {
      const { data } = await requestWithdrawal();
      setNotice(`${pounds(data.amount)} is on its way to your bank. It usually arrives in 2 to 3 working days.`);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setWithdrawing(false);
    }
  };

  const releaseReserve = async () => {
    setReleasing(true); setError(''); setNotice('');
    try {
      const { data } = await releaseTaxReserve({ confirm: true });
      setConfirmRelease(false);
      setNotice(`${pounds(data.released)} moved to Available to Withdraw. Remember to pay your own tax to HMRC.`);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setReleasing(false);
    }
  };

  if (!user || !loaded) return null;

  // A wallet from the other Stripe mode (test money after going live) is not shown.
  const walletMatches = wallet && (account ? (wallet.livemode === true) === (account.livemode === true) : true);
  const pending = walletMatches ? cleanPence(wallet?.pendingBalance) : 0;
  const available = walletMatches ? cleanPence(wallet?.availableBalance) : 0;
  const taxReserve = walletMatches ? cleanPence(wallet?.taxReserveBalance) : 0;
  const waiting = pending + available + taxReserve;
  const inProgress = Boolean(walletMatches && wallet?.withdrawalInProgress);

  const status = account?.status;
  const view = !account
    ? { icon: Banknote, tone: 'bg-white border-slate-200', title: 'Get paid through KonnectS', text: 'Connect your bank account with Stripe so customers can pay you in the app. It takes about 5 minutes. Stripe checks your ID and holds your bank details; KonnectS never sees them.', cta: 'Set up payouts' }
    : status === 'active'
      ? { icon: CheckCircle2, tone: 'bg-emerald-50 border-emerald-200', title: 'Payouts are on', text: 'You can be paid for jobs and sales. Money from sales goes into your KonnectS balance, and you withdraw it to your bank.', cta: '' }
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
      {(waiting > 0 || inProgress) && (
        <div className="rounded-2xl bg-white border border-slate-100 p-4 space-y-2">
          <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 flex items-center gap-1.5"><Wallet size={12} /> In-app balance</p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-lg font-black text-slate-900">{pounds(available)}</p>
              <p className="text-[11px] font-semibold text-slate-500">Available to Withdraw</p>
            </div>
            <div>
              <p className="text-lg font-black text-slate-900">{pounds(pending)}</p>
              <p className="text-[11px] font-semibold text-slate-500">Pending (from recent sales)</p>
            </div>
            <div className="col-span-2 rounded-xl bg-slate-50 px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-base font-black text-slate-900">{pounds(taxReserve)}</p>
                  <p className="text-[11px] font-semibold text-slate-500">Estimated Tax Hold (HMRC Reserve)</p>
                </div>
                {taxReserve > 0 && !confirmRelease && (
                  <button type="button" disabled={releasing || inProgress} onClick={() => setConfirmRelease(true)}
                    className="px-3 py-2 bg-white text-slate-900 text-[10px] font-black uppercase tracking-widest rounded-xl border border-slate-200 cursor-pointer disabled:opacity-50">
                    Release
                  </button>
                )}
              </div>
              <p className="text-[11px] font-semibold text-slate-500 mt-1">An estimate of the Income Tax and National Insurance your sales may owe, kept aside so it is there when your Self Assessment bill comes. KonnectS does not pay HMRC for you.</p>
              {confirmRelease && (
                <div role="alertdialog" aria-label="Release tax hold" className="mt-2 rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-2">
                  <p className="text-xs font-bold text-amber-900">Move {pounds(taxReserve)} to Available to Withdraw? You are still responsible for paying any tax you owe to HMRC yourself.</p>
                  <div className="flex gap-2">
                    <button type="button" disabled={releasing} onClick={() => void releaseReserve()}
                      className="px-3 py-2 bg-amber-600 text-white text-[10px] font-black uppercase tracking-widest rounded-xl border-none cursor-pointer disabled:opacity-50">
                      {releasing ? 'Moving…' : 'Yes, release it'}
                    </button>
                    <button type="button" disabled={releasing} onClick={() => setConfirmRelease(false)}
                      className="px-3 py-2 bg-white text-slate-700 text-[10px] font-black uppercase tracking-widest rounded-xl border border-slate-200 cursor-pointer">
                      Keep it aside
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
          {status !== 'active' && waiting > 0 && (
            <p className="text-xs font-bold text-amber-800 bg-amber-50 rounded-xl px-3 py-2">
              You have {pounds(waiting)} waiting in your KonnectS balance. Link your bank account to withdraw.
            </p>
          )}
          {status === 'active' && pending > 0 && available === 0 && !inProgress && (
            <p className="text-[11px] font-semibold text-slate-500">Sales can be withdrawn a few days after the buyer pays.</p>
          )}
          {status === 'active' && available > 0 && !withdrawalReady && !inProgress && (
            <p className="text-[11px] font-semibold text-slate-500">Buyers can purchase immediately. Your earnings stay safely in your KonnectS balance until your ID, share code, and bank account are verified.</p>
          )}
          {inProgress && <p className="text-[11px] font-semibold text-slate-500">A withdrawal is being sent to your bank.</p>}
        </div>
      )}
      {notice && <p className="text-xs font-bold text-emerald-700">{notice}</p>}
      {error && <p className="text-xs font-bold text-rose-600">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {status === 'active' && (available > 0 || inProgress) && (
          <button type="button" disabled={withdrawing || busy || (!withdrawalReady && !inProgress)} onClick={() => void withdraw()}
            className="px-5 py-3 bg-emerald-600 text-white text-[10px] font-black uppercase tracking-widest rounded-2xl border-none cursor-pointer disabled:opacity-50 active:scale-95 transition-all">
            {withdrawing ? 'Sending…' : inProgress ? 'Finish withdrawal' : `Withdraw ${pounds(available)} to bank`}
          </button>
        )}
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
