import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { BadgeCheck, Bookmark, ClipboardList, Search, SearchX, Star, UsersRound, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { profilePath, showcasePath } from '../../routes';
import { useVoiceAction } from '../../voice/voiceActions';
import { payloadString } from '../auth/pendingIntent';
import { useResumeIntent } from '../auth/useResumeIntent';
import { useToast } from '../profile/useToast';
import { RequestQuoteSheet } from '../quotes/RequestQuoteSheet';
import { timeLeftLabel } from '../quotes/model';
import { findWaitingRequest } from '../quotes/quoteService';
import { friendlyLoadError } from '../showcase/portfolioService';
import { useAsyncResource } from '../showcase/useAsyncResource';
import { useSavedWorkers } from '../showcase/useSavedWorkers';
import { EmptyState, ErrorPanel } from '../showcase/ui';
import { haptics } from '../../utils/haptics';
import { CategoryIcon } from './CategoryIcon';
import {
  CATEGORY_IDS, CATEGORY_LABELS, SORT_LABELS, categoryCounts, filterWorkers, hasActiveFilters, sortWorkers,
  type CategoryId, type SortKey,
} from './model';
import { WorkerCard, WorkerCardSkeleton } from './WorkerCard';
import { fetchWorkerDirectory } from './workerDirectory';

// The header's Filters panel (GlobalSearch) keeps rating and verified here.
// Services reads and writes the same keys, so both places always agree.
const RATING_KEY = 'global_filter_rating';
const VERIFIED_KEY = 'global_filter_verified';
const FILTERS_EVENT = 'urbanNet_filters_updated';
const QUICK_RATING = 4.5;

type GlobalSearchWindow = Window & { __globalSearchTerm?: string };

function readGlobalFilters() {
  const rate = Number(localStorage.getItem(RATING_KEY));
  return {
    minRating: Number.isFinite(rate) && rate > 0 ? rate : null,
    verifiedOnly: localStorage.getItem(VERIFIED_KEY) === 'true',
  };
}

function writeGlobalFilter(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* storage blocked: the chip still works for this visit */ }
  window.dispatchEvent(new CustomEvent(FILTERS_EVENT));
}

const chipClass = (active: boolean) =>
  `inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-sm font-medium transition-colors cursor-pointer ${
    active
      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
      : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
  }`;

const linkButton =
  'inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 cursor-pointer ' +
  'dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800';

/**
 * The Services tab for customers: real workers from public_profiles, searchable
 * by name or trade, with a direct quote request, chat, save and a link to the
 * worker's profile and portfolio in Showcase.
 */
