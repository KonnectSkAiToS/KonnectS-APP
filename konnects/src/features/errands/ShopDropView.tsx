import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ChevronRight, ShoppingBag, ShoppingBasket } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { ridesPath } from '../../routes';
import { EmptyState, ErrorPanel, panel, secondaryButton } from '../showcase/ui';
import { DriverRegistration } from '../rides/DriverRegistration';
import { AppMap, MapLegend, type MapPin } from '../map/AppMap';
import { useToast } from '../profile/useToast';
import { QuoteForm } from './ErrandParts';
import { NewErrandForm, type NewErrandInput } from './NewErrandForm';
import {
  errandBreakdown, formatPence, isActive, openListingsFor, statusText,
  type ErrandListing, type ErrandOrder, type ErrandQuote, type QuotePrices,
} from './model';
import {
  errandErrorMessage, postErrand, sendQuote, watchDriverErrands, watchMyErrands, watchMyQuotes, watchOpenListings, withdrawQuote,
} from './errandService';
import { useFeed } from './useErrands';

/** Rides and Shop & Drop share the Rides tab. */
export function RidesSwitch({ current }: { current: 'rides' | 'shop' }) {
  const tab = (view: 'rides' | 'shop', label: string) => (
    <Link
      to={ridesPath({ view })}
      aria-current={current === view ? 'page' : undefined}
      className={`flex-1 rounded-lg px-3 py-2 text-center text-sm font-semibold transition ${current === view
        ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
        : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'}`}
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label="Rides or Shop & Drop" className="mb-5 flex max-w-sm gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900">
      {tab('rides', 'Rides')}
      {tab('shop', 'Shop & Drop')}
    </nav>
  );
}

