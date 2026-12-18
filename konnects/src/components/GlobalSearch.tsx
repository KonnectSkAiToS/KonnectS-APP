/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from 'react';
import { Search, SlidersHorizontal, Star, ShieldCheck, X, Clock } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { haptics } from '../utils/haptics';

const TRADES_AND_SERVICES_KEYWORDS = [
  "Accountant", "Actuary", "Administrative Assistant", "AI Engineer", "Aerospace Engineer", 
  "Agricultural Engineer", "Architect", "Archivist", "Art Director", "Auditor", "Baker", 
  "Banker", "Barber", "Biologist", "Bookkeeper", "Bricklayer", "Business Analyst", "Carpenter", 
  "Cashier", "Chef", "Chemist", "Civil Engineer", "Cloud Engineer", "Construction Manager", 
  "Content Creator", "Customer Service Representative", "Cybersecurity Analyst", "Data Analyst", 
  "Data Engineer", "Data Scientist", "Delivery Driver", "Dentist", "Dermatologist", "Designer", 
  "Dietitian", "Doctor", "Economist", "Electrician", "Electronics Engineer", 
  "Emergency Medical Technician", "Environmental Scientist", "Event Planner", "Farmer", 
  "Financial Advisor", "Financial Analyst", "Firefighter", "Flight Attendant", "Forester", 
  "Gardener", "Geneticist", "Geologist", "Graphic Designer", "Hairdresser", "Healthcare Assistant", 
  "Historian", "Hotel Manager", "Human Resources Manager", "Industrial Designer", "Industrial Engineer", 
  "Insurance Agent", "Interior Designer", "IT Support Specialist", "Journalist", "Judge", 
  "Laboratory Technician", "Lawyer", "Librarian", "Logistics Manager", "Machine Operator", 
  "Marketing Manager", "Mechanical Engineer", "Mechanic", "Medical Laboratory Scientist", "Midwife", 
  "Musician", "Network Engineer", "Nurse", "Nutritionist", "Occupational Therapist", "Office Manager", 
  "Operations Manager", "Optometrist", "Paramedic", "Pharmacist", "Photographer", "Physical Therapist", 
  "Physician", "Pilot", "Plumber", "Police Officer", "Product Manager", "Professor", "Project Manager", 
  "Psychiatrist", "Psychologist", "Quality Assurance Engineer", "Quantity Surveyor", "Radiographer", 
  "Real Estate Agent", "Receptionist", "Research Scientist", "Robotics Engineer", "Sales Representative", 
  "Scientist", "Social Worker", "Software Developer", "Software Engineer", "Statistician", "Surgeon", 
  "Teacher", "Technical Writer", "Technician", "Therapist", "Translator", "Truck Driver", "UI Designer", 
  "UX Designer", "Urban Planner", "Veterinarian", "Video Editor", "Warehouse Worker", "Web Developer", 
  "Welder", "Writer", "X-ray Technologist", "Yoga Instructor", "Youth Worker", "Zoologist",
  "plumber", "electrician", "handyman", "cleaner", "tutor", "gardener", "expert", "specialist", "service"
];

const MARKETPLACE_KEYWORDS = [
  "chair", "sofa", "armchair", "table", "desks", "lamp", "mirror", "vintage", "retro", "antique",
  "furniture", "clothes", "shirt", "shoe", "bag", "electronics", "phone", "laptop", "guitar", "plant",
  "book", "bicycle", "seller", "items", "goods", "shop", "buy", "deal", "discount", "thrift"
];

const RIDE_KEYWORDS = [
  "ride", "cab", "taxi", "driver", "car", "uber", "transport", "pickup", "dropoff", "commute", "journey"
];

type Panel = 'none' | 'recent' | 'filters';

const DISTANCES = [
  { label: 'Any distance', value: 'all' },
  { label: 'Under 1 mi', value: '1' },
  { label: 'Under 3 mi', value: '3' },
  { label: 'Under 5 mi', value: '5' },
];
const RATINGS = [
  { label: 'Any rating', value: 'all' },
  { label: '4.5 and up', value: '4.5' },
  { label: '4.8 and up', value: '4.8' },
];

/**
 * One search field for the top bar. Filters live inside it (the button on
 * the right), so there is a single place to search and refine.
 */
