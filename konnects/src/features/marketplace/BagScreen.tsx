import { useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, ImageOff, Loader2, Lock, ShoppingBag, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router';
import { useAuth } from '../../contexts/AuthContext';
import { marketplacePath } from '../../routes';
import { haptics } from '../../utils/haptics';
import { useAsyncResource } from '../showcase/useAsyncResource';
import { useProfiles } from '../showcase/useProfiles';
import { EmptyState, ErrorPanel, panel, primaryButton, secondaryButton } from '../showcase/ui';
import { checkoutErrorMessage, friendlyLoadError, getListingsByIds, startCheckout } from './listingService';
import { bagTotals, checkBag, DELIVERY_GBP, money, priceLabel, statusLabel, type DeliveryMethod } from './model';

export const PENDING_ORDER_KEY = 'konnects.pendingOrder';

export interface CheckoutResult {
  kind: 'done' | 'cancelled';
  total?: number;
  count?: number;
}

interface Props {
  ids: string[];
  onRemove: (id: string) => void;
  result: CheckoutResult | null;
  onDismissResult: () => void;
}

const DELIVERY_OPTIONS: { value: DeliveryMethod; title: string; hint: string }[] = [
  { value: 'individual', title: 'Standard delivery', hint: 'Delivered on its own.' },
  { value: 'group', title: 'Group delivery', hint: 'Shares a run with other local orders. Cheaper, may take a little longer.' },
  { value: 'collect', title: 'Collect from seller', hint: 'No delivery fee. Pay in app only — no cash. Show your QR when you collect.' },
];

export function BagScreen({ ids, onRemove, result, onDismissResult }: Props) {
  const { user, requireUserMode } = useAuth();
  const navigate = useNavigate();
  // Load once per visit (the bag only shrinks while it is open), then filter locally so removing an item doesn't reload.
  const [loadKey] = useState(() => (ids.length ? ids.join(',') : null));
  const { data, error, loading, reload } = useAsyncResource(loadKey, () => getListingsByIds(loadKey ? loadKey.split(',') : []));
  const items = useMemo(() => (data ?? []).filter((l) => ids.includes(l.id)), [data, ids]);
  const missing = data ? ids.filter((id) => loadKey?.split(',').includes(id) && !data.some((l) => l.id === id)) : [];
  const { profiles } = useProfiles(items.map((i) => i.sellerId));
  const [method, setMethod] = useState<DeliveryMethod>('individual');
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);

  const check = checkBag(items, user?.uid ?? null);
  const totals = bagTotals(items, method);
  const sellerName = items[0] ? profiles.get(items[0].sellerId)?.fullName ?? null : null;

  const pay = async () => {
    if (!requireUserMode('buy') || check.problem || paying) return;
    haptics.heavy();
    setPayError(null);
    setPaying(true);
    try {
      sessionStorage.setItem(PENDING_ORDER_KEY, JSON.stringify({ itemIds: items.map((i) => i.id), total: totals.total, count: items.length }));
      const url = await startCheckout(items.map((i) => i.id), method, window.location.origin + marketplacePath({ view: 'bag' }));
      window.location.assign(url); // Stripe's secure card page
    } catch (err) {
      sessionStorage.removeItem(PENDING_ORDER_KEY);
      console.error('[marketplace] checkout failed', err);
      setPayError(checkoutErrorMessage(err));
      setPaying(false);
    }
  };

  return (
    <div className="space-y-5">
      {result && (
        <div role="status" className={`flex items-start gap-3 rounded-2xl px-4 py-3 ${result.kind === 'done' ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'}`}>
          {result.kind === 'done' ? <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-emerald-600" aria-hidden="true" /> : <AlertCircle size={20} className="mt-0.5 shrink-0" aria-hidden="true" />}
          <div className="min-w-0 flex-1 text-sm">
            {result.kind === 'done' ? (
              <>
                <p className="font-semibold">Payment received{result.total ? ` · ${money(result.total)}` : ''}</p>
                <p className="mt-0.5">Your order is with the seller. Message them from the listing if you have any questions.</p>
              </>
            ) : (
              <p>Payment cancelled. Nothing was charged.</p>
            )}
          </div>
          <button type="button" onClick={onDismissResult} className="text-sm font-medium underline-offset-2 hover:underline cursor-pointer">Dismiss</button>
        </div>
      )}

      {ids.length === 0 ? (
        <EmptyState icon={<ShoppingBag size={22} />} title="Your bag is empty">
          <p>Add items you want to buy, then pay for them together.</p>
          <button type="button" onClick={() => navigate(marketplacePath({ view: 'browse' }))} className={`${secondaryButton} mt-4`}>Browse the marketplace</button>
        </EmptyState>
      ) : error ? (
        <ErrorPanel message={friendlyLoadError(error, "We couldn't load your bag. Please try again.")} onRetry={reload} />
      ) : loading && !data ? (
        <div className="flex min-h-[30vh] items-center justify-center text-slate-400" aria-busy="true"><Loader2 className="animate-spin" size={24} aria-label="Loading your bag" /></div>
      ) : (
        <div className="grid gap-6 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] md:items-start">
          <section aria-labelledby="bag-items" className="space-y-3">
            <h2 id="bag-items" className="text-base font-semibold text-slate-900 dark:text-white">
              {items.length} {items.length === 1 ? 'item' : 'items'}{sellerName && check.problem === null ? ` from ${sellerName}` : ''}
            </h2>
            {items.map((item) => {
              const blocked = check.unavailable.includes(item.id);
              const status = statusLabel(item.status);
              return (
                <div key={item.id} className={`${panel} flex gap-3 p-3 ${blocked ? 'border-rose-200 dark:border-rose-900' : ''}`}>
                  <button type="button" onClick={() => navigate(marketplacePath({ view: 'item', itemId: item.id }))} className="h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-slate-100 cursor-pointer dark:bg-slate-800" aria-label={`Open ${item.title}`}>
                    {item.images[0] ? <img src={item.images[0]} alt="" className="h-full w-full object-cover" /> : <span className="flex h-full w-full items-center justify-center text-slate-400"><ImageOff size={20} /></span>}
                  </button>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <p className="line-clamp-2 text-sm font-medium text-slate-900 dark:text-white">{item.title}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{profiles.get(item.sellerId)?.fullName ?? 'KonnectS seller'}</p>
                    {blocked && <p className="mt-1 text-xs font-semibold text-rose-600">{status ?? (item.sellerId === user?.uid ? 'Your own listing' : 'Arrange in chat: not payable by card')}</p>}
                    <div className="mt-auto flex items-center justify-between pt-1">
                      <span className="text-sm font-semibold text-slate-900 dark:text-white">{priceLabel(item)}</span>
                      <button type="button" onClick={() => onRemove(item.id)} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-500 hover:bg-rose-50 hover:text-rose-600 cursor-pointer">
                        <Trash2 size={14} aria-hidden="true" /> Remove
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
            {missing.length > 0 && (
              <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-100 px-3 py-2.5 text-sm text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                <span>{missing.length === 1 ? 'One item was removed by its seller.' : `${missing.length} items were removed by their sellers.`}</span>
                <button type="button" onClick={() => missing.forEach(onRemove)} className="font-medium text-indigo-600 hover:underline cursor-pointer">Clear</button>
              </div>
            )}
          </section>

          <section aria-labelledby="bag-checkout" className="space-y-4">
            <h2 id="bag-checkout" className="text-base font-semibold text-slate-900 dark:text-white">Delivery or collection</h2>
            <div className="space-y-2" role="radiogroup" aria-label="Delivery">
              {DELIVERY_OPTIONS.map((o) => (
                <label key={o.value} className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-4 transition ${method === o.value ? 'border-indigo-600 bg-indigo-50/60 dark:bg-indigo-950/40' : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900'}`}>
                  <input type="radio" name="delivery" checked={method === o.value} onChange={() => setMethod(o.value)} className="mt-1 h-4 w-4 accent-indigo-600" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-white">{o.title}</span>
                      <span className="text-sm font-semibold text-slate-900 dark:text-white">{money(DELIVERY_GBP[o.value])}</span>
                    </span>
                    <span className="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">{o.hint}</span>
                  </span>
                </label>
              ))}
            </div>

            <div className={`${panel} space-y-2 p-4 text-sm`}>
              <div className="flex justify-between text-slate-600 dark:text-slate-300"><span>Items</span><span>{money(totals.subtotal)}</span></div>
              <div className="flex justify-between text-slate-600 dark:text-slate-300"><span>Delivery</span><span>{money(totals.delivery)}</span></div>
              <div className="flex justify-between border-t border-slate-100 pt-2 text-base font-semibold text-slate-900 dark:border-slate-800 dark:text-white"><span>Total</span><span>{money(totals.total)}</span></div>
            </div>

            {(check.problem || payError) && (
              <p role="alert" className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />{payError ?? check.problem}
              </p>
            )}

            <button type="button" onClick={() => void pay()} disabled={Boolean(check.problem) || paying} className={`${primaryButton} w-full`}>
              {paying ? <><Loader2 size={16} className="animate-spin" aria-hidden="true" />Opening secure payment…</> : <><Lock size={16} aria-hidden="true" />Pay {money(totals.total)}</>}
            </button>
            <p className="text-center text-xs text-slate-500 dark:text-slate-400">Card payment by Stripe. KonnectS never sees your card details.</p>
          </section>
        </div>
      )}
    </div>
  );
}
