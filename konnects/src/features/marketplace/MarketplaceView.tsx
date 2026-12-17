import { useEffect, useState } from 'react';
import { Heart, Plus, ShoppingBag, Store } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router';
import { useAuth } from '../../contexts/AuthContext';
import { marketplacePath, parseMarketplacePath, type MarketplaceRoute } from '../../routes';
import { haptics } from '../../utils/haptics';
import { useVoiceAction } from '../../voice/voiceActions';
import { payloadString } from '../auth/pendingIntent';
import { useResumeIntent } from '../auth/useResumeIntent';
import { useToast } from '../profile/useToast';
import { useAsyncResource } from '../showcase/useAsyncResource';
import { useProfiles } from '../showcase/useProfiles';
import { CardSkeleton, EmptyState, ErrorPanel, gridClass, pageClass, primaryButton, secondaryButton } from '../showcase/ui';
import { BagScreen, PENDING_ORDER_KEY, type CheckoutResult } from './BagScreen';
import { BrowseScreen } from './BrowseScreen';
import { ListingCard } from './ListingCard';
import { ListingDetailScreen } from './ListingDetailScreen';
import { ListingFormSheet } from './ListingFormSheet';
import { friendlyError, friendlyLoadError, getListing, getListingsByIds, setSaved, subscribeMine } from './listingService';
import { addToBagIds, canPayByCard, isBuyable, type Listing } from './model';
import { OfferSheet } from './OfferSheet';

const BAG_KEY = 'konnects_marketplace_bag_v1';

/** What Stripe sent the buyer back with (?checkout=done|cancelled), read once when the page opens. */
function readCheckoutReturn(): { result: CheckoutResult | null; paidIds: string[] } {
  const outcome = new URLSearchParams(window.location.search).get('checkout');
  if (outcome !== 'done' && outcome !== 'cancelled') return { result: null, paidIds: [] };
  if (outcome === 'cancelled') return { result: { kind: 'cancelled' }, paidIds: [] };
  try {
    const saved = JSON.parse(sessionStorage.getItem(PENDING_ORDER_KEY) || 'null');
    return {
      result: { kind: 'done', total: Number(saved?.total) || undefined, count: Number(saved?.count) || undefined },
      paidIds: Array.isArray(saved?.itemIds) ? saved.itemIds.filter((x: unknown) => typeof x === 'string') : [],
    };
  } catch {
    return { result: { kind: 'done' }, paidIds: [] };
  }
}

function readBag(paid: string[]): string[] {
  try {
    const ids = JSON.parse(localStorage.getItem(BAG_KEY) || '[]');
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string' && !paid.includes(x)) : [];
  } catch {
    return [];
  }
}

interface Props {
  onChat?: (uid: string, name: string) => void;
}

/**
 * The Marketplace tab. The URL decides the screen (see parseMarketplacePath
 * in routes.ts), so listings can be shared and the back button works.
 */
