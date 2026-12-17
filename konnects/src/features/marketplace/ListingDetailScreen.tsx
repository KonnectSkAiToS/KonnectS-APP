import { useEffect, useState } from 'react';
import {
  ArrowLeft, Check, ChevronLeft, ChevronRight, Heart, ImageOff, Loader2, MapPin, MessageCircle, Pencil, Share2,
  ShieldCheck, ShoppingBag, Tag, Trash2,
} from 'lucide-react';
import { useNavigate } from 'react-router';
import { useAuth } from '../../contexts/AuthContext';
import { marketplacePath } from '../../routes';
import type { ToastApi } from '../profile/useToast';
import { useBack } from '../showcase/helpers';
import { useProfiles } from '../showcase/useProfiles';
import { Avatar, EmptyState, ErrorPanel, panel, primaryButton, RatingLine, secondaryButton, VerifiedTick } from '../showcase/ui';
import { friendlyError, friendlyLoadError, setListingStatus, subscribeListing } from './listingService';
import {
  addRecentlyViewed, canPayByCard, categoryLabel, CONDITION_LABELS, isBuyable, postedLabel, priceLabel,
  RECENTLY_VIEWED_KEY, statusLabel, type Listing,
} from './model';

interface Props {
  itemId: string;
  toast: ToastApi;
  isSaved: boolean;
  onToggleSave: (listing: Listing) => void;
  inBag: boolean;
  onAddToBag: (listing: Listing) => void;
  onOffer: (listing: Listing, sellerName: string) => void;
  onEdit: (listing: Listing) => void;
  onChat?: (uid: string, name: string) => void;
}

type OwnStatus = 'available' | 'pending_pickup' | 'sold';
const OWN_STATUSES: { value: OwnStatus; label: string }[] = [
  { value: 'available', label: 'Live' },
  { value: 'pending_pickup', label: 'Reserved' },
  { value: 'sold', label: 'Sold' },
];

function rememberViewed(listing: Listing) {
  try {
    const prev = JSON.parse(localStorage.getItem(RECENTLY_VIEWED_KEY) || '[]');
    localStorage.setItem(RECENTLY_VIEWED_KEY, JSON.stringify(addRecentlyViewed(prev, listing)));
  } catch { /* storage blocked or full */ }
}