export function ServicesView({ onChat }: { onChat: (id: string, name: string) => void }) {
  const navigate = useNavigate();
  const { user, profile, isGuest, loading: authLoading, requireUserMode } = useAuth();
  const { toast, ToastHost } = useToast();
  const saved = useSavedWorkers(toast.error);

  const [category, setCategory] = useState<CategoryId>('all');
  const [search, setSearch] = useState(() => (window as GlobalSearchWindow).__globalSearchTerm ?? '');
  const [sort, setSort] = useState<SortKey>('recommended');
  const [globalFilters, setGlobalFilters] = useState(readGlobalFilters);
  const [quoteWorkerId, setQuoteWorkerId] = useState<string | null>(null);

  const uid = user?.uid ?? null;
  const { data: workers, error, reload } = useAsyncResource(uid ? `directory:${uid}` : null, () => fetchWorkerDirectory(uid));

  // Header filters, header search and "KonnectS, find a plumber" all land here.
  useEffect(() => {
    // The header search hands its term over once; don't pre-fill later visits with it.
    delete (window as GlobalSearchWindow).__globalSearchTerm;
    const onFilters = () => setGlobalFilters(readGlobalFilters());
    const onSearch = (e: Event) => {
      const detail = (e as CustomEvent<{ tab?: string; term?: string }>).detail;
      if (detail?.tab === 'services' && typeof detail.term === 'string') {
        setSearch(detail.term);
        setCategory('all');
      }
    };
    window.addEventListener(FILTERS_EVENT, onFilters);
    window.addEventListener('global-search', onSearch);
    return () => {
      window.removeEventListener(FILTERS_EVENT, onFilters);
      window.removeEventListener('global-search', onSearch);
    };
  }, []);

  useVoiceAction((action) => {
    if (action.type !== 'search' || action.tab !== 'services') return false;
    setSearch(action.term);
    setCategory('all');
    return true;
  });

  const filters = useMemo(
    () => ({ category, query: search, verifiedOnly: globalFilters.verifiedOnly, minRating: globalFilters.minRating }),
    [category, search, globalFilters],
  );
  const counts = useMemo(() => categoryCounts(workers ?? []), [workers]);
  const visible = useMemo(() => sortWorkers(filterWorkers(workers ?? [], filters), sort), [workers, filters, sort]);
  const filtered = hasActiveFilters(filters);

  const clearFilters = () => {
    setCategory('all');
    setSearch('');
    writeGlobalFilter(RATING_KEY, 'all');
    writeGlobalFilter(VERIFIED_KEY, 'false');
  };

  /** Same rules as Showcase: an account in customer mode, and one open request per worker. */
  const requestQuote = useCallback(async (workerId: string) => {
    if (user && !user.isAnonymous && user.uid === workerId) return;
    if (!requireUserMode('book', { kind: 'quote-request', tab: 'services', payload: { workerId, itemId: null } })) return;
    if (!user) return;
    try {
      const waiting = await findWaitingRequest(user.uid, workerId);
      if (waiting) {
        toast.info(`You already asked for a quote. They have ${timeLeftLabel(waiting.expiresAt, new Date()).replace(' left', '')} to reply.`);
        navigate(showcasePath({ view: 'requests' }));
        return;
      }
    } catch (err) {
      // Not being able to check is no reason to block the request; the worker can still decline a duplicate.
      console.warn('[services] duplicate quote check failed', err);
    }
    setQuoteWorkerId(workerId);
  }, [user, requireUserMode, toast, navigate]);

  // A guest who tapped "Request a quote" and then signed up continues here.
  useResumeIntent('quote-request', (payload) => {
    const workerId = payloadString(payload, 'workerId');
    if (workerId) void requestQuote(workerId);
  });

  const openProfile = (workerId: string) => navigate(showcasePath({ view: 'worker', workerId }));
  const canOfferServices = !isGuest && Boolean(user) && !profile?.isWorker;

  let results;
  if (error) {
    results = <ErrorPanel message={friendlyLoadError(error, "We couldn't load providers right now.")} onRetry={reload} />;
  } else if (!workers) {
    results = !uid && !authLoading ? (
      <EmptyState icon={<UsersRound size={22} />} title="Sign in to see local providers">
        <p>Providers are listed for people using KonnectS. Continue as a guest or sign in to browse.</p>
      </EmptyState>
    ) : (
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Loading providers">
        {Array.from({ length: 6 }, (_, i) => <WorkerCardSkeleton key={i} />)}
      </div>
    );
  } else if (workers.length === 0) {
    results = (
      <EmptyState icon={<UsersRound size={22} />} title="No providers listed yet">
        <p>Local providers appear here as they join KonnectS. Check back soon, or see recent jobs in Showcase.</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <button type="button" onClick={() => navigate(showcasePath({ view: 'browse' }))} className={linkButton}>See local work</button>
          {canOfferServices && (
            <button type="button" onClick={() => navigate(profilePath('worker_setup'))} className={linkButton}>Offer a service</button>
          )}
        </div>
      </EmptyState>
    );
  } else if (visible.length === 0) {
    results = (
      <EmptyState icon={<SearchX size={22} />} title="No providers match">
        <p>{search.trim() ? `Nobody matches “${search.trim()}”` : 'Nobody matches these filters'}. Try a different search or clear the filters.</p>
        <div className="mt-4 flex justify-center">
          <button type="button" onClick={clearFilters} className={linkButton}>Clear filters</button>
        </div>
      </EmptyState>
    );
  } else {
    results = (
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {visible.map((w) => (
          <li key={w.uid} className="flex">
            <WorkerCard
              worker={w}
              saved={saved.isSaved(w.uid)}
              onOpen={() => openProfile(w.uid)}
              onToggleSave={() => { haptics.light(); void saved.toggle(w.uid); }}
              onRequestQuote={() => void requestQuote(w.uid)}
              onChat={() => onChat(w.uid, w.fullName)}
            />
          </li>
        ))}
      </ul>
    );
  }

  const ratingActive = globalFilters.minRating !== null;

  return (
    <div className="mx-auto min-h-screen w-full max-w-md px-4 pb-28 pt-6 text-left sm:px-6 md:max-w-2xl lg:max-w-5xl lg:px-8 lg:pb-12 xl:max-w-6xl">
      {ToastHost}

      <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold leading-tight text-slate-900 dark:text-white">Local services</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Find a local pro, check their work and reviews, then ask for a quote.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!isGuest && user && (
            <button type="button" onClick={() => navigate(showcasePath({ view: 'requests' }))} className={linkButton}>
              <ClipboardList size={16} aria-hidden="true" /> My requests
            </button>
          )}
          <button type="button" onClick={() => navigate(showcasePath({ view: 'saved' }))} className={linkButton}>
            <Bookmark size={16} aria-hidden="true" /> Saved{saved.savedIds.length > 0 ? ` (${saved.savedIds.length})` : ''}
          </button>
        </div>
      </header>

      <div className="relative mb-3">
        <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by name or service, e.g. plumber"
          aria-label="Search providers"
          className="w-full rounded-xl border border-slate-200 bg-white py-3 pl-10 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 [&::-webkit-search-cancel-button]:hidden"
        />
        {search && (
          <button
            type="button"
            onClick={() => setSearch('')}
            aria-label="Clear search"
            className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer dark:hover:bg-slate-800"
          >
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </div>

      {workers && workers.length > 0 && (
        <>
          <nav aria-label="Filter by category" className="-mx-4 mb-3 overflow-x-auto px-4 pb-1 no-scrollbar sm:mx-0 sm:px-0">
            <div className="flex w-max gap-2">
              {CATEGORY_IDS.filter((c) => (counts.get(c) ?? 0) > 0).map((c) => (
                <button key={c} type="button" aria-pressed={category === c} onClick={() => setCategory(c)} className={chipClass(category === c)}>
                  {c !== 'all' && <CategoryIcon category={c} size={14} />}
                  {CATEGORY_LABELS[c]}
                  <span className={category === c ? 'text-white/70 dark:text-slate-900/60' : 'text-slate-400'}>{counts.get(c)}</span>
                </button>
              ))}
            </div>
          </nav>

          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-pressed={globalFilters.verifiedOnly}
                onClick={() => writeGlobalFilter(VERIFIED_KEY, globalFilters.verifiedOnly ? 'false' : 'true')}
                className={chipClass(globalFilters.verifiedOnly)}
              >
                <BadgeCheck size={14} aria-hidden="true" /> Verified
              </button>
              <button
                type="button"
                aria-pressed={ratingActive}
                onClick={() => writeGlobalFilter(RATING_KEY, ratingActive ? 'all' : String(QUICK_RATING))}
                className={chipClass(ratingActive)}
              >
                <Star size={14} aria-hidden="true" className={ratingActive ? 'fill-current' : ''} />
                {(globalFilters.minRating ?? QUICK_RATING)}+ stars
              </button>
            </div>
            <label className="inline-flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
              Sort
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as SortKey)}
                className="min-h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-sm font-medium text-slate-700 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                {(Object.keys(SORT_LABELS) as SortKey[]).map((k) => <option key={k} value={k}>{SORT_LABELS[k]}</option>)}
              </select>
            </label>
          </div>

          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white" aria-live="polite">
              {visible.length} {visible.length === 1 ? 'provider' : 'providers'}
              {category !== 'all' && <span className="font-normal text-slate-500 dark:text-slate-400"> in {CATEGORY_LABELS[category].toLowerCase()}</span>}
            </h2>
            {filtered && (
              <button type="button" onClick={clearFilters} className="text-sm font-medium text-brand hover:underline cursor-pointer">
                Clear filters
              </button>
            )}
          </div>
        </>
      )}

      {results}

      {workers && workers.length > 0 && (
        <p className="mt-6 text-center text-xs text-slate-500 dark:text-slate-400">
          Ratings and reviews come from KonnectS customers. “Verified” means KonnectS has checked the provider’s ID.
        </p>
      )}

      {quoteWorkerId && (
        <RequestQuoteSheet
          workerId={quoteWorkerId}
          itemId={null}
          onClose={() => setQuoteWorkerId(null)}
          onSent={(name) => {
            setQuoteWorkerId(null);
            toast.success(`Request sent to ${name}. You'll see their reply in My requests.`);
            navigate(showcasePath({ view: 'requests' }));
          }}
        />
      )}
    </div>
  );
}
