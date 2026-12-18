/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router';
import { marketplacePath, showcasePath } from '../routes';
import {
  Car, ShoppingBag, Briefcase, Package, HeartHandshake, Images, Map as MapIcon,
  Check, Clock, MessageSquare, Plus, ChevronRight,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../lib/firebase';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { ServiceBooking } from '../types';
import { FetchView } from './FetchView';
import { QuickSOS } from './QuickSOS';
import { CharityView } from './CharityView';
import { MapView } from './MapView';
import { CommunityBoard } from './CommunityBoard';
import { CommunitySafety } from './CommunitySafety';
import { CommunityPulse } from './CommunityPulse';
import { haptics } from '../utils/haptics';
import { CustomerJobPrompts } from '../features/jobs/CustomerJobPrompts';
import { useNow, useRiderRides } from '../features/rides';
import { formatPence, isLive, statusHeadline } from '../features/rides/model';

/*
 * Home screen.
 *
 * Everything shown here comes from the signed-in user's own data (profile,
 * bookings, saved ride, recently viewed items) or from the live community
 * feeds. There is deliberately no invented content: sections that used to
 * show hardcoded trends, vendor counts, charts or AI-made suggestions were
 * removed. If a section has nothing real to show it shows an honest empty
 * state instead.
 *
 * Type scale: 12px (text-xs) is the smallest size used, 14px for body,
 * 16px for section titles, 24px for the page title. Copy is sentence case.
 */

const ACTIVE_STATUSES = ['pending', 'accepted', 'negotiating', 'requested', 'declined', 'work_done'];
// Quote requests are not spending: nothing has been agreed yet.
const NOT_COUNTED_STATUSES = ['cancelled', 'timed_out', 'requested', 'declined'];
const BUDGET_KEY = 'urbanNet_monthlyBudget';

const toDate = (value: any): Date | null => {
  if (!value) return null;
  if (typeof value.toDate === 'function') return value.toDate();
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

const readJson = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};

const money = (n: number) => `£${Number.isInteger(n) ? n : n.toFixed(2)}`;

const bookingStatusLabel = (status: ServiceBooking['status']) => {
  if (status === 'accepted') return 'Accepted by a provider';
  if (status === 'negotiating') return 'Counteroffer received';
  if (status === 'completed') return 'Completed';
  if (status === 'cancelled') return 'Cancelled';
  if (status === 'timed_out') return 'Timed out';
  if (status === 'requested') return 'Quote requested';
  if (status === 'declined') return 'Quote declined';
  if (status === 'work_done') return 'Marked done: please confirm';
  return 'Waiting for a provider';
};

function greeting(name: string) {
  const hr = new Date().getHours();
  const part = hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
  return name ? `${part}, ${name}` : part;
}

const navigateTab = (tab: string) => {
  (window as any).__navigateTab?.(tab);
};

const card = 'bg-white border border-slate-200 rounded-2xl';

export function HomeView({ onNavigateReferral: _onNavigateReferral }: { onNavigateReferral?: () => void }) {
  const { profile, isGuest, requireWorkerMode } = useAuth();

  const navigate = useNavigate();
  const [segment, setSegment] = useState<'overview' | 'community'>('overview');
  const [showFetch, setShowFetch] = useState(false);
  const [showCharity, setShowCharity] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const [quickActionsOpen, setQuickActionsOpen] = useState(false);

  // Bookings (one live query; active / latest / spend are derived from it)
  const [bookings, setBookings] = useState<ServiceBooking[]>([]);

  // Guests have no bookings or rides, and the rules refuse those queries.
  const ownUid = !isGuest && profile?.uid && profile.uid !== 'guest-user' ? profile.uid : null;

  useEffect(() => {
    if (!ownUid) return;
    const q = query(collection(db, 'bookings'), where('customerId', '==', ownUid));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        setBookings(snapshot.docs.map((d) => ({ id: d.id, ...d.data() } as ServiceBooking)));
      },
      (err) => {
        console.warn('Bookings listener failed', err);
      },
    );
    return () => {
      unsubscribe();
      setBookings([]); // don't show one account's bookings to the next
    };
  }, [ownUid]);

  const sortedBookings = useMemo(
    () =>
      [...bookings].sort(
        // Docs with a pending server timestamp have no date yet: they are the newest.
        (a, b) => (toDate(b.createdAt)?.getTime() ?? Infinity) - (toDate(a.createdAt)?.getTime() ?? Infinity) || 0,
      ),
    [bookings],
  );
  const activeRequests = useMemo(
    () => sortedBookings.filter((b) => ACTIVE_STATUSES.includes(b.status)),
    [sortedBookings],
  );
  const lastBooking = sortedBookings[0] ?? null;

  // Spending this month, from real bookings
  const spentThisMonth = useMemo(() => {
    const now = new Date();
    return bookings.reduce((sum, b) => {
      if (NOT_COUNTED_STATUSES.includes(b.status)) return sum;
      const created = toDate(b.createdAt) ?? now; // just-created docs have no server time yet
      if (created.getFullYear() !== now.getFullYear() || created.getMonth() !== now.getMonth()) return sum;
      const price = Number(b.price ?? b.suggestedPrice ?? 0);
      return sum + (Number.isFinite(price) ? price : 0);
    }, 0);
  }, [bookings]);

  const [budget, setBudget] = useState<number>(() => {
    const saved = parseFloat(localStorage.getItem(BUDGET_KEY) || '');
    return Number.isFinite(saved) && saved > 0 ? saved : 0;
  });
  const updateBudget = (raw: string) => {
    const val = parseFloat(raw);
    const next = Number.isFinite(val) && val > 0 ? val : 0;
    setBudget(next);
    if (next > 0) localStorage.setItem(BUDGET_KEY, String(next));
    else localStorage.removeItem(BUDGET_KEY);
  };
  const budgetUsed = budget > 0 ? Math.min(100, Math.round((spentThisMonth / budget) * 100)) : 0;
  const overBudget = budget > 0 && spentThisMonth > budget;

  // The rider's ride in progress, live from Firestore
  const now = useNow();
  const latestRide = useRiderRides(ownUid, 1).rides?.[0] ?? null;
  const activeRide = latestRide && isLive(latestRide) ? latestRide : null;

  // Recently viewed items stored on this device
  const [recentlyViewed] = useState<any[]>(() => readJson('urbanNet_recentlyViewed', []));

  const shortcuts: { label: string; hint: string; icon: typeof Car; onClick: () => void }[] = [
    { label: 'Services', hint: 'Find a local pro', icon: Briefcase, onClick: () => navigateTab('services') },
    { label: 'Marketplace', hint: 'Buy and sell nearby', icon: ShoppingBag, onClick: () => navigateTab('marketplace') },
    { label: 'Rides', hint: 'Get a lift', icon: Car, onClick: () => navigateTab('rides') },
    { label: 'Fetch it', hint: 'Send a courier', icon: Package, onClick: () => setShowFetch(true) },
    { label: 'Charity', hint: 'Donate items or food', icon: HeartHandshake, onClick: () => setShowCharity(true) },
    { label: 'Showcase', hint: 'Real work by local pros', icon: Images, onClick: () => navigateTab('showcase') },
  ];

  const firstName = profile?.firstName || profile?.username || '';
  const points = profile?.rewardsPoints || 0;

  return (
    <div className="max-w-md md:max-w-2xl lg:max-w-5xl xl:max-w-6xl mx-auto h-[calc(100dvh-64px)] max-h-[calc(100dvh-64px)] overflow-hidden flex flex-col pt-4 px-4 pb-2 w-full">
      {showFetch && <FetchView onBack={() => setShowFetch(false)} />}
      {showCharity && <CharityView onBack={() => setShowCharity(false)} />}
      {showMap && <MapView onBack={() => setShowMap(false)} />}

      <div className="flex-1 overflow-y-auto no-scrollbar pb-48 lg:pb-24 select-none text-left">
        {/* Page title */}
        <div className="pt-2 pb-5">
          <h1 className="text-2xl font-semibold text-slate-900 leading-tight">
            {isGuest ? 'Welcome to KonnectS' : greeting(firstName)}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {isGuest
              ? 'Browse services, rides and the marketplace. Create an account when you are ready to book.'
              : activeRequests.length > 0
                ? `You have ${activeRequests.length} active ${activeRequests.length === 1 ? 'request' : 'requests'}.`
                : 'What do you need today?'}
            {!isGuest && points > 0 && (
              <span className="text-slate-500"> · {points.toLocaleString()} reward points</span>
            )}
          </p>
        </div>

        {/* Segmented control */}
        <div className="flex bg-slate-100 p-1 rounded-xl mb-5 max-w-sm">
          {([
            ['overview', 'Overview'],
            ['community', 'Community'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setSegment(key)}
              className={`flex-1 py-2 text-sm font-medium rounded-lg transition-colors cursor-pointer border-none ${
                segment === key ? 'bg-white text-slate-900 shadow-sm' : 'bg-transparent text-slate-500 hover:text-slate-700'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <AnimatePresence mode="wait">
          {segment === 'overview' ? (
            <motion.div
              key="overview"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="space-y-7"
            >
              {/* Shortcuts */}
              <section>
                <div className="flex justify-between items-center mb-3">
                  <h2 className="text-base font-semibold text-slate-900">Explore</h2>
                  <button
                    onClick={() => setShowMap(true)}
                    className="flex items-center gap-1 text-sm font-medium text-brand bg-transparent border-none cursor-pointer"
                  >
                    <MapIcon size={14} />
                    Open map
                  </button>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                  {shortcuts.map((s) => (
                    <button
                      key={s.label}
                      id={`top-service-cat-${s.label.toLowerCase().replace(/\s+/g, '-')}`}
                      onClick={() => {
                        haptics.light();
                        s.onClick();
                      }}
                      className={`${card} p-4 flex items-center gap-3 text-left hover:border-slate-300 active:scale-[0.98] transition-all cursor-pointer`}
                    >
                      <span className="w-10 h-10 rounded-xl bg-slate-50 text-brand flex items-center justify-center shrink-0">
                        <s.icon size={20} />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-slate-900 truncate">{s.label}</span>
                        <span className="block text-xs text-slate-500 truncate">{s.hint}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </section>

              {/* Jobs to confirm or review, and job photos to approve */}
              <CustomerJobPrompts bookings={bookings} />

              {/* Active requests */}
              {activeRequests.length > 0 && (
                <section>
                  <div className="flex justify-between items-center mb-3">
                    <h2 className="text-base font-semibold text-slate-900">Active requests</h2>
                    <span className="text-xs font-medium text-slate-500">{activeRequests.length} open</span>
                  </div>
                  <div className="space-y-3">
                    {activeRequests.map((req) => {
                      const price = req.suggestedPrice ?? req.price;
                      return (
                        <div key={req.id} className={`${card} p-4 flex items-center justify-between gap-3`}>
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="w-10 h-10 rounded-xl bg-slate-50 text-slate-600 flex items-center justify-center shrink-0">
                              {req.status === 'accepted' ? <Check size={18} /> : req.status === 'negotiating' ? <MessageSquare size={18} /> : <Clock size={18} />}
                            </span>
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-slate-900 capitalize truncate">{req.serviceType}</p>
                              <p className="text-xs text-slate-500">{bookingStatusLabel(req.status)}</p>
                            </div>
                          </div>
                          {req.origin === 'showcase' ? (
                            <button
                              type="button"
                              onClick={() => navigate(showcasePath({ view: 'requests' }))}
                              className="shrink-0 text-sm font-semibold text-brand hover:underline cursor-pointer border-none bg-transparent"
                            >
                              View
                            </button>
                          ) : price != null && <p className="text-sm font-semibold text-slate-900 shrink-0">{money(Number(price))}</p>}
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Recent activity */}
              <section>
                <h2 className="text-base font-semibold text-slate-900 mb-3">Recent activity</h2>
                <div className="space-y-3">
                  {activeRide && (
                    <button
                      onClick={() => navigateTab('rides')}
                      className={`${card} w-full p-4 flex items-center justify-between gap-3 text-left cursor-pointer hover:border-slate-300 transition-colors`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-10 h-10 rounded-xl bg-slate-50 text-brand flex items-center justify-center shrink-0">
                          <Car size={18} />
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 truncate">Ride to {activeRide.destination}</p>
                          <p className="text-xs text-slate-500 truncate">{statusHeadline(activeRide, 'rider', now)}</p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-sm font-semibold text-slate-900">{formatPence(activeRide.fareEstimatePence)}</p>
                        <ChevronRight size={16} className="text-slate-300 ml-auto" />
                      </div>
                    </button>
                  )}

                  {lastBooking && (
                    <div className={`${card} p-4 flex items-center justify-between gap-3`}>
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-10 h-10 rounded-xl bg-slate-50 text-slate-600 flex items-center justify-center shrink-0">
                          <Briefcase size={18} />
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 capitalize truncate">{lastBooking.serviceType}</p>
                          <p className="text-xs text-slate-500">
                            Latest booking · {bookingStatusLabel(lastBooking.status)}
                          </p>
                        </div>
                      </div>
                      {(lastBooking.suggestedPrice ?? lastBooking.price) != null && (
                        <p className="text-sm font-semibold text-slate-900 shrink-0">
                          {money(Number(lastBooking.suggestedPrice ?? lastBooking.price))}
                        </p>
                      )}
                    </div>
                  )}

                  {recentlyViewed.length > 0 && (
                    <div className={`${card} p-4`}>
                      <div className="flex justify-between items-center mb-3">
                        <p className="text-sm font-semibold text-slate-900">Recently viewed</p>
                        <button
                          onClick={() => navigate(marketplacePath({ view: 'browse' }))}
                          className="text-sm font-medium text-brand bg-transparent border-none cursor-pointer"
                        >
                          Browse marketplace
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {recentlyViewed.slice(0, 2).map((item: any, idx: number) => (
                          <button
                            key={idx}
                            onClick={() => navigate(typeof item.id === 'string' && item.id ? marketplacePath({ view: 'item', itemId: item.id }) : marketplacePath({ view: 'browse' }))}
                            className="flex items-center gap-3 p-2 rounded-xl bg-slate-50 hover:bg-slate-100 text-left border-none cursor-pointer transition-colors"
                          >
                            {item.image ? (
                              <img src={item.image} className="w-10 h-10 rounded-lg object-cover shrink-0" alt="" />
                            ) : (
                              <span className="w-10 h-10 rounded-lg bg-white text-slate-500 flex items-center justify-center shrink-0">
                                <ShoppingBag size={16} />
                              </span>
                            )}
                            <span className="min-w-0">
                              <span className="block text-sm font-medium text-slate-900 truncate">{item.title}</span>
                              {item.price != null && <span className="block text-xs text-slate-500">{money(Number(item.price))}</span>}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {!activeRide && !lastBooking && recentlyViewed.length === 0 && (
                    <div className="p-6 text-center rounded-2xl border border-dashed border-slate-200 bg-white">
                      <Clock className="mx-auto text-slate-300 mb-2" size={22} />
                      <p className="text-sm font-medium text-slate-900">Nothing here yet</p>
                      <p className="text-sm text-slate-500 mt-1">Book a service, request a ride or browse the marketplace and it will show up here.</p>
                    </div>
                  )}
                </div>
              </section>

              {/* Monthly spending */}
              {!isGuest && (
                <section>
                  <h2 className="text-base font-semibold text-slate-900 mb-3">Spending this month</h2>
                  <div className={`${card} p-5 space-y-4`}>
                    <div className="flex items-end justify-between gap-4">
                      <div>
                        <p className="text-xs text-slate-500">Booked services</p>
                        <p className="text-2xl font-semibold text-slate-900">{money(spentThisMonth)}</p>
                      </div>
                      <label className="flex flex-col items-end gap-1">
                        <span className="text-xs text-slate-500">Monthly budget</span>
                        <span className="flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5">
                          <span className="text-sm text-slate-500">£</span>
                          <input
                            type="number"
                            min="0"
                            inputMode="decimal"
                            placeholder="Set"
                            value={budget || ''}
                            onChange={(e) => updateBudget(e.target.value)}
                            className="w-20 bg-transparent text-sm font-medium text-slate-900 focus:outline-none"
                          />
                        </span>
                      </label>
                    </div>

                    {budget > 0 ? (
                      <div>
                        <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${overBudget ? 'bg-rose-500' : 'bg-brand'}`}
                            style={{ width: `${budgetUsed}%` }}
                          />
                        </div>
                        <p className={`text-xs mt-2 ${overBudget ? 'text-rose-600' : 'text-slate-500'}`}>
                          {overBudget
                            ? `${money(spentThisMonth - budget)} over your budget`
                            : `${money(budget - spentThisMonth)} left of your ${money(budget)} budget`}
                        </p>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">Enter a monthly budget to see how much you have left. It is saved on this device only.</p>
                    )}
                  </div>
                </section>
              )}
            </motion.div>
          ) : (
            <motion.div
              key="community"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="space-y-6"
            >
              <CommunitySafety />
              <CommunityPulse />
              <CommunityBoard />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Quick actions (includes the SOS flow) */}
      <div className="fixed bottom-[128px] right-4 lg:bottom-24 lg:right-6 z-40">
        <AnimatePresence>
          {quickActionsOpen && (
            <>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setQuickActionsOpen(false)}
                className="fixed inset-0 bg-slate-900/30 z-30"
              />
              <motion.div
                initial={{ opacity: 0, y: 12, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 12, scale: 0.95 }}
                className="absolute bottom-16 right-0 flex flex-col items-end gap-2.5 z-40 min-w-[220px]"
              >
                {/* Keep the menu open on SOS: closing it would unmount QuickSOS
                    and its contact and countdown dialogs before they appear. */}
                <div className="w-full flex justify-end">
                  <QuickSOS compact />
                </div>
                {[
                  { label: 'Book a ride', icon: Car, run: () => navigateTab('rides') },
                  { label: 'Sell something', icon: ShoppingBag, run: () => requireWorkerMode('sell') && navigateTab('marketplace') },
                  { label: 'Hire a pro', icon: Briefcase, run: () => navigateTab('services') },
                  { label: 'Send a courier', icon: Package, run: () => setShowFetch(true) },
                ].map((a) => (
                  <button
                    key={a.label}
                    type="button"
                    onClick={() => {
                      setQuickActionsOpen(false);
                      a.run();
                    }}
                    className="flex items-center justify-between gap-3 w-full bg-white hover:bg-slate-50 text-slate-900 py-3 px-4 rounded-xl shadow-md border border-slate-200 active:scale-95 transition-all text-sm font-medium cursor-pointer"
                  >
                    <span>{a.label}</span>
                    <a.icon size={16} className="text-brand" />
                  </button>
                ))}
              </motion.div>
            </>
          )}
        </AnimatePresence>

        <motion.button
          whileTap={{ scale: 0.95 }}
          onClick={() => {
            haptics.light();
            setQuickActionsOpen(!quickActionsOpen);
          }}
          aria-label={quickActionsOpen ? 'Close quick actions' : 'Open quick actions'}
          className={`w-14 h-14 rounded-full flex items-center justify-center text-white shadow-lg transition-all cursor-pointer border-none z-40 ${
            quickActionsOpen ? 'bg-slate-900 rotate-45' : 'bg-brand'
          }`}
        >
          <Plus size={26} />
        </motion.button>
      </div>
    </div>
  );
}