function OrderRow({ order, role }: { order: ErrandOrder; role: 'buyer' | 'driver' }) {
  const total = order.quote ? errandBreakdown(order.itemsTotalPence ?? order.itemsEstimatePence, order.quote).totalCharge : null;
  return (
    <li>
      <Link to={ridesPath({ view: 'errand', id: order.id })} className={`${panel} flex items-center gap-3 p-4 hover:border-indigo-300`}>
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
          <ShoppingBasket size={20} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-slate-900 dark:text-white">{order.store.name} · {order.items.length} items</span>
          <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{statusText(order, role)}</span>
        </span>
        {total != null && <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-900 dark:text-white">{formatPence(total)}</span>}
        <ChevronRight size={16} className="shrink-0 text-slate-400" aria-hidden="true" />
      </Link>
    </li>
  );
}

/** The Shop & Drop screen: customers request, approved drivers quote and see their jobs. */
export function ShopDropView() {
  const navigate = useNavigate();
  const { user, profile, isGuest, requireUserMode } = useAuth();
  const { toast, ToastHost } = useToast();
  const uid = user && !user.isAnonymous ? user.uid : null;
  const workerMode = Boolean(profile?.isWorkerMode);
  const driverVerified = profile?.driverVerified === true;
  const [retry, setRetry] = useState(0);
  const [sending, setSending] = useState(false);

  const mine = useFeed<ErrandOrder[]>(uid && !workerMode ? `mine:${uid}:${retry}` : null, (d, e) => watchMyErrands(uid!, d, e));
  const jobs = useFeed<ErrandOrder[]>(uid && workerMode ? `jobs:${uid}:${retry}` : null, (d, e) => watchDriverErrands(uid!, d, e));
  const listings = useFeed<ErrandListing[]>(uid && workerMode && driverVerified ? `open:${retry}` : null, watchOpenListings);
  const quotes = useFeed<(ErrandQuote & { orderId: string })[]>(uid && workerMode && driverVerified ? `myquotes:${uid}:${retry}` : null, (d, e) => watchMyQuotes(uid!, d, e));

  const send = async (input: NewErrandInput) => {
    if (!requireUserMode('book', { kind: 'ride-request', tab: 'rides' })) return;
    if (!uid) return;
    setSending(true);
    try {
      const id = await postErrand({
        buyerId: uid,
        buyerName: profile?.fullName || [profile?.firstName, profile?.lastName].filter(Boolean).join(' ') || profile?.username || 'Customer',
        ...input,
      });
      navigate(ridesPath({ view: 'errand', id }));
    } catch (err) {
      console.warn('[errands] post failed', err);
      toast.error(errandErrorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const activeMine = (mine.data ?? []).filter((o) => isActive(o.status));
  const pastMine = (mine.data ?? []).filter((o) => !isActive(o.status)).slice(0, 5);
  const activeJobs = (jobs.data ?? []).filter((o) => isActive(o.status));

  return (
    <div className="mx-auto min-h-screen w-full max-w-md px-4 pb-28 pt-6 text-left sm:px-6 md:max-w-2xl lg:max-w-5xl lg:px-8 lg:pb-12 xl:max-w-6xl">
      {ToastHost}
      <RidesSwitch current="shop" />
      <header className="mb-5">
        <h1 className="text-2xl font-semibold leading-tight text-slate-900 dark:text-white">Shop &amp; Drop</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          {workerMode
            ? 'Quote your own price to do someone’s shopping and drop it at their door.'
            : 'A local driver buys your groceries and brings them to you. See every cost before you pay.'}
        </p>
      </header>

      {workerMode ? (
        !uid ? null : !driverVerified ? (
          <div className="max-w-2xl"><DriverRegistration uid={uid} profile={profile} /></div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
            <div className="space-y-6">
              {activeJobs.length > 0 && (
                <section aria-labelledby="jobs-title">
                  <h2 id="jobs-title" className="mb-3 text-base font-semibold text-slate-900 dark:text-white">Your jobs</h2>
                  <ul className="space-y-3">{activeJobs.map((o) => <OrderRow key={o.id} order={o} role="driver" />)}</ul>
                </section>
              )}
              <OpenRequests
                uid={uid}
                driverName={profile?.fullName || profile?.firstName || profile?.username || 'Driver'}
                listings={listings.data}
                failed={Boolean(listings.error)}
                quotes={quotes.data ?? []}
                onRetry={() => setRetry((n) => n + 1)}
                toast={toast}
              />
            </div>
            <aside className={`${panel} p-5 text-sm text-slate-600 dark:text-slate-300`}>
              <h2 className="mb-2 text-base font-semibold text-slate-900 dark:text-white">How Shop &amp; Drop works</h2>
              <ol className="list-decimal space-y-2 pl-5">
                <li>Quote a travel allowance, a rate per 30 minutes and your commission. £0 is fine.</li>
                <li>If the customer picks you, buy the items and upload the receipt.</li>
                <li>The customer pays the receipt total and your fees through KonnectS. Then drop the shopping off.</li>
                <li>Your share, including the shopping you paid for, goes to your KonnectS balance.</li>
              </ol>
            </aside>
          </div>
        )
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
          <div className="space-y-6">
            {mine.error ? (
              <ErrorPanel message="We couldn't load your requests." onRetry={() => setRetry((n) => n + 1)} />
            ) : activeMine.length > 0 && (
              <section aria-labelledby="mine-title">
                <h2 id="mine-title" className="mb-3 text-base font-semibold text-slate-900 dark:text-white">Your requests</h2>
                <ul className="space-y-3">{activeMine.map((o) => <OrderRow key={o.id} order={o} role="buyer" />)}</ul>
              </section>
            )}
            <NewErrandForm sending={sending} onSend={(input) => void send(input)} />
          </div>
          <aside className="space-y-4">
            {pastMine.length > 0 && (
              <section className={`${panel} p-5`} aria-labelledby="past-title">
                <h2 id="past-title" className="mb-3 text-base font-semibold text-slate-900 dark:text-white">Earlier</h2>
                <ul className="space-y-2">{pastMine.map((o) => <OrderRow key={o.id} order={o} role="buyer" />)}</ul>
              </section>
            )}
            <section className={`${panel} p-5 text-sm text-slate-600 dark:text-slate-300`}>
              <h2 className="mb-2 text-base font-semibold text-slate-900 dark:text-white">What you pay</h2>
              <ul className="space-y-1.5">
                <li><strong>Shopping:</strong> the real receipt total.</li>
                <li><strong>Travel allowance</strong> and <strong>time</strong> (per 30 minutes): set by the driver in their quote.</li>
                <li><strong>Driver commission:</strong> set by the driver, and can be £0.</li>
                <li><strong>KonnectS fee:</strong> 5% of the driver’s charges, never of your shopping.</li>
              </ul>
              <p className="mt-2">You see each driver’s full breakdown before choosing, and pay only after they’ve shopped.</p>
            </section>
            {isGuest && <p className="text-xs text-slate-500">You can fill this in now. We’ll ask you to sign in before sending.</p>}
          </aside>
        </div>
      )}
    </div>
  );
}

function OpenRequests({
  uid, driverName, listings, failed, quotes, onRetry, toast,
}: {
  uid: string;
  driverName: string;
  listings: ErrandListing[] | null;
  failed: boolean;
  quotes: (ErrandQuote & { orderId: string })[];
  onRetry: () => void;
  toast: ReturnType<typeof useToast>['toast'];
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const open = useMemo(() => openListingsFor(listings ?? [], uid), [listings, uid]);
  const myQuote = (id: string) => quotes.find((q) => q.orderId === id);

  const pins = useMemo<MapPin[]>(() => open.flatMap((l) => [
    { id: `s-${l.id}`, kind: 'store' as const, lat: l.storeLat, lng: l.storeLng, label: l.storeName },
    { id: `d-${l.id}`, kind: 'dropoff' as const, lat: l.dropoffLat, lng: l.dropoffLng, label: `Drop-off area ${l.dropoffArea}` },
  ]), [open]);

  const submit = async (l: ErrandListing, prices: QuotePrices, note: string) => {
    setBusy(l.id);
    try {
      await sendQuote(l, uid, driverName, prices, note, Boolean(myQuote(l.id)));
      toast.success('Quote sent. You’ll see the job here if the customer picks you.');
      setOpenId(null);
    } catch (err) {
      console.warn('[errands] quote failed', err);
      toast.error(errandErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const withdraw = async (id: string) => {
    setBusy(id);
    try {
      await withdrawQuote(id, uid);
      toast.success('Quote withdrawn.');
    } catch (err) {
      toast.error(errandErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="open-errands-title" className="space-y-3">
      <h2 id="open-errands-title" className="text-base font-semibold text-slate-900 dark:text-white" aria-live="polite">
        Shopping requests{listings ? <span className="font-normal text-slate-500 dark:text-slate-400"> · {open.length} open</span> : null}
      </h2>
      {failed ? (
        <ErrorPanel message="We couldn't load shopping requests right now." onRetry={onRetry} />
      ) : !listings ? (
        <div className={`${panel} h-40 animate-pulse`} aria-busy="true" aria-label="Loading requests" />
      ) : open.length === 0 ? (
        <EmptyState icon={<ShoppingBag size={22} />} title="No shopping requests right now">
          <p>New requests from people nearby appear here straight away.</p>
        </EmptyState>
      ) : (
        <>
          <AppMap pins={pins} className="h-56 sm:h-72" label="Map of open shopping requests" />
          <MapLegend kinds={['store', 'dropoff']} />
          <ul className="space-y-3">
            {open.map((l) => {
              const q = myQuote(l.id);
              const quoted = q && q.status === 'offered';
              return (
                <li key={l.id} className={`${panel} space-y-3 p-4`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">{l.storeName}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">{l.storeArea} → drop-off in {l.dropoffArea} · {l.itemCount} items</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">{formatPence(l.itemsEstimatePence)}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">shopping estimate</p>
                    </div>
                  </div>
                  {quoted && (
                    <p className="rounded-lg bg-indigo-50 px-3 py-2 text-sm text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-200">
                      Your quote: {formatPence(errandBreakdown(l.itemsEstimatePence, q).totalCharge)} total for the customer. Waiting for them to choose.
                    </p>
                  )}
                  {openId === l.id ? (
                    <QuoteForm
                      itemsEstimatePence={l.itemsEstimatePence}
                      initial={q}
                      initialNote={q?.note}
                      sending={busy === l.id}
                      submitLabel={quoted ? 'Update quote' : 'Send quote'}
                      onSubmit={(prices, note) => void submit(l, prices, note)}
                    />
                  ) : (
                    <div className="flex gap-2">
                      <button type="button" onClick={() => setOpenId(l.id)} className={`${secondaryButton} flex-1`}>
                        {quoted ? 'Change quote' : 'Quote a price'}
                      </button>
                      {quoted && (
                        <button type="button" disabled={busy !== null} onClick={() => void withdraw(l.id)} className={`${secondaryButton} flex-1`}>
                          Withdraw
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