export function ListingDetailScreen({ itemId, toast, isSaved, onToggleSave, inBag, onAddToBag, onOffer, onEdit, onChat }: Props) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const back = useBack(marketplacePath({ view: 'browse' }));
  const [listing, setListing] = useState<Listing | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [photo, setPhoto] = useState(0);
  const [busyStatus, setBusyStatus] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => subscribeListing(
    itemId,
    (l) => { setListing(l); setError(null); },
    (err) => { console.error('[marketplace] listing failed to load', err); setError(friendlyLoadError(err, "We couldn't load this listing. Please try again.")); },
  ), [itemId, attempt]);

  const isOwner = Boolean(user && listing && listing.sellerId === user.uid);
  useEffect(() => { if (listing && !isOwner) rememberViewed(listing); }, [listing, isOwner]);

  const { profiles } = useProfiles(listing ? [listing.sellerId] : []);
  const seller = listing ? profiles.get(listing.sellerId) ?? null : null;
  const sellerName = seller?.fullName ?? 'the seller';

  if (error) return <div className="space-y-4"><BackButton onClick={back} /><ErrorPanel message={error} onRetry={() => setAttempt((n) => n + 1)} /></div>;
  if (listing === undefined) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-slate-400" aria-busy="true">
        <Loader2 className="animate-spin" size={24} aria-label="Loading listing" />
      </div>
    );
  }
  // Deleted and moderated listings stay visible to their seller only.
  if (listing === null || (!isOwner && (listing.status === 'deleted' || listing.status === 'hidden'))) {
    return (
      <div className="space-y-4">
        <BackButton onClick={back} />
        <EmptyState icon={<ImageOff size={22} />} title="This listing isn't available">
          <p>It may have been sold or removed by the seller.</p>
          <button type="button" onClick={() => navigate(marketplacePath({ view: 'browse' }))} className={`${secondaryButton} mt-4`}>Browse the marketplace</button>
        </EmptyState>
      </div>
    );
  }

  const images = listing.images;
  const current = images[Math.min(photo, images.length - 1)];
  const status = statusLabel(listing.status);
  const posted = postedLabel(listing.createdAt);
  const buyable = isBuyable(listing);

  const share = async () => {
    const url = `${window.location.origin}${marketplacePath({ view: 'item', itemId: listing.id })}`;
    const text = `${listing.title} for ${priceLabel(listing)} on KonnectS`;
    try {
      if (navigator.share) {
        await navigator.share({ title: listing.title, text, url });
      } else {
        await navigator.clipboard.writeText(url);
        toast.success('Link copied.');
      }
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') toast.error("Couldn't share this listing.");
    }
  };

  const changeStatus = async (next: OwnStatus | 'deleted') => {
    setBusyStatus(next);
    try {
      await setListingStatus(listing.id, next);
      if (next === 'deleted') {
        toast.success('Listing deleted.');
        navigate(marketplacePath({ view: 'mine' }), { replace: true });
        return;
      }
      toast.success(next === 'available' ? 'Your listing is live.' : next === 'sold' ? 'Marked as sold.' : 'Marked as reserved.');
    } catch (err) {
      console.error('[marketplace] status change failed', err);
      toast.error(friendlyError(err, "We couldn't update your listing. Please try again."));
    } finally {
      setBusyStatus(null);
      setConfirmDelete(false);
    }
  };

  return (
    <div className="space-y-4">
      <BackButton onClick={back} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-start">
        {/* Photos */}
        <div className="space-y-2">
          <div className="relative aspect-square w-full overflow-hidden rounded-2xl bg-slate-100 dark:bg-slate-800">
            {current ? (
              <img src={current} alt={listing.title} className="h-full w-full object-contain" />
            ) : (
              <span className="flex h-full w-full items-center justify-center text-slate-400"><ImageOff size={36} aria-label="No photo" /></span>
            )}
            {status && (
              <span className={`absolute left-3 top-3 rounded-full px-3 py-1 text-xs font-semibold text-white ${listing.status === 'hidden' ? 'bg-rose-600' : 'bg-slate-900/80'}`}>{status}</span>
            )}
            {images.length > 1 && (
              <>
                <button type="button" onClick={() => setPhoto((p) => (p - 1 + images.length) % images.length)} aria-label="Previous photo" className="absolute left-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-slate-800 shadow hover:bg-white cursor-pointer">
                  <ChevronLeft size={20} />
                </button>
                <button type="button" onClick={() => setPhoto((p) => (p + 1) % images.length)} aria-label="Next photo" className="absolute right-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-slate-800 shadow hover:bg-white cursor-pointer">
                  <ChevronRight size={20} />
                </button>
                <span className="absolute bottom-3 right-3 rounded-full bg-black/60 px-2.5 py-0.5 text-xs font-medium text-white">{photo + 1} / {images.length}</span>
              </>
            )}
          </div>
          {images.length > 1 && (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {images.map((src, i) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => setPhoto(i)}
                  aria-label={`Photo ${i + 1}`}
                  aria-current={i === photo}
                  className={`h-16 w-16 shrink-0 overflow-hidden rounded-xl border-2 transition cursor-pointer ${i === photo ? 'border-indigo-600' : 'border-transparent opacity-70 hover:opacity-100'}`}
                >
                  <img src={src} alt="" className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Details */}
        <div className="space-y-5">
          <div>
            <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
              {categoryLabel(listing.category)}{listing.condition ? ` · ${CONDITION_LABELS[listing.condition]}` : ''}
            </p>
            <h1 className="mt-1 text-2xl font-semibold leading-tight text-slate-900 dark:text-white">{listing.title}</h1>
            <p className="mt-2 text-2xl font-semibold text-slate-900 dark:text-white">{priceLabel(listing)}</p>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-500 dark:text-slate-400">
              {listing.area && <span className="inline-flex items-center gap-1"><MapPin size={14} aria-hidden="true" />{listing.area}</span>}
              {posted && <span>Posted {posted.charAt(0).toLowerCase()}{posted.slice(1)}</span>}
            </p>
          </div>

          {isOwner ? (
            <OwnerActions
              listing={listing}
              busyStatus={busyStatus}
              confirmDelete={confirmDelete}
              onEdit={() => onEdit(listing)}
              onStatus={(s) => void changeStatus(s)}
              onAskDelete={() => setConfirmDelete(true)}
              onCancelDelete={() => setConfirmDelete(false)}
              onShare={() => void share()}
            />
          ) : (
            <div className="space-y-2">
              {!buyable ? (
                <p className="rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                  This item is {status?.toLowerCase() ?? 'not available'}. You can still message the seller.
                </p>
              ) : canPayByCard(listing) ? (
                inBag ? (
                  <button type="button" onClick={() => navigate(marketplacePath({ view: 'bag' }))} className={`${primaryButton} w-full`}>
                    <Check size={18} aria-hidden="true" /> In your bag · View bag
                  </button>
                ) : (
                  <button type="button" onClick={() => onAddToBag(listing)} className={`${primaryButton} w-full`}>
                    <ShoppingBag size={18} aria-hidden="true" /> Add to bag
                  </button>
                )
              ) : (
                <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
                  {listing.isFree ? 'This item is free. Message the seller to arrange collection.' : 'Message the seller to arrange payment and collection.'}
                </p>
              )}
              <div className="grid grid-cols-2 gap-2">
                {buyable && canPayByCard(listing) && (
                  <button type="button" onClick={() => onOffer(listing, sellerName)} className={secondaryButton}>
                    <Tag size={16} aria-hidden="true" /> Make offer
                  </button>
                )}
                {onChat && (
                  <button
                    type="button"
                    onClick={() => onChat(listing.sellerId, seller?.fullName ?? 'Seller')}
                    className={`${buyable && canPayByCard(listing) ? secondaryButton : primaryButton} ${buyable && canPayByCard(listing) ? '' : 'col-span-2'}`}
                  >
                    <MessageCircle size={16} aria-hidden="true" /> Message seller
                  </button>
                )}
                <button type="button" onClick={() => onToggleSave(listing)} aria-pressed={isSaved} className={secondaryButton}>
                  <Heart size={16} aria-hidden="true" className={isSaved ? 'fill-rose-500 text-rose-500' : ''} /> {isSaved ? 'Saved' : 'Save'}
                </button>
                <button type="button" onClick={() => void share()} className={secondaryButton}>
                  <Share2 size={16} aria-hidden="true" /> Share
                </button>
              </div>
            </div>
          )}

          {/* Seller */}
          {!isOwner && (
            <section className={`${panel} flex items-center gap-3 p-4`} aria-label="Seller">
              <Avatar profile={seller} size={44} />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                  <span className="truncate">{seller?.fullName ?? 'KonnectS seller'}</span>
                  {seller?.verified && <VerifiedTick />}
                </p>
                {seller ? <RatingLine profile={seller} /> : <span className="text-xs text-slate-500">Seller details unavailable</span>}
              </div>
            </section>
          )}

          {/* Description */}
          <section>
            <h2 className="mb-2 text-base font-semibold text-slate-900 dark:text-white">Description</h2>
            {listing.description ? (
              <p className="whitespace-pre-line text-sm leading-relaxed text-slate-700 dark:text-slate-300">{listing.description}</p>
            ) : (
              <p className="text-sm text-slate-500">The seller didn't add a description. Message them to ask about the item.</p>
            )}
          </section>

          {!isOwner && (
            <p className="flex items-start gap-2 rounded-xl bg-slate-50 px-3 py-3 text-xs leading-relaxed text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              <ShieldCheck size={16} className="mt-0.5 shrink-0 text-emerald-600" aria-hidden="true" />
              Pay through KonnectS so your card payment is protected, and keep messages in KonnectS chat. If you meet to collect, choose a public place.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer dark:text-slate-300">
      <ArrowLeft size={16} aria-hidden="true" /> Back
    </button>
  );
}

function OwnerActions({ listing, busyStatus, confirmDelete, onEdit, onStatus, onAskDelete, onCancelDelete, onShare }: {
  listing: Listing;
  busyStatus: string | null;
  confirmDelete: boolean;
  onEdit: () => void;
  onStatus: (s: OwnStatus | 'deleted') => void;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onShare: () => void;
}) {
  if (listing.status === 'deleted') {
    return (
      <p className="rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-700 dark:bg-slate-800 dark:text-slate-200">
        This listing was deleted, so buyers can't see it and it can't be changed. List the item again if you still want to sell it.
      </p>
    );
  }
  if (listing.status === 'hidden') {
    return (
      <p className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
        Our support team has hidden this listing, so buyers can't see it. Contact support from your profile if you think this is a mistake.
      </p>
    );
  }
  const current: OwnStatus = listing.status === 'sold' || listing.status === 'delivered' ? 'sold' : listing.status === 'available' ? 'available' : 'pending_pickup';
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={onEdit} className={primaryButton}><Pencil size={16} aria-hidden="true" /> Edit listing</button>
        <button type="button" onClick={onShare} className={secondaryButton}><Share2 size={16} aria-hidden="true" /> Share</button>
      </div>
      <fieldset>
        <legend className="mb-2 text-sm font-semibold text-slate-800 dark:text-slate-200">Status</legend>
        <div className="flex rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
          {OWN_STATUSES.map((s) => (
            <button
              key={s.value}
              type="button"
              disabled={busyStatus !== null}
              onClick={() => s.value !== current && onStatus(s.value)}
              aria-pressed={s.value === current}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-medium transition cursor-pointer disabled:cursor-wait ${
                s.value === current ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white' : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
              }`}
            >
              {busyStatus === s.value && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
              {s.label}
            </button>
          ))}
        </div>
        <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">Reserved and sold items stay visible to people who saved them, but can't be bought.</p>
      </fieldset>
      {confirmDelete ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-rose-50 px-3 py-2.5 dark:bg-rose-950/40">
          <span className="flex-1 text-sm text-rose-800 dark:text-rose-200">Delete this listing for good?</span>
          <button type="button" onClick={onCancelDelete} className="rounded-lg px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-white cursor-pointer">Keep</button>
          <button type="button" onClick={() => onStatus('deleted')} disabled={busyStatus !== null} className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-rose-700 cursor-pointer">
            {busyStatus === 'deleted' && <Loader2 size={14} className="animate-spin" aria-hidden="true" />} Delete
          </button>
        </div>
      ) : (
        <button type="button" onClick={onAskDelete} className="inline-flex items-center gap-1.5 text-sm font-medium text-rose-600 hover:text-rose-700 cursor-pointer">
          <Trash2 size={15} aria-hidden="true" /> Delete listing
        </button>
      )}
    </div>
  );
}
