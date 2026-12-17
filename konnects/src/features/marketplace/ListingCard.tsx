import { Heart, ImageOff, MapPin } from 'lucide-react';
import type { PublicProfile } from '../profile/publicProfile';
import { Avatar, panel, VerifiedTick } from '../showcase/ui';
import { CONDITION_LABELS, distanceText, postedLabel, priceLabel, statusLabel, type Listing } from './model';

interface Props {
  listing: Listing & { distanceMiles?: number | null };
  seller: PublicProfile | null;
  onOpen: () => void;
  /** Omit to hide the heart (e.g. on the seller's own listings). */
  saved?: boolean;
  onToggleSave?: () => void;
  /** The seller's own view: shows the listing's status and age instead of the seller. */
  variant?: 'buyer' | 'seller';
}

export function ListingCard({ listing, seller, onOpen, saved = false, onToggleSave, variant = 'buyer' }: Props) {
  const cover = listing.images[0];
  const status = statusLabel(listing.status);
  const distance = distanceText(listing.distanceMiles ?? null);
  const posted = postedLabel(listing.createdAt);
  const meta = [listing.condition ? CONDITION_LABELS[listing.condition] : null, listing.area, distance].filter(Boolean).join(' · ');

  return (
    <article className={`${panel} group relative flex h-full w-full flex-col overflow-hidden transition hover:shadow-md`}>
      <button
        type="button"
        onClick={onOpen}
        className="flex flex-1 cursor-pointer flex-col text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-indigo-600"
        aria-label={`${listing.title}, ${priceLabel(listing)}${status ? `, ${status}` : ''}`}
      >
        <div className="relative aspect-square w-full overflow-hidden bg-slate-100 dark:bg-slate-800">
          {cover ? (
            <img
              src={cover}
              alt=""
              loading="lazy"
              decoding="async"
              className={`h-full w-full object-cover transition duration-300 group-hover:scale-[1.03] ${status && variant === 'buyer' ? 'opacity-70' : ''}`}
            />
          ) : (
            <span className="flex h-full w-full items-center justify-center text-slate-400" aria-hidden="true"><ImageOff size={28} /></span>
          )}
          <div className="absolute left-2 top-2 flex flex-wrap gap-1">
            {status && (
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${listing.status === 'hidden' ? 'bg-rose-600 text-white' : 'bg-slate-900/80 text-white'}`}>{status}</span>
            )}
            {listing.isFree && !status && <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-semibold text-white">Free</span>}
            {listing.images.length > 1 && (
              <span className="rounded-full bg-black/50 px-2 py-0.5 text-[11px] font-medium text-white">{listing.images.length} photos</span>
            )}
          </div>
        </div>

        <div className="flex flex-1 flex-col gap-1 p-3">
          <p className="text-base font-semibold text-slate-900 dark:text-white">{priceLabel(listing)}</p>
          <h3 className="line-clamp-2 text-sm leading-snug text-slate-700 dark:text-slate-200">{listing.title}</h3>
          {meta && (
            <p className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
              {listing.area && <MapPin size={12} aria-hidden="true" className="shrink-0" />}
              <span className="truncate">{meta}</span>
            </p>
          )}
          {variant === 'buyer' ? (
            <div className="mt-auto flex items-center gap-2 border-t border-slate-100 pt-2 dark:border-slate-800">
              <Avatar profile={seller} size={22} />
              <span className="min-w-0 flex-1 truncate text-xs font-medium text-slate-600 dark:text-slate-300">{seller?.fullName ?? 'KonnectS seller'}</span>
              {seller?.verified && <VerifiedTick label={false} />}
            </div>
          ) : (
            <p className="mt-auto border-t border-slate-100 pt-2 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              {status ?? 'Live'}{posted ? ` · Posted ${posted.charAt(0).toLowerCase()}${posted.slice(1)}` : ''}
            </p>
          )}
        </div>
      </button>

      {onToggleSave && (
        <button
          type="button"
          onClick={onToggleSave}
          aria-pressed={saved}
          aria-label={saved ? `Remove ${listing.title} from saved` : `Save ${listing.title}`}
          className={`absolute right-2 top-2 flex h-9 w-9 items-center justify-center rounded-full shadow-sm backdrop-blur transition active:scale-90 cursor-pointer ${
            saved ? 'bg-rose-500 text-white' : 'bg-white/90 text-slate-600 hover:text-rose-500'
          }`}
        >
          <Heart size={16} fill={saved ? 'currentColor' : 'none'} />
        </button>
      )}
    </article>
  );
}