export function MarketplaceView({ onChat }: Props) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user, profile, requireAccount, requireUserMode, requireWorkerMode } = useAuth();
  const { toast, ToastHost } = useToast();
  const route: MarketplaceRoute = parseMarketplacePath(pathname) ?? { view: 'browse' };

  const [checkoutReturn] = useState(readCheckoutReturn);
  const [checkoutResult, setCheckoutResult] = useState<CheckoutResult | null>(checkoutReturn.result);
  const [bag, setBag] = useState<string[]>(() => readBag(checkoutReturn.paidIds));
  const [form, setForm] = useState<{ listing: Listing | null; title?: string } | null>(null);
  const [offer, setOffer] = useState<{ listing: Listing; sellerName: string } | null>(null);

  useEffect(() => {
    try { localStorage.setItem(BAG_KEY, JSON.stringify(bag)); } catch { /* storage blocked */ }
  }, [bag]);

  // Back from Stripe: show the outcome on the bag screen and tidy the address bar.
  useEffect(() => {
    if (!checkoutReturn.result) return;
    sessionStorage.removeItem(PENDING_ORDER_KEY);
    navigate(marketplacePath({ view: 'bag' }), { replace: true });
  }, [checkoutReturn, navigate]);

  const isGuest = !user || user.isAnonymous;
  const savedIds = profile?.savedItems ?? [];

  const toggleSave = async (listing: Listing) => {
    if (!requireAccount()) return;
    if (!user) return;
    const saving = !savedIds.includes(listing.id);
    haptics.light();
    try {
      await setSaved(user.uid, listing.id, saving);
      toast.success(saving ? 'Saved. Find it under Saved.' : 'Removed from saved.');
    } catch (err) {
      console.error('[marketplace] save failed', err);
      toast.error(friendlyError(err, "We couldn't update your saved items. Please try again."));
    }
  };

  const addToBag = (listing: Listing) => {
    if (!requireUserMode('buy', { kind: 'market-cart', tab: 'marketplace', payload: { itemId: listing.id } })) return;
    if (user && listing.sellerId === user.uid) return;
    if (!isBuyable(listing) || !canPayByCard(listing)) {
      toast.info('This item can’t be paid by card. Message the seller instead.');
      return;
    }
    haptics.success();
    setBag((cur) => addToBagIds(cur, listing.id));
    toast.success('Added to your bag.');
  };

  const openOffer = (listing: Listing, sellerName: string) => {
    if (!requireUserMode('buy', { kind: 'market-offer', tab: 'marketplace', payload: { itemId: listing.id } })) return;
    setOffer({ listing, sellerName });
  };

  const openSell = (title?: string) => {
    if (!requireWorkerMode('sell')) return;
    setForm({ listing: null, title });
  };

  // A guest who tapped "Add to bag" or "Make offer" and then signed in carries on where they were.
  useResumeIntent('market-cart', (p) => {
    const id = payloadString(p, 'itemId');
    if (!id) return;
    void getListing(id).then((l) => { if (l) addToBag(l); }).catch(() => {});
  });
  useResumeIntent('market-offer', (p) => {
    const id = payloadString(p, 'itemId');
    if (!id) return;
    void getListing(id).then((l) => { if (l && isBuyable(l)) openOffer(l, 'The seller'); }).catch(() => {});
  });

  // "KonnectS, buy a sofa" / "KonnectS, sell my bike".
  useVoiceAction((action) => {
    if (action.type === 'search' && action.tab === 'marketplace') {
      navigate(`${marketplacePath({ view: 'browse' })}?q=${encodeURIComponent(action.term)}`);
      return true;
    }
    if (action.type === 'sell') {
      openSell(action.term ? action.term.replace(/^./, (c) => c.toUpperCase()) : undefined);
      return true;
    }
    return false;
  });

  const open = (id: string) => navigate(marketplacePath({ view: 'item', itemId: id }));
  const listView = route.view === 'browse' || route.view === 'saved' || route.view === 'mine';

  let screen;
  switch (route.view) {
    case 'item':
      screen = (
        <ListingDetailScreen
          key={route.itemId}
          itemId={route.itemId}
          toast={toast}
          isSaved={savedIds.includes(route.itemId)}
          onToggleSave={(l) => void toggleSave(l)}
          inBag={bag.includes(route.itemId)}
          onAddToBag={addToBag}
          onOffer={openOffer}
          onEdit={(l) => setForm({ listing: l })}
          onChat={onChat}
        />
      );
      break;
    case 'bag':
      screen = (
        <BagScreen
          ids={bag}
          onRemove={(id) => setBag((cur) => cur.filter((x) => x !== id))}
          result={checkoutResult}
          onDismissResult={() => setCheckoutResult(null)}
        />
      );
      break;
    case 'saved':
      screen = isGuest ? (
        <EmptyState icon={<Heart size={22} />} title="Save items you like">
          <p>Create an account to keep a list of items and come back to them later.</p>
          <button type="button" onClick={() => requireAccount()} className={`${primaryButton} mt-4`}>Sign in or create account</button>
        </EmptyState>
      ) : (
        <SavedScreen key={profile ? 'ready' : 'waiting'} ready={Boolean(profile)} ids={savedIds} onOpen={open} onToggleSave={(l) => void toggleSave(l)} />
      );
      break;
    case 'mine':
      screen = isGuest || !user ? (
        <EmptyState icon={<Store size={22} />} title="Sell to people nearby">
          <p>Create an account, switch to worker mode and list things you no longer need.</p>
          <button type="button" onClick={() => requireAccount()} className={`${primaryButton} mt-4`}>Sign in or create account</button>
        </EmptyState>
      ) : (
        <MyListingsScreen uid={user.uid} onOpen={open} onSell={() => openSell()} />
      );
      break;
    default:
      screen = <BrowseScreen savedIds={savedIds} onToggleSave={(l) => void toggleSave(l)} onOpen={open} />;
  }

  return (
    <div className={pageClass}>
      {ToastHost}
      {route.view !== 'item' && (
        <header className="mb-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold leading-tight text-slate-900 dark:text-white">{route.view === 'bag' ? 'Your bag' : 'Marketplace'}</h1>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                {route.view === 'bag' ? 'Pay for items from one seller at a time.' : 'Buy and sell with people nearby.'}
              </p>
            </div>
            <div className="flex gap-2">
              {route.view === 'bag' ? (
                <button type="button" onClick={() => navigate(marketplacePath({ view: 'browse' }))} className={secondaryButton}>Keep browsing</button>
              ) : (
                <button type="button" onClick={() => navigate(marketplacePath({ view: 'bag' }))} className={`${secondaryButton} relative`} aria-label={`Bag, ${bag.length} ${bag.length === 1 ? 'item' : 'items'}`}>
                  <ShoppingBag size={18} aria-hidden="true" />
                  <span className="hidden sm:inline">Bag</span>
                  {bag.length > 0 && (
                    <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-indigo-600 px-1.5 text-[11px] font-semibold text-white">{bag.length}</span>
                  )}
                </button>
              )}
              <button type="button" onClick={() => openSell()} className={primaryButton}>
                <Plus size={18} aria-hidden="true" /> Sell
              </button>
            </div>
          </div>

          {listView && (
            <div className="flex max-w-sm rounded-xl bg-slate-100 p-1 dark:bg-slate-800" role="tablist" aria-label="Marketplace sections">
              {([
                ['browse', 'Browse'],
                ['saved', `Saved${savedIds.length ? ` (${savedIds.length})` : ''}`],
                ['mine', 'My listings'],
              ] as const).map(([view, label]) => (
                <button
                  key={view}
                  type="button"
                  role="tab"
                  aria-selected={route.view === view}
                  onClick={() => navigate(marketplacePath({ view }))}
                  className={`flex-1 rounded-lg py-2 text-sm font-medium transition-colors cursor-pointer ${
                    route.view === view ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white' : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </header>
      )}

      {screen}

      {form && (
        <ListingFormSheet
          listing={form.listing}
          initialTitle={form.title}
          onClose={() => setForm(null)}
          onSaved={(id, isNew) => {
            setForm(null);
            toast.success(isNew ? 'Your item is live.' : 'Listing updated.');
            if (isNew) navigate(marketplacePath({ view: 'item', itemId: id }));
          }}
        />
      )}
      {offer && (
        <OfferSheet
          listing={offer.listing}
          sellerName={offer.sellerName}
          onClose={() => setOffer(null)}
          onSent={() => {
            const { listing, sellerName } = offer;
            setOffer(null);
            toast.success('Offer sent.');
            onChat?.(listing.sellerId, sellerName === 'The seller' ? 'Seller' : sellerName);
          }}
        />
      )}
    </div>
  );
}

function SavedScreen({ ready, ids, onOpen, onToggleSave }: { ready: boolean; ids: string[]; onOpen: (id: string) => void; onToggleSave: (l: Listing) => void }) {
  // Load once per visit (only removals happen here), then filter locally so un-saving doesn't reload the list.
  const [loadKey] = useState(() => (ready && ids.length ? ids.join(',') : null));
  const { data, error, reload } = useAsyncResource(loadKey, () => getListingsByIds(loadKey ? loadKey.split(',') : []));
  const items = (data ?? []).filter((l) => ids.includes(l.id) && l.status !== 'deleted' && l.status !== 'hidden');
  const { profiles } = useProfiles(items.map((l) => l.sellerId));

  if (!ready) return <div className={gridClass}>{Array.from({ length: 4 }, (_, i) => <CardSkeleton key={i} />)}</div>;
  if (error) return <ErrorPanel message={friendlyLoadError(error, "We couldn't load your saved items. Please try again.")} onRetry={reload} />;
  if (loadKey && !data) return <div className={gridClass} aria-busy="true">{Array.from({ length: 4 }, (_, i) => <CardSkeleton key={i} />)}</div>;
  if (items.length === 0) {
    return (
      <EmptyState icon={<Heart size={22} />} title="No saved items">
        <p>Tap the heart on any listing to keep it here.</p>
      </EmptyState>
    );
  }
  return (
    <ul className={gridClass}>
      {items.map((l) => (
        <li key={l.id} className="flex">
          <ListingCard listing={l} seller={profiles.get(l.sellerId) ?? null} onOpen={() => onOpen(l.id)} saved onToggleSave={() => onToggleSave(l)} />
        </li>
      ))}
    </ul>
  );
}

function MyListingsScreen({ uid, onOpen, onSell }: { uid: string; onOpen: (id: string) => void; onSell: () => void }) {
  const [items, setItems] = useState<Listing[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => subscribeMine(
    uid,
    (list) => { setItems(list); setError(null); },
    (err) => { console.error('[marketplace] my listings failed', err); setError(err); },
  ), [uid, attempt]);

  if (error) return <ErrorPanel message={friendlyLoadError(error, "We couldn't load your listings. Please try again.")} onRetry={() => setAttempt((n) => n + 1)} />;
  if (items === null) return <div className={gridClass} aria-busy="true">{Array.from({ length: 4 }, (_, i) => <CardSkeleton key={i} />)}</div>;
  if (items.length === 0) {
    return (
      <EmptyState icon={<Store size={22} />} title="You haven't listed anything yet">
        <p>Snap a few photos, set a price and people nearby can buy it.</p>
        <button type="button" onClick={onSell} className={`${primaryButton} mt-4`}><Plus size={18} aria-hidden="true" /> Sell an item</button>
      </EmptyState>
    );
  }
  const live = items.filter((l) => l.status === 'available').length;
  return (
    <div className="space-y-3">
      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
        {items.length} {items.length === 1 ? 'listing' : 'listings'} · {live} live. Open one to edit it or mark it reserved or sold.
      </p>
      <ul className={gridClass}>
        {items.map((l) => (
          <li key={l.id} className="flex">
            <ListingCard listing={l} seller={null} onOpen={() => onOpen(l.id)} variant="seller" />
          </li>
        ))}
      </ul>
    </div>
  );
}
