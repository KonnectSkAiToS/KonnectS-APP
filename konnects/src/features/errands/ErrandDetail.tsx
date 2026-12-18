import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { ArrowLeft, Camera, Check, CreditCard, FileText, Loader2, MessageSquare, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { ridesPath } from '../../routes';
import { ErrorPanel, panel, primaryButton, secondaryButton } from '../showcase/ui';
import { ConfirmButton } from '../rides/RideParts';
import { AppMap, MapLegend } from '../map/AppMap';
import { geoUri } from '../map/mapConfig';
import { useToast } from '../profile/useToast';
import { Breakdown, ErrandProgress, QuoteForm } from './ErrandParts';
import {
  MAX_RECEIPTS, blocksLabel, buyerCanCancel, driverCanCancel, errandBreakdown, formatPence, nextDriverStep,
  parsePounds, poundsInput, statusText, type ErrandOrder, type ErrandQuote,
} from './model';
import {
  acceptQuote, cancelAsBuyer, cancelAsDriver, errandErrorMessage, receiptProblem, receiptUrl, setErrandStatus, setPicked,
  startErrandCheckout, submitReceipt, uploadReceipt, watchErrand, watchQuotes,
} from './errandService';
import { useFeed } from './useErrands';

/** One Shop & Drop order, for its buyer or its driver. */
export function ErrandDetail({ id, onChat }: { id: string; onChat: (id: string, name: string) => void }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast, ToastHost } = useToast();
  const uid = user && !user.isAnonymous ? user.uid : null;
  const [retry, setRetry] = useState(0);
  // Wrapped, so "still loading" (data null) and "no such order" ({ order: null }) differ.
  const feed = useFeed<{ order: ErrandOrder | null }>(uid ? `errand:${id}:${retry}` : null, (onData, onError) => watchErrand(id, (order) => onData({ order }), onError));
  const order = feed.data?.order ?? null;
  const role = order && uid ? (order.buyerId === uid ? 'buyer' : order.driverId === uid ? 'driver' : null) : null;
  const [busy, setBusy] = useState<string | null>(null);

  // Stripe sends the buyer back with ?checkout=done|cancelled.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get('checkout');
    if (!result) return;
    if (result === 'done') toast.success('Payment received. Your driver can see it as soon as the bank confirms.');
    if (result === 'cancelled') toast.info('Payment cancelled. Nothing was charged.');
    params.delete('checkout');
    const q = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${q ? `?${q}` : ''}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = async (key: string, fn: () => Promise<void>, done?: string) => {
    setBusy(key);
    try {
      await fn();
      if (done) toast.success(done);
    } catch (err) {
      console.warn('[errands] action failed', err);
      toast.error(errandErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const back = (
    <button type="button" onClick={() => navigate(ridesPath({ view: 'shop' }))} className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 dark:text-slate-300 cursor-pointer">
      <ArrowLeft size={16} aria-hidden="true" /> Shop &amp; Drop
    </button>
  );

  if (!uid) return <div>{back}<ErrorPanel message="Sign in to see this order." /></div>;
  if (feed.error) {
    return (
      <div>{back}<ErrorPanel message="We couldn't open this order. It may not be yours, or the connection dropped." onRetry={() => setRetry((n) => n + 1)} /></div>
    );
  }
  if (!feed.data) return <div>{back}<div className={`${panel} h-96 animate-pulse`} aria-busy="true" aria-label="Loading order" /></div>;
  if (!order || !role) return <div>{back}<ErrorPanel message="This order doesn't exist or isn't yours." /></div>;

  const counterpart = role === 'buyer' ? (order.driverId ? { id: order.driverId, name: order.driverName || 'Driver' } : null) : { id: order.buyerId, name: order.buyerName || 'Customer' };
  const step = role === 'driver' ? nextDriverStep(order.status) : null;

  return (
    <div className="space-y-4">
      {ToastHost}
      {back}

      <section className={`${panel} space-y-4 p-5`} aria-labelledby="errand-title" aria-live="polite">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{role === 'buyer' ? 'Your Shop & Drop' : 'Your Shop & Drop job'} · {order.store.name}</p>
            <h1 id="errand-title" className="text-lg font-semibold text-slate-900 dark:text-white">{statusText(order, role)}</h1>
          </div>
          {counterpart && order.status !== 'cancelled' && (
            <button type="button" onClick={() => onChat(counterpart.id, counterpart.name)} className={`${secondaryButton} shrink-0`}>
              <MessageSquare size={16} aria-hidden="true" /> Message {counterpart.name.split(' ')[0]}
            </button>
          )}
        </div>
        <ErrandProgress status={order.status} />

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-2">
            <AppMap
              pins={[
                { id: 'store', kind: 'store', lat: order.store.lat, lng: order.store.lng, label: `${order.store.name}, ${order.store.address}` },
                { id: 'dropoff', kind: 'dropoff', lat: order.dropoff.lat, lng: order.dropoff.lng, label: order.dropoff.address },
              ]}
              routeIds={['store', 'dropoff']}
              className="h-56 lg:h-72"
              label="Map of the store and the drop-off"
            />
            <MapLegend kinds={['store', 'dropoff']} />
          </div>
          <div className="space-y-3 text-sm">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Store</p>
              <p className="font-medium text-slate-900 dark:text-white">{order.store.name}</p>
              <p className="text-slate-500 dark:text-slate-400">{order.store.address}</p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Drop-off</p>
              <p className="text-slate-900 dark:text-white">{order.dropoff.address}</p>
            </div>
            {role === 'driver' && order.status !== 'delivered' && order.status !== 'cancelled' && (
              <div className="flex flex-wrap gap-2 sm:hidden">
                <a href={geoUri(order.store, order.store.name)} className={secondaryButton}>Store in my maps app</a>
                <a href={geoUri(order.dropoff, 'Drop-off')} className={secondaryButton}>Drop-off in my maps app</a>
              </div>
            )}
            {order.notes && (
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Notes</p>
                <p className="whitespace-pre-line text-slate-700 dark:text-slate-200">{order.notes}</p>
              </div>
            )}
          </div>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
        <ItemList order={order} role={role} busy={busy} run={run} />

        <aside className="space-y-4">
          {role === 'buyer' && order.status === 'open' && <QuotesPanel order={order} busy={busy} run={run} />}

          {order.quote && (
            <section className={`${panel} p-5`} aria-labelledby="errand-price-title">
              <h2 id="errand-price-title" className="mb-2 text-base font-semibold text-slate-900 dark:text-white">Price</h2>
              <Breakdown itemsPence={order.itemsTotalPence ?? order.itemsEstimatePence} quote={order.quote} estimate={order.itemsTotalPence == null} />
              {role === 'driver' && (
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  You receive {formatPence(errandBreakdown(order.itemsTotalPence ?? order.itemsEstimatePence, order.quote).driverReceives)} in your KonnectS balance once the customer pays, including the shopping you paid for.
                </p>
              )}
              {role === 'buyer' && order.status === 'awaiting_payment' && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void run('pay', async () => {
                    const url = await startErrandCheckout(order.id, `${window.location.origin}${ridesPath({ view: 'errand', id: order.id })}`);
                    window.location.assign(url);
                  })}
                  className={`${primaryButton} mt-3 w-full`}
                >
                  {busy === 'pay' ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <CreditCard size={16} aria-hidden="true" />}
                  Pay {formatPence(errandBreakdown(order.itemsTotalPence ?? 0, order.quote).totalCharge)}
                </button>
              )}
              {order.payment?.status === 'paid' && (
                <p className="mt-2 flex items-center gap-1.5 text-sm font-medium text-emerald-700 dark:text-emerald-400"><Check size={16} aria-hidden="true" /> Paid {formatPence(order.payment.totalPence)}</p>
              )}
            </section>
          )}

          {(order.receipts?.length ?? 0) > 0 && <Receipts paths={order.receipts ?? []} />}

          {role === 'driver' && (order.status === 'shopping' || order.status === 'awaiting_payment') && (
            <ReceiptPanel order={order} uid={uid} busy={busy} run={run} />
          )}

          {(step || (role === 'driver' && driverCanCancel(order.status)) || (role === 'buyer' && buyerCanCancel(order.status))) && (
            <section className={`${panel} space-y-2 p-5`}>
              {step && (
                <button type="button" disabled={busy !== null} onClick={() => void run('step', () => setErrandStatus(order.id, step.status as 'shopping' | 'delivered'), step.status === 'delivered' ? 'Marked as delivered. Thank you!' : 'Shopping started. Tick items off as you go.')} className={`${primaryButton} w-full`}>
                  {busy === 'step' && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                  {step.label}
                </button>
              )}
              {role === 'buyer' && buyerCanCancel(order.status) && (
                <ConfirmButton label="Cancel request" confirmLabel="Yes, cancel" question={order.driverId ? `Cancel? ${order.driverName || 'Your driver'} will be told.` : 'Cancel this request?'} onConfirm={() => void run('cancel', () => cancelAsBuyer(order), 'Request cancelled.')} disabled={busy !== null}>
                  <X size={16} aria-hidden="true" />
                </ConfirmButton>
              )}
              {role === 'driver' && driverCanCancel(order.status) && (
                <ConfirmButton label="I can't do this job" confirmLabel="Cancel job" question="Cancel this job? The customer is told and can ask again." onConfirm={() => void run('cancel', () => cancelAsDriver(order.id), 'Job cancelled.')} disabled={busy !== null}>
                  <X size={16} aria-hidden="true" />
                </ConfirmButton>
              )}
              {role === 'driver' && order.status === 'accepted' && (
                <p className="text-xs text-slate-500 dark:text-slate-400">You pay at the till. The customer pays you back, with your fees, through KonnectS once you upload the receipt.</p>
              )}
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

type Run = (key: string, fn: () => Promise<void>, done?: string) => Promise<void>;

function ItemList({ order, role, busy, run }: { order: ErrandOrder; role: 'buyer' | 'driver'; busy: string | null; run: Run }) {
  const picked = order.picked ?? {};
  const canTick = role === 'driver' && order.status === 'shopping';
  const done = order.items.filter((i) => picked[i.id]).length;
  return (
    <section className={`${panel} p-5`} aria-labelledby="errand-items-title">
      <h2 id="errand-items-title" className="flex items-baseline justify-between text-base font-semibold text-slate-900 dark:text-white">
        Shopping list
        <span className="text-sm font-normal text-slate-500">{done > 0 ? `${done} of ${order.items.length} picked` : `${order.items.length} items`}</span>
      </h2>
      <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
        {order.items.map((item) => (
          <li key={item.id} className="flex items-start gap-3 py-2.5">
            {canTick ? (
              <input
                type="checkbox"
                className="mt-1 h-5 w-5 shrink-0 accent-indigo-600"
                checked={Boolean(picked[item.id])}
                disabled={busy !== null}
                onChange={(e) => void run('pick', () => setPicked(order.id, { ...picked, [item.id]: e.target.checked }))}
                aria-label={`Picked ${item.name}`}
              />
            ) : (
              <span className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${picked[item.id] ? 'bg-emerald-600 text-white' : 'border border-slate-300 dark:border-slate-600'}`} aria-label={picked[item.id] ? 'Picked' : 'Not picked yet'}>
                {picked[item.id] && <Check size={12} aria-hidden="true" />}
              </span>
            )}
            <div className="min-w-0 text-sm">
              <p className={`text-slate-900 dark:text-white ${picked[item.id] ? 'line-through decoration-slate-400' : ''}`}><span className="font-semibold">{item.qty} ×</span> {item.name}</p>
              {item.note && <p className="text-xs text-slate-500 dark:text-slate-400">{item.note}</p>}
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Customer's estimate: {formatPence(order.itemsEstimatePence)}</p>
    </section>
  );
}

function QuotesPanel({ order, busy, run }: { order: ErrandOrder; busy: string | null; run: Run }) {
  const [retry, setRetry] = useState(0);
  const feed = useFeed<ErrandQuote[]>(`quotes:${order.id}:${retry}`, (onData, onError) => watchQuotes(order.id, onData, onError));
  const offered = useMemo(
    () => (feed.data ?? []).filter((q) => q.status === 'offered')
      .sort((a, b) => errandBreakdown(order.itemsEstimatePence, a).totalCharge - errandBreakdown(order.itemsEstimatePence, b).totalCharge),
    [feed.data, order.itemsEstimatePence],
  );
  return (
    <section className={`${panel} p-5`} aria-labelledby="errand-quotes-title">
      <h2 id="errand-quotes-title" className="text-base font-semibold text-slate-900 dark:text-white">Driver quotes</h2>
      {feed.error ? (
        <ErrorPanel message="We couldn't load quotes." onRetry={() => setRetry((n) => n + 1)} />
      ) : !feed.data ? (
        <p className="mt-2 flex items-center gap-2 text-sm text-slate-500"><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Loading…</p>
      ) : offered.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">No quotes yet. Approved drivers nearby can see your request now; quotes appear here as they arrive.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {offered.map((q) => (
            <li key={q.driverId} className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
              <div className="mb-2 flex items-baseline justify-between gap-2">
                <p className="font-semibold text-slate-900 dark:text-white">{q.driverName}</p>
                <p className="text-xs text-slate-500">{blocksLabel(q.timeBlocks)}</p>
              </div>
              {q.note && <p className="mb-2 text-sm text-slate-600 dark:text-slate-300">“{q.note}”</p>}
              <Breakdown itemsPence={order.itemsEstimatePence} quote={q} estimate />
              <button type="button" disabled={busy !== null} onClick={() => void run(`accept:${q.driverId}`, () => acceptQuote(order.id, q), `${q.driverName} will do your shopping.`)} className={`${primaryButton} mt-3 w-full`}>
                {busy === `accept:${q.driverId}` && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                Choose {q.driverName.split(' ')[0]}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">Nothing is charged now. You pay the real receipt total plus these fees after the driver has shopped.</p>
    </section>
  );
}

function ReceiptPanel({ order, uid, busy, run }: { order: ErrandOrder; uid: string; busy: string | null; run: Run }) {
  const [total, setTotal] = useState(poundsInput(order.itemsTotalPence ?? null));
  const [paths, setPaths] = useState<string[]>(order.receipts ?? []);
  const [problem, setProblem] = useState('');
  const totalPence = parsePounds(total);

  const add = async (files: FileList | null) => {
    setProblem('');
    const list = Array.from(files ?? []).slice(0, MAX_RECEIPTS - paths.length);
    for (const f of list) {
      const p = receiptProblem(f);
      if (p) { setProblem(`${f.name}: ${p}`); return; }
    }
    await run('upload', async () => {
      const added: string[] = [];
      for (const f of list) added.push(await uploadReceipt(uid, order.id, f));
      setPaths((cur) => [...cur, ...added].slice(0, MAX_RECEIPTS));
    }, list.length ? 'Receipt added.' : undefined);
  };

  const ready = paths.length > 0 && totalPence != null && totalPence <= 50000;
  return (
    <section className={`${panel} space-y-3 p-5`} aria-labelledby="errand-receipt-title">
      <h2 id="errand-receipt-title" className="text-base font-semibold text-slate-900 dark:text-white">Receipt</h2>
      <p className="text-sm text-slate-500 dark:text-slate-400">Photograph the till receipt and enter its total. The customer checks it before paying.</p>
      <label className={`${secondaryButton} w-full ${paths.length >= MAX_RECEIPTS || busy !== null ? 'pointer-events-none opacity-50' : ''}`}>
        {busy === 'upload' ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Camera size={16} aria-hidden="true" />}
        {paths.length ? 'Add another photo' : 'Add receipt photo'}
        <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,application/pdf" capture="environment" multiple className="sr-only" onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
      </label>
      {paths.length > 0 && <p className="text-xs text-emerald-700 dark:text-emerald-400">{paths.length} receipt file{paths.length > 1 ? 's' : ''} attached.</p>}
      <label className="block text-sm">
        <span className="font-semibold text-slate-900 dark:text-white">Receipt total</span>
        <span className="mt-1 flex items-center rounded-xl border border-slate-200 bg-white pl-3 dark:border-slate-700 dark:bg-slate-950">
          <span className="text-slate-500" aria-hidden="true">£</span>
          <input className="w-full rounded-xl bg-transparent px-2 py-2.5 text-sm focus:outline-none" inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} placeholder="0.00" />
        </span>
      </label>
      {problem && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{problem}</p>}
      <button
        type="button"
        disabled={!ready || busy !== null}
        onClick={() => void run('receipt', () => submitReceipt(order.id, totalPence ?? 0, paths, order.picked ?? {}), 'Sent. The customer can now pay.')}
        className={`${primaryButton} w-full`}
      >
        {busy === 'receipt' && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
        {order.status === 'awaiting_payment' ? 'Update receipt total' : 'Send receipt to customer'}
      </button>
    </section>
  );
}

function Receipts({ paths }: { paths: string[] }) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    for (const p of paths) {
      receiptUrl(p).then((u) => { if (alive) setUrls((cur) => ({ ...cur, [p]: u })); }).catch((err) => console.warn('[errands] receipt link failed', err));
    }
    return () => { alive = false; };
  }, [paths]);
  return (
    <section className={`${panel} p-5`} aria-labelledby="errand-receipts-title">
      <h2 id="errand-receipts-title" className="mb-2 text-base font-semibold text-slate-900 dark:text-white">Receipts</h2>
      <ul className="grid grid-cols-3 gap-2">
        {paths.map((p, i) => (
          <li key={p}>
            {urls[p] ? (
              p.endsWith('.pdf') ? (
                <a href={urls[p]} target="_blank" rel="noopener noreferrer" className="flex aspect-square items-center justify-center rounded-lg border border-slate-200 text-xs dark:border-slate-700"><FileText size={20} aria-hidden="true" /><span className="sr-only">Receipt {i + 1} (PDF)</span></a>
              ) : (
                <a href={urls[p]} target="_blank" rel="noopener noreferrer"><img src={urls[p]} alt={`Receipt ${i + 1}`} className="aspect-square w-full rounded-lg object-cover" /></a>
              )
            ) : (
              <span className="block aspect-square animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" aria-label="Loading receipt" />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
