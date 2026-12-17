import { useCallback, useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Bookmark, BriefcaseBusiness, ClipboardList, ImageOff, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { servicesPath, showcasePath } from '../../routes';
import { LocationControl } from './LocationControl';
import { ItemCard } from './ItemCard';
import { rankItems, type PortfolioItem } from './model';
import { friendlyLoadError, listNearby } from './portfolioService';
import { isTrade, TRADE_LABELS, TRADES, type Trade } from './trades';
import { useAsyncResource } from './useAsyncResource';
import { useProfiles } from './useProfiles';
import { useViewerLocation } from './useViewerLocation';
import { CardSkeleton, EmptyState, ErrorPanel, gridClass, pageClass, secondaryButton } from './ui';

export function BrowseScreen() {
  const navigate = useNavigate();
  const { profile, isGuest } = useAuth();
  const [params, setParams] = useSearchParams();
  const rawTrade = params.get('trade');
  const trade: Trade | null = isTrade(rawTrade) ? rawTrade : null;
  const locationApi = useViewerLocation();
  const { location, radius } = locationApi;

  const centerKey = location.center ? `${location.center.lat.toFixed(3)},${location.center.lng.toFixed(3)}` : 'anywhere';
  const { data, error: loadError, reload } = useAsyncResource(
    `${trade ?? 'all'}|${centerKey}|${radius}`,
    () => listNearby({ trade, center: location.center, radiusMiles: radius }),
  );
  useEffect(() => { if (loadError) console.error('[showcase] browse failed', loadError); }, [loadError]);
  const items: PortfolioItem[] | null = data ?? null;
  const error = loadError ? friendlyLoadError(loadError, "We couldn't load local work. Please try again.") : null;

  const ranked = useMemo(() => (items ? rankItems(items, location.center, radius) : []), [items, location.center, radius]);
  const workerIds = useMemo(() => ranked.map((i) => i.workerId), [ranked]);
  const { profiles } = useProfiles(workerIds);

  const selectTrade = useCallback((next: Trade | null) => {
    const p = new URLSearchParams(params);
    if (next) p.set('trade', next); else p.delete('trade');
    setParams(p, { replace: true });
  }, [params, setParams]);

  const isWorker = Boolean(profile?.isWorker) && !isGuest;

  return (
    <div className={pageClass}>
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">Local work</h1>
          <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-400">Real jobs by workers near you. Find someone whose work you like.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!isGuest && (
            <button type="button" onClick={() => navigate(showcasePath({ view: 'requests' }))} className={secondaryButton}>
              <ClipboardList size={16} aria-hidden="true" /> My requests
            </button>
          )}
          {!isGuest && (
            <button type="button" onClick={() => navigate(showcasePath({ view: 'job-photos' }))} className={secondaryButton}>
              <ShieldCheck size={16} aria-hidden="true" /> Photos of my jobs
            </button>
          )}
          <button type="button" onClick={() => navigate(showcasePath({ view: 'saved' }))} className={secondaryButton}>
            <Bookmark size={16} aria-hidden="true" /> Saved
          </button>
          {isWorker && (
            <button type="button" onClick={() => navigate(showcasePath({ view: 'mine' }))} className={secondaryButton}>
              <BriefcaseBusiness size={16} aria-hidden="true" /> My portfolio
            </button>
          )}
        </div>
      </header>

      <div className="mb-3">
        <LocationControl api={locationApi} />
      </div>

      <nav aria-label="Filter by trade" className="-mx-4 mb-5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
        <div className="flex w-max gap-2">
          {[null, ...TRADES].map((t) => {
            const active = t === trade;
            return (
              <button
                key={t ?? 'all'}
                type="button"
                aria-pressed={active}
                onClick={() => selectTrade(t)}
                className={`min-h-10 whitespace-nowrap rounded-full px-4 text-sm font-semibold transition cursor-pointer ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                {t ? TRADE_LABELS[t] : 'All trades'}
              </button>
            );
          })}
        </div>
      </nav>

      {error ? (
        <ErrorPanel message={error} onRetry={reload} />
      ) : items === null ? (
        <div className={gridClass} aria-busy="true" aria-label="Loading local work">
          {Array.from({ length: 8 }, (_, i) => <CardSkeleton key={i} />)}
        </div>
      ) : ranked.length === 0 ? (
        <EmptyState icon={<ImageOff size={22} />} title={location.center ? 'No work posted near you yet' : 'No work posted yet'}>
          <p>
            {trade ? `Nobody has posted ${TRADE_LABELS[trade].toLowerCase()} work` : 'Nobody has posted work'}
            {location.center ? ` within ${radius} miles of ${location.label} yet.` : ' yet.'}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {location.center && radius < 25 && (
              <button type="button" onClick={() => locationApi.setRadius(25)} className={secondaryButton}>Search 25 miles</button>
            )}
            <button type="button" onClick={() => navigate(servicesPath('book'))} className={secondaryButton}>Browse services</button>
          </div>
        </EmptyState>
      ) : (
        <>
          <p className="mb-3 text-xs font-medium text-slate-500 dark:text-slate-400" aria-live="polite">
            {ranked.length} {ranked.length === 1 ? 'job' : 'jobs'}{trade ? ` in ${TRADE_LABELS[trade].toLowerCase()}` : ''}
          </p>
          <ul className={gridClass}>
            {ranked.map((item) => (
              <li key={item.id} className="flex">
                <ItemCard
                  item={item}
                  worker={profiles.get(item.workerId) ?? null}
                  onOpen={() => navigate(showcasePath({ view: 'item', itemId: item.id }))}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
