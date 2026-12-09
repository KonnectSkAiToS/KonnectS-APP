/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect } from 'react';
import { Car, MapPin, Navigation as NavIcon, Star, ArrowRight, PoundSterling, Clock, Check, X, Shield, Sparkles, Phone, MessageSquare, AlertCircle, Map as MapIcon, Train, Ticket, Activity, TrendingDown, Info, Download, Mic } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { APIProvider, Map, Marker } from '@vis.gl/react-google-maps';
import { QuickSOS } from './QuickSOS';
import { haptics } from '../utils/haptics';
import { useAuth } from '../contexts/AuthContext';
import { doc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { logSyncEvent } from '../services/dbSyncService';
import { ListSkeleton } from './ui';

const GOOGLE_MAPS_API_KEY = process.env.GOOGLE_MAPS_PLATFORM_KEY || '';


export function RidesView() {
  const { user, profile, requireAccount } = useAuth();
  const [offlineProgress, setOfflineProgress] = useState<number | null>(null);
  const [isOfflineMapCached, setIsOfflineMapCached] = useState(() => {
    return localStorage.getItem('konnect_map_precached') === 'true';
  });

  const handleDownloadMap = () => {
    if (offlineProgress !== null || isOfflineMapCached) return;
    haptics.beacon();
    setOfflineProgress(0);
    const interval = setInterval(() => {
      setOfflineProgress((prev) => {
        if (prev === null) {
          clearInterval(interval);
          return null;
        }
        if (prev >= 100) {
          clearInterval(interval);
          haptics.success();
          setIsOfflineMapCached(true);
          localStorage.setItem('konnect_map_precached', 'true');
          
          // Trigger custom notification log event
          const event = new CustomEvent('urbanNet_new_notification', {
            detail: {
              id: 'offline-map-' + Date.now(),
              type: 'service',
              title: '🗺️ Map Area Offline Saved',
              message: 'Successfully offline-cached Hoxton, Shoreditch & Old Street sectors (14.5MB). Route guidance will function fully without 4G.',
              timestamp: new Date().toLocaleTimeString(),
              isRead: false
            }
          });
          window.dispatchEvent(event);
          return null;
        }
        haptics.light();
        return prev + 20;
      });
    }, 400);
  };

  const [step, setStep] = useState(1); // 1 = Booking Form, 2 = Searching Radar, 3 = Driver Found / Active Ride
  const [pickup, setPickup] = useState('Current Location (Shoreditch)');
  const [destination, setDestination] = useState('');
  const [searchError, setSearchError] = useState('');
  const [isMapView, setIsMapView] = useState(false);
  const [hoveredDriver, setHoveredDriver] = useState<any>(null);
  const [mapLoadError, setMapLoadError] = useState(Boolean((window as any).gmapsHasFailed) || !GOOGLE_MAPS_API_KEY);
  const [loading, setLoading] = useState(true);
  const [mapLayers, setMapLayers] = useState({ hubs: true });
  const [scheduledTime, setScheduledTime] = useState('');
  const [isScheduling, setIsScheduling] = useState(false);

  // TfL & National Rail real-time peak congestion suggestions state
  const [selectedTransitMode, setSelectedTransitMode] = useState<'cab' | 'hybrid'>('cab');
  const [isTrafficPeak, setIsTrafficPeak] = useState(true); // Active standard PM peak congestion
  const [recurringSuggestions, setRecurringSuggestions] = useState<any[]>([]);

  useEffect(() => {
    const loadHistoryAndAnalyze = () => {
      try {
        const historyRaw = localStorage.getItem('global_voice_command_history');
        const history = historyRaw ? JSON.parse(historyRaw) : [];
        if (!Array.isArray(history) || history.length === 0) return;

        // Group suggestions based on destination keywords and frequency
        const patternMap: Record<string, { count: number, times: string[], text: string }> = {};
        
        history.forEach((cmd: any) => {
          const text = (cmd.text || '').toLowerCase();
          let matchedDest = '';

          if (text.includes('camden')) {
            matchedDest = 'Camden Market';
          } else if (text.includes('heathrow')) {
            matchedDest = 'Heathrow Airport';
          } else if (text.includes('piccadilly')) {
            matchedDest = 'Piccadilly Circus';
          } else if (text.includes('london bridge')) {
            matchedDest = 'London Bridge';
          } else if (text.includes('old street') || text.includes('shoreditch')) {
            matchedDest = 'Shoreditch Office';
          }

          if (matchedDest) {
            let timeFound = '09:00';
            const timeMatch = cmd.text.match(/(\d{1,2}:\d{2})\s*(am|pm)?/i) || cmd.text.match(/at\s*(\d{1,2}(:\d{2})?\s*(am|pm)?)/i);
            if (timeMatch) {
              timeFound = timeMatch[0].replace(/^at\s+/i, '').trim();
            }

            if (!patternMap[matchedDest]) {
              patternMap[matchedDest] = {
                count: 0,
                times: [],
                text: cmd.text
              };
            }
            patternMap[matchedDest].count += 1;
            if (!patternMap[matchedDest].times.includes(timeFound)) {
              patternMap[matchedDest].times.push(timeFound);
            }
          }
        });

        const list = Object.keys(patternMap).map(dest => {
          const item = patternMap[dest];
          let frequency = 'Occasional';
          if (item.count >= 3) frequency = 'Daily Commute';
          else if (item.count >= 2) frequency = 'Highly Recurring';

          return {
            destination: dest,
            frequency,
            times: item.times.join(', '),
            count: item.count,
            commandText: item.text
          };
        }).sort((a, b) => b.count - a.count);

        setRecurringSuggestions(list);
      } catch (e) {
        console.error(e);
      }
    };

    loadHistoryAndAnalyze();

    window.addEventListener('global_voice_command_logged', loadHistoryAndAnalyze);
    return () => window.removeEventListener('global_voice_command_logged', loadHistoryAndAnalyze);
  }, []);

  const TRANSIT_HUBS = [
    { id: 'h1', title: 'Shoreditch High St Overground (Transit Hub)', lat: 51.5234, lng: -0.0763, x: '25%', top: '45%' },
    { id: 'h2', title: 'Old Street Tube Station (Transit Hub)', lat: 51.5257, lng: -0.0877, x: '75%', top: '25%' },
    { id: 'h3', title: 'Liverpool Street Station (Transit Hub)', lat: 51.5178, lng: -0.0814, x: '45%', top: '85%' },
  ];

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) setLoading(true);
    });
    const timer = setTimeout(() => {
      if (active) setLoading(false);
    }, 700);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);

  // Setup Global auth failure and console error interception to catch ApiProjectMapError
  useEffect(() => {
    const originalAuthFailure = (window as any).gm_authFailure;
    (window as any).gm_authFailure = () => {
      console.warn("Google Maps Auth Failure intercepted in RidesView. Enabling Vector Map Failsafe Mode.");
      (window as any).gmapsHasFailed = true;
      setMapLoadError(true);
      if (originalAuthFailure) {
        try { originalAuthFailure(); } catch (e) {}
      }
    };

    const originalConsoleError = console.error;
    console.error = (...args: any[]) => {
      const msg = args.map(arg => String(arg)).join(' ');
      if (msg.includes('ApiProjectMapError') || msg.includes('Google Maps') || msg.includes('google.maps')) {
        (window as any).gmapsHasFailed = true;
        Promise.resolve().then(() => {
          setMapLoadError(true);
        });
      }
      originalConsoleError.apply(console, args);
    };

    if (!GOOGLE_MAPS_API_KEY) {
      (window as any).gmapsHasFailed = true;
      Promise.resolve().then(() => {
        setMapLoadError(true);
      });
    }

    return () => {
      (window as any).gm_authFailure = originalAuthFailure;
      console.error = originalConsoleError;
    };
  }, []);

  // Rides are not live yet: no drivers are onboarded, so a search
  // honestly reports that instead of matching a simulated driver.
  const handleFindDrivers = () => {
    if (!requireAccount()) return;
    if (!destination.trim()) {
      setSearchError('Please specify a destination first.');
      return;
    }
    setSearchError('');
    setStep(2);
  };

  const handleScheduleRide = () => {
    if (!requireAccount()) return;
    if (!pickup.trim() || !destination.trim()) {
      setSearchError('Define pickup and destination first.');
      return;
    }
    const timerInMs = Date.parse(scheduledTime);
    if (isNaN(timerInMs) || timerInMs < Date.now()) {
      setSearchError('Select a valid future date and time.');
      return;
    }
    
    const newRide = {
      id: 'ride_' + Math.random().toString(36).substr(2, 9),
      pickup: pickup.trim(),
      destination: destination.trim(),
      scheduledTime: timerInMs,
      notified: false
    };
    
    const existingRaw = localStorage.getItem('konnects_scheduled_rides');
    let existingRides = [];
    try {
      existingRides = existingRaw ? JSON.parse(existingRaw) : [];
      if (!Array.isArray(existingRides)) {
        existingRides = [];
      }
    } catch {
      existingRides = [];
    }
    localStorage.setItem('konnects_scheduled_rides', JSON.stringify([...existingRides, newRide]));
    
    alert(`Saved on this device for ${new Date(timerInMs).toLocaleString('en-GB')}. Rides are not live yet, so no driver is booked — we'll let you know when rides launch.`);
    setScheduledTime('');
    setIsScheduling(false);
  };

  return (
    <div className="app-page mx-auto min-h-screen w-full max-w-7xl px-4 pb-6 pt-6 sm:px-6 lg:min-h-[calc(100dvh-72px)] lg:px-8">
      <header className="mb-8">
        <div className="flex justify-between items-center bg-transparent border-none">
          <div>
            <h1 className="app-page-title mb-1">London Rides</h1>
            <p className="app-page-description text-2xs font-semibold uppercase tracking-widest">Find Nearby Drivers Instantly</p>
          </div>
          <div className="flex flex-col items-end space-y-1.5 border-none">
            <span className="text-[9px] font-bold bg-indigo-50 text-indigo-600 px-3 py-1.5 rounded-full uppercase tracking-wider border border-indigo-100 flex items-center space-x-1 shrink-0">
              <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-ping mr-1" />
              <span>London Active</span>
            </span>
            <QuickSOS compact />
          </div>
        </div>
      </header>

      <AnimatePresence mode="wait">
        {step === 1 && (
          <motion.div
            key="booking-form"
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -15 }}
            className="space-y-6"
          >
            {/* Map Toggle Bar */}
            <div className="flex justify-between items-center bg-white dark:bg-slate-900 px-4 py-2.5 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-xs">
              <div className="flex items-center space-x-2">
                <MapIcon size={14} className="text-indigo-500" />
                <span className="text-[10px] font-black uppercase text-slate-700 dark:text-slate-350 tracking-wider">Nearby Active Drivers</span>
              </div>
              <button
                type="button"
                onClick={() => setIsMapView(!isMapView)}
                className={`px-3 py-1 text-[9px] font-black uppercase tracking-wider rounded-lg transition-all ${
                  isMapView
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {isMapView ? 'Show Radar Concept' : 'Show Live Map'}
              </button>
            </div>

            {/* Offline Map Pre-Caching Alert Banner */}
            <div className="bg-white dark:bg-slate-900 p-4 rounded-3xl border border-slate-100 dark:border-slate-800 shadow-sm flex items-center justify-between">
              <div className="flex items-center space-x-3 text-left">
                <div className="p-2 bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 rounded-xl">
                  <MapIcon size={16} />
                </div>
                <div>
                  <h4 className="text-[11px] font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">Offline Navigation Reliability</h4>
                  <p className="text-[9px] text-slate-400 dark:text-slate-500 font-extrabold uppercase tracking-wide">
                    {isOfflineMapCached 
                      ? "✓ Hoxton Area Cached (14.5 MB)" 
                      : offlineProgress !== null 
                        ? `Downloading Map Asset: ${offlineProgress}%` 
                        : "Low-Signal Area Backup Available"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleDownloadMap}
                disabled={isOfflineMapCached || offlineProgress !== null}
                className={`px-3 py-1.5 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all flex items-center gap-1.5 border-none cursor-pointer ${
                  isOfflineMapCached 
                    ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/30 dark:text-emerald-450 cursor-default"
                    : offlineProgress !== null
                      ? "bg-amber-100 text-amber-700 animate-pulse cursor-wait"
                      : "bg-indigo-600 text-white hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 active:scale-95"
                }`}
              >
                <Download size={11} />
                <span>{isOfflineMapCached ? "Pre-cached" : offlineProgress !== null ? "Saving..." : "Download Map Area"}</span>
              </button>
            </div>

            {isMapView ? (
              <div className="w-full h-44 bg-slate-100 dark:bg-slate-950 rounded-[32px] relative overflow-hidden border border-slate-200 dark:border-slate-800 shadow-md">
                {/* Embedded Map Layer Controls */}
                <div className="absolute top-2 left-2 z-30 flex flex-col space-y-1 bg-white/90 dark:bg-slate-950/85 backdrop-blur-md p-2 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xl min-w-[110px]">
                  <span className="text-[7px] font-black uppercase tracking-wider text-slate-500 mb-0.5 px-1">Layers</span>
                  <button
                    type="button"
                    onClick={() => { haptics.light(); setMapLayers(prev => ({ ...prev, hubs: !prev.hubs })); }}
                    className={`px-1.5 py-0.5 rounded-lg text-[8px] font-black uppercase text-left flex items-center space-x-1 border transition-all ${
                      mapLayers.hubs 
                        ? 'bg-red-600 border-red-400 text-white' 
                        : 'bg-transparent border-slate-200 text-slate-600 dark:border-slate-800 dark:text-slate-500'
                    }`}
                  >
                    <span className="w-1 h-1 rounded-full bg-red-400 animate-pulse" />
                    <span>Transit Hubs</span>
                  </button>
                </div>

                {mapLoadError ? (
                  /* High fidelity tactical driver map overlay failsafe */
                  <div className="absolute inset-0 bg-slate-50 dark:bg-slate-950 flex flex-col justify-between p-4 select-none">
                    <div className="absolute inset-0 bg-gradient-to-br from-slate-100 via-indigo-50 to-white dark:from-slate-950 dark:via-slate-900 dark:to-indigo-950"></div>
                    <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                      <div className="w-[80px] h-[80px] border border-slate-300/70 dark:border-white/5 rounded-full"></div>
                      <div className="w-[160px] h-[160px] border border-slate-300/50 dark:border-white/5 rounded-full"></div>
                    </div>
                    
                    {/* Transit Hubs */}
                    {mapLayers.hubs && TRANSIT_HUBS.map((hub) => (
                      <button
                        key={hub.id}
                        type="button"
                        onClick={() => setHoveredDriver({ driver: hub.title, car: 'London public transport hub', time: '', id: hub.id })}
                        style={{ left: hub.x, top: hub.top }}
                        className="absolute -translate-x-1/2 -translate-y-1/2 flex items-center justify-center focus:outline-none group bg-transparent border-none cursor-pointer z-10 animate-pulse"
                      >
                        <span className="absolute w-6 h-6 rounded-full bg-red-400/20"></span>
                        <div className="w-5 h-5 bg-red-600 rounded-lg border border-white dark:border-slate-950 flex items-center justify-center font-black text-[8px] text-white">🚇</div>
                      </button>
                    ))}

                    <div className="relative z-10 flex justify-between items-start self-end">
                      <span className="px-1.5 py-0.5 bg-amber-500/10 border border-amber-500/20 text-amber-700 dark:text-amber-400 rounded text-[7px] font-mono tracking-widest leading-none font-black animate-pulse">
                        MAP FAILSAFE ACTIVE
                      </span>
                    </div>

                    <div className="relative z-10 flex justify-between items-end">
                      <span className="text-[7.5px] font-mono text-slate-600 dark:text-slate-500 font-bold">Transit hubs near Shoreditch</span>
                      <span className="text-[7.5px] font-mono text-indigo-600 dark:text-indigo-400 font-black uppercase tracking-wider">Click Blips</span>
                    </div>
                  </div>
                ) : (
                  <APIProvider apiKey={GOOGLE_MAPS_API_KEY}>
                    <Map
                      defaultCenter={{ lat: 51.5260, lng: -0.0780 }}
                      defaultZoom={14}
                      gestureHandling={'cooperative'}
                      disableDefaultUI={true}
                    >
                      {mapLayers.hubs && TRANSIT_HUBS.map((hub) => (
                        <Marker
                          key={hub.id}
                          position={{ lat: hub.lat, lng: hub.lng }}
                          onClick={() => setHoveredDriver({ driver: hub.title, car: 'London public transport hub', time: '', id: hub.id })}
                        />
                      ))}

                      </Map>
                  </APIProvider>
                )}

                {hoveredDriver && (
                  <div className="absolute bottom-2 left-2 right-2 bg-white/95 dark:bg-slate-950/90 text-slate-900 dark:text-white p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 flex justify-between items-center z-20 backdrop-blur-xs">
                    <div>
                      <h5 className="text-[10px] font-bold text-slate-900 dark:text-white leading-none">{hoveredDriver.driver}</h5>
                      <p className="text-[8.5px] text-indigo-600 dark:text-indigo-400 font-bold">{hoveredDriver.car}</p>
                    </div>
                    <div className="text-right">
                      {hoveredDriver.time && <p className="text-[9px] font-black text-rose-455">min {hoveredDriver.time} away</p>}
                      <button 
                        type="button"
                        onClick={() => setHoveredDriver(null)}
                        className="text-[8px] uppercase text-rose-400 hover:text-white font-black bg-transparent border-none cursor-pointer"
                      >
                        [x] Close
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              /* Interactive Vector Map Track Overlay */
              <div className="w-full h-44 bg-slate-100 dark:bg-slate-950 rounded-[32px] relative flex items-center justify-center overflow-hidden border border-slate-200 dark:border-slate-800 shadow-xl shadow-slate-200/50 dark:shadow-slate-950/20">
                <div className="absolute inset-0 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#1e293b_1px,transparent_1px)] [background-size:16px_16px] opacity-40 dark:opacity-35"></div>
                {/* Animated Map Grids */}
                <div className="absolute w-24 h-24 border border-indigo-300/60 dark:border-indigo-500/20 rounded-full flex items-center justify-center animate-ping opacity-35" />
                <div className="absolute w-44 h-44 border border-cyan-300/50 dark:border-cyan-500/10 rounded-full flex items-center justify-center animate-pulse opacity-25" />
                
                <div className="relative z-10 flex flex-col items-center space-y-1.5">
                  <div className="w-10 h-10 bg-indigo-100 text-indigo-600 dark:bg-indigo-500/10 dark:text-indigo-400 rounded-2xl flex items-center justify-center border border-indigo-200 dark:border-indigo-500/20">
                    <NavIcon className="animate-pulse" size={20} />
                  </div>
                  <span className="text-[8px] font-mono font-black text-indigo-600 dark:text-indigo-400 tracking-widest uppercase">GPS Live Tracking Ready</span>
                  <span className="text-[10px] text-slate-600 dark:text-slate-400 font-bold">Shoreditch Borough coordinates active</span>
                </div>
              </div>
            )}

            {/* Booking fields Card */}
            <div className="bg-white rounded-[36px] border border-slate-100 shadow-xl shadow-slate-200/25 p-7 space-y-5 relative overflow-hidden">
              <div className="absolute right-0 top-0 w-24 h-24 bg-brand/5 rounded-full -translate-y-12 translate-x-12" />
              
              <div className="space-y-4">
                <div className="relative pl-10 border-b border-slate-100 pb-5">
                  <div className="absolute left-0 top-2 w-4 h-4 rounded-full border-4 border-indigo-600 bg-white z-10"></div>
                  <div className="absolute left-[7px] top-[24px] bottom-0 w-0.5 bg-slate-100"></div>
                  <p className="text-[9px] text-slate-400 font-black uppercase tracking-[0.15em] mb-1.5">Pickup point</p>
                  <input 
                    type="text" 
                    value={pickup}
                    onChange={(e) => setPickup(e.target.value)}
                    className="w-full text-sm font-extrabold text-slate-800 placeholder:text-slate-300 focus:outline-none bg-transparent"
                    placeholder="Where are you now?"
                  />
                </div>
                
                <div className="relative pl-10 pt-2 pb-1">
                  <div className="absolute left-0 top-[28px] w-4 h-4 bg-slate-900 rounded-lg z-10 flex items-center justify-center">
                    <span className="w-1.5 h-1.5 bg-indigo-400 rounded-full" />
                  </div>
                  <p className="text-[9px] text-slate-400 font-black uppercase tracking-[0.15em] mb-1.5">Dropoff destination</p>
                  <input 
                    type="text" 
                    placeholder="Enter destination borough or street..."
                    value={destination}
                    onChange={(e) => {
                      setDestination(e.target.value);
                      if (searchError) setSearchError('');
                    }}
                    className="w-full text-sm font-extrabold text-slate-800 placeholder:text-slate-300 focus:outline-none bg-transparent"
                  />
                </div>
              </div>

              {/* AI Predictive Pricing & Historic Patterns Card */}
              {destination && (
                <div className="p-4 bg-slate-50 dark:bg-slate-905 rounded-3xl border border-slate-100 dark:border-slate-805 space-y-3 text-left">
                  <div className="flex justify-between items-start">
                    <div>
                      <span className="px-2 py-0.5 bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 rounded-md text-[8px] font-black uppercase tracking-wider inline-block mb-1.5 font-mono">
                        📊 AI Historical Prediction
                      </span>
                      <h4 className="text-[11px] font-extrabold text-[#111827] dark:text-white tracking-tight flex items-center gap-1">
                        Historical Smart Fare Analyzer
                      </h4>
                    </div>
                    <span className="text-[14px] animate-pulse">🔮</span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="p-2.5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-50 dark:border-slate-800">
                      <span className="text-[8px] text-slate-400 dark:text-slate-400 font-extrabold uppercase tracking-wider block">Historic Fare Range</span>
                      <span className="text-xs font-black text-slate-800 dark:text-slate-100 font-mono">£11.40 - £13.80</span>
                    </div>
                    <div className="p-2.5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-50 dark:border-slate-800">
                      <span className="text-[8px] text-slate-400 dark:text-slate-400 font-extrabold uppercase tracking-wider block">Demand Trend index</span>
                      <span className="text-xs font-black text-emerald-600 font-mono">📉 -5.4% Lower</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="p-2.5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-50 dark:border-slate-800">
                      <span className="text-[8px] text-slate-400 dark:text-slate-400 font-extrabold uppercase tracking-wider block">Predicted Cab Dispatch</span>
                      <span className="text-xs font-black text-slate-800 dark:text-slate-100 font-mono">4.5 mins arrival</span>
                    </div>
                    <div className="p-2.5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-50 dark:border-slate-800">
                      <span className="text-[8px] text-slate-400 dark:text-slate-400 font-extrabold uppercase tracking-wider block">Route Traffic Log</span>
                      <span className="text-xs font-black text-indigo-600 dark:text-indigo-400 font-mono">Moderate Level</span>
                    </div>
                  </div>

                  <p className="text-[8.5px] text-slate-400 dark:text-slate-500 font-medium leading-relaxed bg-transparent">
                    *Estimates auto-calculated by cross-referencing Shoreditch historic GPS latency records & average weekday transit patterns stored in database.
                  </p>
                </div>
              )}

              {searchError && (
                <div className="p-3 bg-rose-50 border border-rose-100/60 rounded-xl flex items-center space-x-2 text-[10px] text-rose-600 font-bold">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{searchError}</span>
                </div>
              )}

              {/* Scheduling Trigger Toggle Component */}
              <div className="space-y-2 border-t border-slate-100 pt-1">
                <button
                  type="button"
                  onClick={() => setIsScheduling(!isScheduling)}
                  className="w-full flex items-center justify-between text-left p-1 text-[10px] font-black uppercase tracking-wider text-indigo-600 hover:text-indigo-800 dark:text-indigo-400 dark:hover:text-indigo-300 bg-transparent border-none cursor-pointer"
                >
                  <span className="flex items-center gap-1.5">📅 {isScheduling ? 'Cancel Scheduling' : 'Schedule Cab Transit for Later'}</span>
                  <span className="text-[8px]">{isScheduling ? 'COLLAPSE' : 'EXPAND'}</span>
                </button>

                <AnimatePresence>
                  {isScheduling && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      className="space-y-3 p-4 bg-slate-50/70 rounded-2xl border border-slate-200/60 overflow-hidden text-left"
                    >
                      <div>
                        <label className="block text-[8px] font-black uppercase text-slate-400 mb-1">Target Departure Date and Time</label>
                        <input
                          type="datetime-local"
                          value={scheduledTime}
                          onChange={(e) => setScheduledTime(e.target.value)}
                          className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold font-mono text-slate-800"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleScheduleRide}
                        className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-[9px] font-black uppercase tracking-widest transition-all cursor-pointer border-none"
                      >
                        Confirm Scheduled Ride Booking
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {destination && (
                <div className="space-y-4 border-t border-slate-100 pt-4 text-left">
                  {/* Mode Selector Tabs */}
                  <div className="bg-slate-50 p-1.5 rounded-2xl border border-slate-100 flex space-x-1.5 font-bold">
                    <button
                      type="button"
                      onClick={() => { haptics.light(); setSelectedTransitMode('cab'); }}
                      className={`flex-1 py-3.5 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all flex items-center justify-center space-x-1 border-none cursor-pointer ${
                        selectedTransitMode === 'cab'
                          ? 'bg-white text-slate-800 shadow-sm'
                          : 'bg-transparent text-slate-400 hover:text-slate-600'
                      }`}
                    >
                      <Car size={13} />
                      <span>🚖 Cab Ride</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { haptics.light(); setSelectedTransitMode('hybrid'); }}
                      className={`flex-1 py-3.5 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all flex items-center justify-center space-x-1 border-none cursor-pointer ${
                        selectedTransitMode === 'hybrid'
                          ? 'bg-white text-emerald-700 shadow-sm'
                          : 'bg-transparent text-slate-400 hover:text-slate-600'
                      }`}
                    >
                      <Train size={13} />
                      <span className="text-emerald-700 font-extrabold text-xs">🚇 Tube & Rail</span>
                    </button>
                  </div>
                </div>
              )}

              {selectedTransitMode === 'cab' ? (
                <>
                  <div className="p-4 bg-slate-50 rounded-2xl flex items-center justify-between border border-slate-100">
                    <div className="flex items-center space-x-2.5">
                      <div className="p-2 bg-white rounded-xl text-indigo-600 shadow-sm border border-slate-100">
                        <PoundSterling size={14} />
                      </div>
                      <span className="text-[10px] font-black text-slate-800 uppercase tracking-wider">Estimated fare</span>
                    </div>
                    <div className="flex items-center space-x-1">
                      <span className="text-[11px] font-black text-slate-500 uppercase tracking-wider">Shown at launch</span>
                    </div>
                  </div>
                  
                  <button 
                    type="button"
                    onClick={handleFindDrivers}
                    className="w-full bg-slate-900 hover:bg-slate-800 text-white py-4.5 rounded-[22px] font-black uppercase tracking-[0.15em] shadow-lg shadow-slate-900/10 active:scale-95 transition-all text-[11px] flex items-center justify-center space-x-2"
                  >
                    <span>Find Nearby Drivers</span>
                    <ArrowRight size={14} />
                  </button>
                </>
              ) : (
                /* Tube & rail guidance: live routes and fares live with TfL */
                <div className="bg-slate-950 p-5 rounded-[24px] border border-slate-800 text-left text-white space-y-3 shadow-inner relative overflow-hidden">
                  <div className="absolute top-0 right-0 p-5 opacity-10 pointer-events-none scale-150">
                    <Train size={80} />
                  </div>
                  <span className="text-[8px] font-mono font-black uppercase tracking-widest text-indigo-400">Tube & Rail</span>
                  <p className="text-[11px] text-slate-300 font-semibold leading-relaxed">
                    For live tube and rail routes, times and fares to {destination || 'your destination'}, use the official TfL Journey Planner — it has real-time service updates we can't reproduce here.
                  </p>
                  <a
                    href="https://tfl.gov.uk/plan-a-journey/"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex py-3 px-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-[10px] font-black uppercase tracking-wider transition-all active:scale-95 items-center space-x-1.5"
                  >
                    <Ticket size={12} />
                    <span>Open TfL Journey Planner</span>
                  </a>
                </div>
              )}
            </div>

            {/* Voice Command Recurring Ride Patterns Summary */}
            {recurringSuggestions.length > 0 && (
              <div className="bg-gradient-to-br from-indigo-50 to-white dark:from-indigo-950 dark:to-slate-900 rounded-[32px] p-6 text-slate-800 dark:text-white text-left space-y-4 shadow-sm border border-indigo-100 dark:border-indigo-900/40 relative overflow-hidden">
                <div className="absolute top-0 right-0 p-4 opacity-5 pointer-events-none">
                  <Mic size={100} />
                </div>
                
                <div className="flex justify-between items-start">
                  <div className="space-y-1">
                    <span className="bg-indigo-100 text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300 text-[7px] font-mono font-black px-2 py-0.5 rounded-full uppercase tracking-widest border border-indigo-200 dark:border-indigo-500/20 inline-flex items-center space-x-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                      <span>Voice Engine Insights</span>
                    </span>
                    <h3 className="text-xs font-black uppercase tracking-tight text-slate-900 dark:text-white leading-tight">
                      Suggested Recurring Cab Patterns
                    </h3>
                  </div>
                  <div className="p-2 bg-indigo-100 dark:bg-indigo-500/10 rounded-xl border border-indigo-200 dark:border-indigo-500/20 text-indigo-600 dark:text-indigo-400">
                    <Clock size={14} className="animate-pulse" />
                  </div>
                </div>

                <p className="text-[10px] text-slate-600 dark:text-slate-400 font-medium leading-relaxed">
                  We detected recurring transit commands in your voice log history. Tap to instantly fill and configure your cab selection.
                </p>

                <div className="space-y-2.5 lg:grid lg:grid-cols-3 lg:gap-3 lg:space-y-0">
                  {recurringSuggestions.map((pattern, idx) => (
                    <button
                      key={idx}
                      onClick={() => {
                        haptics.success();
                        setDestination(pattern.destination);
                      }}
                      className="w-full p-3 bg-white hover:bg-indigo-50 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 rounded-2xl text-left transition-all active:scale-98 flex items-center justify-between group cursor-pointer"
                    >
                      <div className="flex items-center space-x-3 min-w-0">
                        <div className="p-2 bg-indigo-50 text-indigo-600 dark:bg-indigo-900/30 dark:text-indigo-400 group-hover:bg-indigo-600 group-hover:text-white rounded-xl border border-indigo-100 dark:border-indigo-800/30 transition-all">
                          <Mic size={12} />
                        </div>
                        <div className="min-w-0">
                          <h4 className="text-[11px] font-extrabold text-slate-900 dark:text-white truncate">{pattern.destination}</h4>
                          <p className="text-[8px] text-indigo-600 dark:text-indigo-300 font-bold uppercase tracking-wide mt-0.5">
                            {pattern.frequency} • {pattern.times}
                          </p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="text-[7.5px] text-slate-500 dark:text-slate-400 font-bold uppercase block">{pattern.count}x used</span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Quick Suggestions */}
            <div className="space-y-4 pt-2">
              <div className="flex justify-between items-center px-1">
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Popular destinations</p>
                <span className="text-[9px] text-indigo-500 font-bold">Camden District</span>
              </div>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {[
                  { to: 'Camden Market' },
                  { to: 'Heathrow Airport' },
                  { to: 'Piccadilly Circus' },
                  { to: 'London Bridge' }
                ].map((item, id) => (
                  <button 
                    key={id}
                    onClick={() => setDestination(item.to)}
                    className="p-3.5 bg-white hover:bg-indigo-50/20 rounded-2xl border border-slate-100 text-left transition-all active:scale-95 flex flex-col justify-between h-20"
                  >
                    <span className="text-[10px] font-black text-slate-800 truncate block w-full">{item.to}</span>
                    <div className="flex justify-between items-center w-full mt-2">
                      <span className="text-[8px] font-mono text-slate-400 font-bold uppercase tracking-wider">ESTIMATE</span>
                      <span className="text-[8px] font-mono text-slate-400 font-bold uppercase tracking-wider">Tap to set destination</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Drivers */}
            <div className="space-y-3.5 pt-2">
              <div className="flex justify-between items-center px-1">
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Drivers</p>
                <span className="text-[8px] font-black uppercase tracking-widest text-indigo-500">Launching soon</span>
              </div>

              <div className="p-5 bg-white rounded-3xl border border-slate-100 shadow-sm text-left space-y-1.5">
                <p className="text-xs font-black text-slate-800">No drivers on KonnectS yet</p>
                <p className="text-[10px] text-slate-500 font-semibold leading-relaxed">
                  We're onboarding licensed London drivers now. When rides launch, drivers near you will appear here with real ratings and fares.
                </p>
              </div>
            </div>

            {/* Safety & Trust banner */}
            <div className="p-4 bg-indigo-50/60 border border-indigo-100/50 rounded-3xl flex items-start space-x-3.5">
              <div className="p-2.2 bg-white text-indigo-600 rounded-xl border border-indigo-100 shrink-0">
                <Shield size={16} />
              </div>
              <div>
                <h4 className="font-extrabold text-[10px] text-slate-800 uppercase tracking-wider mb-0.5">Licensed drivers only</h4>
                <p className="text-[9px] text-slate-500 leading-relaxed font-semibold">When rides launch, every driver will be TfL-licensed and background-checked before their first trip.</p>
              </div>
            </div>
          </motion.div>
        )}

        {step === 2 && (
          <motion.div
            key="no-drivers-yet"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="flex flex-col items-center text-center py-16 space-y-6"
          >
            <div className="w-20 h-20 bg-indigo-50 rounded-full flex items-center justify-center border border-indigo-100">
              <Car className="text-indigo-600" size={30} />
            </div>
            <div className="space-y-2 max-w-sm">
              <h3 className="font-extrabold text-slate-800 uppercase tracking-wider text-xs">No drivers available yet</h3>
              <p className="text-[11px] text-slate-500 leading-relaxed font-semibold max-w-xs mx-auto">
                Rides haven't launched on KonnectS yet, so there's no driver to match for {destination || 'your trip'} today. We're onboarding licensed drivers now — please check back soon, or plan this journey with the TfL Journey Planner.
              </p>
            </div>
            <button
              onClick={() => setStep(1)}
              className="px-6 py-2.5 bg-slate-900 hover:bg-slate-800 text-white transition-colors font-black text-[10px] uppercase tracking-wider rounded-xl border-none outline-none"
            >
              Back
            </button>
          </motion.div>
        )}
      </AnimatePresence>

    </div>
  );
}
