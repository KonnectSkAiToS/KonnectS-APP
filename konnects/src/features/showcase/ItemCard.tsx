import { Columns2, ImageOff, MapPin } from 'lucide-react';
import type { PublicProfile } from '../profile/publicProfile';
import { coverPhoto, distanceLabel, isVerifiedJob, type PortfolioItem } from './model';
import { TRADE_LABELS } from './trades';
import { Avatar, panel, VerifiedJobBadge, VerifiedTick } from './ui';

interface ItemCardProps {
  item: PortfolioItem & { distanceMiles?: number | null };
  worker: PublicProfile | null;
  onOpen: () => void;
  showWorker?: boolean;
  /** A line about the item's state, for its worker or customer (e.g. "Waiting for the customer to approve"). */
  note?: string | null;
}

export function ItemCard({ item, worker, onOpen, showWorker = true, note = null }: ItemCardProps) {
  const cover = coverPhoto(item);
  const distance = distanceLabel(item.distanceMiles ?? null);
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`${panel} group flex w-full cursor-pointer flex-col overflow-hidden text-left transition hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600`}
    >
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-slate-100 dark:bg-slate-800">
        {!cover && (
          <span className="flex h-full w-full items-center justify-center text-slate-400" aria-hidden="true"><ImageOff size={28} /></span>
        )}
        {cover && (
          <img
            src={cover.url}
            alt=""
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
          />
        )}
        {item.before && item.after && (
          <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-bold text-white">
            <Columns2 size={12} aria-hidden="true" /> Before &amp; after
          </span>
        )}
        {isVerifiedJob(item) && <span className="absolute bottom-2 left-2"><VerifiedJobBadge compact /></span>}
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-3">
        <span className="text-[11px] font-bold uppercase tracking-wide text-indigo-600 dark:text-indigo-400">{TRADE_LABELS[item.trade]}</span>
        <h3 className="line-clamp-2 text-sm font-bold leading-snug text-slate-900 dark:text-slate-100">{item.title}</h3>
        <p className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
          <MapPin size={12} aria-hidden="true" className="shrink-0" />
          <span className="truncate">{item.area}</span>
        </p>
        {/* Its own line: on a phone's two-column grid it was cut off after the area. */}
        {distance && <p className="-mt-1 pl-4 text-xs text-slate-500 dark:text-slate-400">{distance}</p>}
        {note && <p className="rounded-lg bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">{note}</p>}
        {showWorker && (
          <div className="mt-auto flex items-center gap-2 border-t border-slate-100 pt-2 dark:border-slate-800">
            <Avatar profile={worker} size={24} />
            <span className="min-w-0 flex-1 truncate text-xs font-semibold text-slate-700 dark:text-slate-200">
              {worker?.fullName ?? 'KonnectS worker'}
            </span>
            {worker?.verified && <VerifiedTick label={false} />}
          </div>
        )}
      </div>
    </button>
  );
}
