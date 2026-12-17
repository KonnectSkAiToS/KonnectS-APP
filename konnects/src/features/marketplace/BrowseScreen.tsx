import { useEffect, useMemo, useState } from 'react';
import { PackageSearch, Search, SlidersHorizontal, X } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { LocationControl } from '../showcase/LocationControl';
import { useProfiles } from '../showcase/useProfiles';
import { useViewerLocation } from '../showcase/useViewerLocation';
import { CardSkeleton, EmptyState, ErrorPanel, gridClass, inputClass, secondaryButton } from '../showcase/ui';
import { friendlyLoadError, subscribeBrowse } from './listingService';
import { ListingCard } from './ListingCard';
import {
  activeFilterCount, CATEGORIES, CATEGORY_LABELS, CONDITION_LABELS, CONDITIONS, filterListings, NO_FILTERS,
  SORT_LABELS, SORTS, sortListings, type BrowseFilters, type Condition, type Listing, type SortOrder,
} from './model';

interface Props {
  savedIds: string[];
  onToggleSave: (listing: Listing) => void;
  onOpen: (id: string) => void;
}

/** The filters set in the top search bar (components/GlobalSearch.tsx). */
function readGlobalFilters() {
  const dist = Number(localStorage.getItem('global_filter_distance'));
  const rate = Number(localStorage.getItem('global_filter_rating'));
  return {
    radius: Number.isFinite(dist) && dist > 0 ? dist : null,
    minRating: Number.isFinite(rate) && rate > 0 ? rate : null,
    verified: localStorage.getItem('global_filter_verified') === 'true',
  };
}

const chip = (on: boolean) =>
  `min-h-10 whitespace-nowrap rounded-full px-4 text-sm font-medium transition cursor-pointer ${
    on ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'border border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
  }`;

