/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Search, Sparkles, Bell, MapPin, SlidersHorizontal, ShieldCheck, Star } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useAuth } from '../../contexts/AuthContext';

export interface DesktopHeaderProps {
  onOpenNotifications?: () => void;
  unreadCount?: number;
}

const TRADES_AND_SERVICES_KEYWORDS = [
  "plumber", "electrician", "handyman", "cleaner", "tutor", "gardener", "expert", "specialist", "service", "mechanic"
];
const MARKETPLACE_KEYWORDS = [
  "chair", "sofa", "armchair", "table", "desks", "lamp", "mirror", "vintage", "retro", "antique", "furniture", "electronics"
];
const RIDE_KEYWORDS = [
  "ride", "cab", "taxi", "driver", "car", "uber", "transport", "pickup", "commute"
];

export function DesktopHeader({ onOpenNotifications, unreadCount = 0 }: DesktopHeaderProps) {
  const { profile } = useAuth();
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [isDropdownFocused, setIsDropdownFocused] = useState(false);
  const [showFilters, setShowFilters] = useState(false);

  const [distanceFilter, setDistanceFilter] = useState(() => {
    try {
      return (typeof localStorage !== 'undefined' && localStorage.getItem('global_filter_distance')) || 'all';
    } catch {
      return 'all';
    }
  });

  const [ratingFilter, setRatingFilter] = useState(() => {
    try {
      return (typeof localStorage !== 'undefined' && localStorage.getItem('global_filter_rating')) || 'all';
    } catch {
      return 'all';
    }
  });

  const [verifiedFilter, setVerifiedFilter] = useState(() => {
    try {
      return typeof localStorage !== 'undefined' && localStorage.getItem('global_filter_verified') === 'true';
    } catch {
      return false;
    }
  });

  const updateDistanceFilter = (val: string) => {
    setDistanceFilter(val);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('global_filter_distance', val);
      }
    } catch {}
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('urbanNet_filters_updated'));
    }
  };

  const updateRatingFilter = (val: string) => {
    setRatingFilter(val);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('global_filter_rating', val);
      }
    } catch {}
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('urbanNet_filters_updated'));
    }
  };

  const updateVerifiedFilter = (val: boolean) => {
    setVerifiedFilter(val);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('global_filter_verified', val ? 'true' : 'false');
      }
    } catch {}
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('urbanNet_filters_updated'));
    }
  };

  const trendingSearches = ['Plumber', 'Taxi ride', 'Vintage Sofa', 'Eco Cleaner', 'Electrician'];

  const triggerSearchAction = (queryStr: string) => {
    setIsSearching(true);
    const lowerQuery = queryStr.toLowerCase();

    let targetTab: 'home' | 'marketplace' | 'services' | 'rides' = 'services';
    if (RIDE_KEYWORDS.some((k) => lowerQuery.includes(k))) {
      targetTab = 'rides';
    } else if (MARKETPLACE_KEYWORDS.some((k) => lowerQuery.includes(k))) {
      targetTab = 'marketplace';
    } else {
      targetTab = 'services';
    }

    setTimeout(() => {
      setIsSearching(false);
      setSearchQuery('');
      if ((window as any).__setGlobalSearchTerm) {
        (window as any).__setGlobalSearchTerm(targetTab, queryStr);
      } else if ((window as any).__navigateTab) {
        (window as any).__navigateTab(targetTab);
        window.dispatchEvent(new CustomEvent('global-search', { detail: { tab: targetTab, term: queryStr } }));
      }
    }, 450);
  };

  const handleSearchSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const queryStr = searchQuery.trim();
    if (!queryStr) return;
    setIsDropdownFocused(false);
    triggerSearchAction(queryStr);
  };

  return (
    <header className="hidden md:flex sticky top-0 z-30 w-full bg-white/80 dark:bg-slate-900/80 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800 px-6 py-3.5 items-center justify-between gap-4">
      {/* Search Input Bar */}
      <form onSubmit={handleSearchSubmit} className="relative flex-1 max-w-xl">
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onFocus={() => setIsDropdownFocused(true)}
            onBlur={() => setTimeout(() => setIsDropdownFocused(false), 200)}
            placeholder="Search across services, goods, and rides... (e.g. Electrician, Chair)"
            className="w-full pl-10 pr-24 py-2.5 bg-slate-50 dark:bg-slate-800/80 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 text-xs font-bold text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-600 transition-all"
          />
          <button
            type="submit"
            disabled={isSearching}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-[10px] uppercase tracking-wider rounded-xl transition-all flex items-center space-x-1"
          >
            {isSearching ? (
              <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" />
            ) : (
              <>
                <Sparkles size={11} />
                <span>Search</span>
              </>
            )}
          </button>
        </div>

        {/* Dropdown Suggestions */}
        <AnimatePresence>
          {isDropdownFocused && (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              className="absolute left-0 right-0 top-12 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl z-50 p-3.5 space-y-2 text-left"
            >
              <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest block">
                Trending in Shoreditch E1
              </span>
              <div className="flex flex-wrap gap-1.5">
                {trendingSearches.map((term, i) => (
                  <button
                    key={i}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setSearchQuery(term);
                      setIsDropdownFocused(false);
                      triggerSearchAction(term);
                    }}
                    className="px-2.5 py-1 bg-slate-50 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 text-slate-700 dark:text-slate-300 hover:text-indigo-600 rounded-xl text-[10px] font-bold transition-all"
                  >
                    🔥 {term}
                  </button>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </form>

      {/* Right Controls */}
      <div className="flex items-center space-x-3 shrink-0">
        {/* Filter Toggle */}
        <button
          type="button"
          onClick={() => setShowFilters(!showFilters)}
          className={`flex items-center space-x-1.5 px-3 py-2 rounded-2xl border text-xs font-bold transition-all ${
            showFilters
              ? 'bg-slate-900 text-white dark:bg-indigo-600 border-transparent'
              : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
          }`}
          title="Search Filters"
        >
          <SlidersHorizontal size={14} />
          <span className="text-[11px] font-black uppercase tracking-wider">Filters</span>
          {(distanceFilter !== 'all' || ratingFilter !== 'all' || verifiedFilter) && (
            <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-pulse" />
          )}
        </button>

        {/* Notifications Button */}
        <button
          type="button"
          onClick={onOpenNotifications}
          className="relative p-2.5 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-750 rounded-2xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 transition-all shadow-sm"
          title="Open Notifications Center"
        >
          <Bell size={18} className={unreadCount > 0 ? 'text-indigo-600 dark:text-indigo-400' : ''} />
          {unreadCount > 0 && (
            <span className="absolute -top-1 -right-1 bg-indigo-600 text-white font-black text-[8px] w-5 h-5 flex items-center justify-center rounded-full border-2 border-white dark:border-slate-900">
              {unreadCount}
            </span>
          )}
        </button>

        {/* Status Pill */}
        <div className="hidden lg:flex items-center space-x-1.5 px-3 py-2 bg-slate-900 text-white rounded-2xl text-[10px] font-mono tracking-wider uppercase shadow-sm">
          <MapPin size={11} className="text-indigo-400 animate-pulse" />
          <span>{profile?.isWorkerMode ? 'Worker Pro Online' : 'London E1'}</span>
        </div>
      </div>
    </header>
  );
}