export function GlobalSearch() {
  const [query, setQuery] = useState('');
  const [panel, setPanel] = useState<Panel>('none');
  const rootRef = useRef<HTMLDivElement>(null);

  const [distance, setDistance] = useState(() => localStorage.getItem('global_filter_distance') || 'all');
  const [rating, setRating] = useState(() => localStorage.getItem('global_filter_rating') || 'all');
  const [verified, setVerified] = useState(() => localStorage.getItem('global_filter_verified') === 'true');
  const [recent, setRecent] = useState<string[]>(() => {
    try {
      const stored = localStorage.getItem('konnects_recent_searches');
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  });

  const activeFilters = (distance !== 'all' ? 1 : 0) + (rating !== 'all' ? 1 : 0) + (verified ? 1 : 0);

  // Close the panel on an outside click or Escape.
  useEffect(() => {
    if (panel === 'none') return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setPanel('none');
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPanel('none');
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [panel]);

  const announceFilters = () => window.dispatchEvent(new CustomEvent('urbanNet_filters_updated'));
  // Other screens (Services' quick filter chips) write the same keys; stay in step with them.
  useEffect(() => {
    const resync = () => {
      setDistance(localStorage.getItem('global_filter_distance') || 'all');
      setRating(localStorage.getItem('global_filter_rating') || 'all');
      setVerified(localStorage.getItem('global_filter_verified') === 'true');
    };
    window.addEventListener('urbanNet_filters_updated', resync);
    return () => window.removeEventListener('urbanNet_filters_updated', resync);
  }, []);
  const changeDistance = (v: string) => {
    setDistance(v);
    localStorage.setItem('global_filter_distance', v);
    announceFilters();
  };
  const changeRating = (v: string) => {
    setRating(v);
    localStorage.setItem('global_filter_rating', v);
    announceFilters();
  };
  const changeVerified = (v: boolean) => {
    setVerified(v);
    localStorage.setItem('global_filter_verified', v ? 'true' : 'false');
    announceFilters();
  };
  const resetFilters = () => {
    changeDistance('all');
    changeRating('all');
    changeVerified(false);
  };

  const rememberSearch = (term: string) => {
    const updated = [term, ...recent.filter((q) => q.toLowerCase() !== term.toLowerCase())].slice(0, 5);
    setRecent(updated);
    localStorage.setItem('konnects_recent_searches', JSON.stringify(updated));
  };
  const clearRecent = () => {
    setRecent([]);
    localStorage.removeItem('konnects_recent_searches');
  };

  const runSearch = (raw: string) => {
    const term = raw.trim();
    if (!term) return;
    const lower = term.toLowerCase();

    let tab: 'marketplace' | 'services' | 'rides' = 'services';
    if (RIDE_KEYWORDS.some((k) => lower.includes(k))) tab = 'rides';
    else if (MARKETPLACE_KEYWORDS.some((k) => lower.includes(k))) tab = 'marketplace';
    else if (TRADES_AND_SERVICES_KEYWORDS.some((k) => lower.includes(k.toLowerCase()))) tab = 'services';

    rememberSearch(term);
    setPanel('none');
    setQuery('');
    haptics.light();

    const w = window as any;
    if (w.__setGlobalSearchTerm) {
      w.__setGlobalSearchTerm(tab, term);
    } else if (w.__navigateTab) {
      w.__navigateTab(tab);
      window.dispatchEvent(new CustomEvent('global-search', { detail: { tab, term } }));
    }
  };

  const chip = (selected: boolean) =>
    `px-3 py-1.5 rounded-full text-sm border cursor-pointer transition-colors ${
      selected
        ? 'bg-slate-900 text-white border-slate-900'
        : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
    }`;

  return (
    <div ref={rootRef} className="relative w-full min-w-0">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          runSearch(query);
        }}
        className={`flex items-center gap-1 h-11 pl-3 min-[360px]:pl-3.5 pr-1 min-[360px]:pr-1.5 rounded-full border overflow-hidden bg-slate-50 transition-colors ${
          panel !== 'none' ? 'border-slate-300 bg-white shadow-sm' : 'border-slate-200 hover:border-slate-300'
        }`}
      >
        <Search size={17} className="text-slate-400 shrink-0" aria-hidden="true" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => setPanel((p) => (p === 'filters' ? p : recent.length > 0 ? 'recent' : 'none'))}
          aria-label="Search KonnectS"
          placeholder="Search services, items or rides"
          className="flex-1 min-w-0 bg-transparent border-none outline-none px-2 text-sm text-slate-900 placeholder:text-slate-400"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear search"
            className="p-1.5 text-slate-400 hover:text-slate-700 bg-transparent border-none cursor-pointer rounded-full"
          >
            <X size={15} />
          </button>
        )}
        <span className="hidden min-[360px]:block w-px h-5 bg-slate-200 mx-0.5 shrink-0" aria-hidden="true" />
        <button
          type="button"
          onClick={() => setPanel((p) => (p === 'filters' ? 'none' : 'filters'))}
          aria-label="Filters"
          aria-expanded={panel === 'filters'}
          className={`relative flex shrink-0 items-center gap-1.5 h-8 px-2 min-[360px]:px-2.5 rounded-full text-sm font-medium border-none cursor-pointer transition-colors ${
            panel === 'filters' || activeFilters > 0
              ? 'bg-slate-900 text-white'
              : 'bg-transparent text-slate-600 hover:bg-slate-100'
          }`}
        >
          <SlidersHorizontal size={15} />
          <span className="hidden sm:inline">Filters</span>
          {activeFilters > 0 && (
            <span className="min-w-4 h-4 px-1 rounded-full bg-white text-slate-900 text-xs font-semibold flex items-center justify-center leading-none">
              {activeFilters}
            </span>
          )}
        </button>
      </form>

      <AnimatePresence>
        {panel !== 'none' && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.12 }}
            className="absolute left-0 right-0 top-[calc(100%+8px)] z-50 bg-white border border-slate-200 rounded-2xl shadow-xl p-4 text-left"
          >
            {panel === 'recent' && (
              <div>
                <div className="flex justify-between items-center mb-2">
                  <span className="text-sm font-semibold text-slate-900">Recent searches</span>
                  <button
                    type="button"
                    onClick={clearRecent}
                    className="text-sm text-slate-500 hover:text-slate-900 bg-transparent border-none cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
                <ul className="m-0 p-0 list-none">
                  {recent.map((term) => (
                    <li key={term}>
                      <button
                        type="button"
                        onClick={() => runSearch(term)}
                        className="w-full flex items-center gap-2.5 px-2 py-2 rounded-lg text-sm text-slate-700 hover:bg-slate-50 text-left bg-transparent border-none cursor-pointer"
                      >
                        <Clock size={15} className="text-slate-400 shrink-0" />
                        <span className="truncate">{term}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {panel === 'filters' && (
              <div className="space-y-4">
                <div>
                  <p className="text-sm font-semibold text-slate-900 mb-2">Distance</p>
                  <div className="flex flex-wrap gap-2">
                    {DISTANCES.map((d) => (
                      <button key={d.value} type="button" onClick={() => changeDistance(d.value)} className={chip(distance === d.value)}>
                        {d.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="text-sm font-semibold text-slate-900 mb-2">Rating</p>
                  <div className="flex flex-wrap gap-2">
                    {RATINGS.map((r) => (
                      <button key={r.value} type="button" onClick={() => changeRating(r.value)} className={`${chip(rating === r.value)} flex items-center gap-1`}>
                        {r.value !== 'all' && <Star size={13} className={rating === r.value ? 'fill-white' : 'fill-slate-400 text-slate-400'} />}
                        {r.label}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <span className="flex items-center gap-2 text-sm text-slate-700">
                    <ShieldCheck size={16} className="text-slate-500" />
                    Verified traders only
                  </span>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={verified}
                    onChange={(e) => changeVerified(e.target.checked)}
                    className="w-5 h-5 accent-slate-900 cursor-pointer"
                  />
                </label>

                <div className="flex justify-between items-center pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={resetFilters}
                    disabled={activeFilters === 0}
                    className="text-sm text-slate-500 hover:text-slate-900 disabled:opacity-40 disabled:cursor-default bg-transparent border-none cursor-pointer"
                  >
                    Reset
                  </button>
                  <button
                    type="button"
                    onClick={() => setPanel('none')}
                    className="px-4 py-2 rounded-full bg-slate-900 text-white text-sm font-medium border-none cursor-pointer active:scale-95 transition-transform"
                  >
                    Done
                  </button>
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