export function BrowseScreen({ savedIds, onToggleSave, onOpen }: Props) {
  const [params, setParams] = useSearchParams();
  const query = params.get('q') ?? '';
  const category = params.get('category');
  const [listings, setListings] = useState<Listing[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [sort, setSort] = useState<SortOrder>('newest');
  const [showFilters, setShowFilters] = useState(false);
  const [local, setLocal] = useState<Pick<BrowseFilters, 'condition' | 'minPrice' | 'maxPrice' | 'freeOnly' | 'verifiedOnly'>>(NO_FILTERS);
  const [global, setGlobal] = useState(readGlobalFilters);
  const locationApi = useViewerLocation();
  const { location, radius } = locationApi;

  useEffect(() => subscribeBrowse(
    (items) => { setListings(items); setError(null); },
    (err) => { console.error('[marketplace] browse failed', err); setError(err); },
  ), [attempt]);

  useEffect(() => {
    const onChange = () => setGlobal(readGlobalFilters());
    window.addEventListener('urbanNet_filters_updated', onChange);
    return () => window.removeEventListener('urbanNet_filters_updated', onChange);
  }, []);

  const setParam = (key: string, value: string | null) => {
    setParams((p) => {
      const next = new URLSearchParams(p);
      if (value) next.set(key, value); else next.delete(key);
      return next;
    }, { replace: true });
  };

  const sellerIds = useMemo(() => (listings ?? []).map((l) => l.sellerId), [listings]);
  const { profiles } = useProfiles(sellerIds);

  const filters: BrowseFilters = {
    ...local,
    query,
    category: category && (CATEGORIES as readonly string[]).includes(category) ? category : null,
    verifiedOnly: local.verifiedOnly || global.verified,
    minRating: global.minRating,
    radiusMiles: global.radius ?? radius,
  };
  // At most a few dozen listings, so filtering on every render is cheap.
  const results = listings ? sortListings(filterListings(listings, filters, { sellers: profiles, center: location.center }), sort) : [];
  const extraCount = activeFilterCount(filters);
  const anyFilter = Boolean(query || filters.category || extraCount);

  const clearAll = () => {
    setLocal(NO_FILTERS);
    setParams(new URLSearchParams(), { replace: true });
  };

  return (
    <div className="space-y-4">
      <div className="relative">
        <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(e) => setParam('q', e.target.value)}
          placeholder="Search the marketplace"
          aria-label="Search the marketplace"
          className={`${inputClass} min-h-12 pl-10 pr-10`}
        />
        {query && (
          <button type="button" onClick={() => setParam('q', null)} aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer">
            <X size={16} />
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <LocationControl api={locationApi} />
        <select value={sort} onChange={(e) => setSort(e.target.value as SortOrder)} aria-label="Sort" className="min-h-10 rounded-full border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
          {SORTS.filter((s) => s !== 'nearest' || location.center).map((s) => <option key={s} value={s}>{SORT_LABELS[s]}</option>)}
        </select>
        <button type="button" onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters} className={`${chip(showFilters || extraCount > 0)} inline-flex items-center gap-1.5`}>
          <SlidersHorizontal size={15} aria-hidden="true" /> Filters{extraCount > 0 ? ` (${extraCount})` : ''}
        </button>
      </div>

      {showFilters && (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <fieldset>
            <legend className="mb-2 text-sm font-semibold text-slate-800 dark:text-slate-200">Condition</legend>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setLocal((f) => ({ ...f, condition: null }))} className={chip(local.condition === null)}>Any</button>
              {CONDITIONS.map((c: Condition) => (
                <button key={c} type="button" onClick={() => setLocal((f) => ({ ...f, condition: c }))} className={chip(local.condition === c)}>{CONDITION_LABELS[c]}</button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-2 text-sm font-semibold text-slate-800 dark:text-slate-200">Price</legend>
            <div className="flex items-center gap-2">
              <PriceInput label="Minimum price" value={local.minPrice} onChange={(v) => setLocal((f) => ({ ...f, minPrice: v }))} />
              <span className="text-sm text-slate-400">to</span>
              <PriceInput label="Maximum price" value={local.maxPrice} onChange={(v) => setLocal((f) => ({ ...f, maxPrice: v }))} />
            </div>
          </fieldset>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer dark:text-slate-300">
              <input type="checkbox" checked={local.freeOnly} onChange={(e) => setLocal((f) => ({ ...f, freeOnly: e.target.checked }))} className="h-4 w-4 accent-indigo-600" />
              Free items only
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer dark:text-slate-300">
              <input type="checkbox" checked={local.verifiedOnly} onChange={(e) => setLocal((f) => ({ ...f, verifiedOnly: e.target.checked }))} className="h-4 w-4 accent-indigo-600" />
              ID-verified sellers only
            </label>
          </div>
          {extraCount > 0 && (
            <button type="button" onClick={() => setLocal(NO_FILTERS)} className="text-sm font-medium text-indigo-600 hover:underline cursor-pointer">Clear filters</button>
          )}
        </div>
      )}

      <nav aria-label="Categories" className="-mx-4 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
        <div className="flex w-max gap-2">
          <button type="button" onClick={() => setParam('category', null)} className={chip(!filters.category)} aria-pressed={!filters.category}>All</button>
          {CATEGORIES.map((c) => (
            <button key={c} type="button" onClick={() => setParam('category', c)} className={chip(filters.category === c)} aria-pressed={filters.category === c}>
              {CATEGORY_LABELS[c]}
            </button>
          ))}
        </div>
      </nav>

      {error ? (
        <ErrorPanel message={friendlyLoadError(error, "We couldn't load the marketplace. Please try again.")} onRetry={() => { setError(null); setAttempt((n) => n + 1); }} />
      ) : listings === null ? (
        <div className={gridClass} aria-busy="true" aria-label="Loading listings">
          {Array.from({ length: 8 }, (_, i) => <CardSkeleton key={i} />)}
        </div>
      ) : results.length === 0 ? (
        <EmptyState icon={<PackageSearch size={22} />} title={anyFilter ? 'No items match' : location.center ? 'Nothing for sale near you yet' : 'Nothing for sale yet'}>
          <p>
            {anyFilter
              ? 'Try a different search or fewer filters.'
              : location.center
                ? `Nobody has listed anything within ${filters.radiusMiles} miles of ${location.label} yet.`
                : 'Be the first to sell something to your neighbours.'}
            {global.radius || global.minRating || global.verified ? ' Filters from the search bar at the top also apply.' : ''}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {anyFilter && <button type="button" onClick={clearAll} className={secondaryButton}>Clear search and filters</button>}
            {location.center && radius < 25 && !global.radius && <button type="button" onClick={() => locationApi.setRadius(25)} className={secondaryButton}>Search 25 miles</button>}
          </div>
        </EmptyState>
      ) : (
        <>
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400" aria-live="polite">
            {results.length} {results.length === 1 ? 'item' : 'items'}
            {filters.category ? ` in ${CATEGORY_LABELS[filters.category as keyof typeof CATEGORY_LABELS].toLowerCase()}` : ''}
            {location.center && filters.radiusMiles ? ` within ${filters.radiusMiles} mi of ${location.label}` : ''}
          </p>
          <ul className={gridClass}>
            {results.map((l) => (
              <li key={l.id} className="flex">
                <ListingCard
                  listing={l}
                  seller={profiles.get(l.sellerId) ?? null}
                  onOpen={() => onOpen(l.id)}
                  saved={savedIds.includes(l.id)}
                  onToggleSave={() => onToggleSave(l)}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function PriceInput({ label, value, onChange }: { label: string; value: number | null; onChange: (v: number | null) => void }) {
  return (
    <div className="relative flex-1">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-500">£</span>
      <input
        inputMode="numeric"
        aria-label={label}
        placeholder={label.startsWith('Min') ? 'Min' : 'Max'}
        value={value ?? ''}
        onChange={(e) => {
          const raw = e.target.value.replace(/\D/g, '').slice(0, 6);
          onChange(raw === '' ? null : Number(raw));
        }}
        className={`${inputClass} pl-7`}
      />
    </div>
  );
}
