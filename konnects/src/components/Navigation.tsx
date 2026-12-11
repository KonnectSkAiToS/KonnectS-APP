/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Home, ShoppingBag, Briefcase, Car, User, ShieldAlert, Cloud, Film } from 'lucide-react';
import { motion } from 'framer-motion';
import { useLanguage } from '../contexts/LanguageContext';
import { useState, useEffect, useRef, Fragment } from 'react';
import { haptics } from '../utils/haptics';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../lib/firebase';
import { collection, addDoc, serverTimestamp } from 'firebase/firestore';

type Tab = 'home' | 'showcase' | 'marketplace' | 'services' | 'rides' | 'profile' | 'workspace';

interface NavigationProps {
  activeTab: Tab;
  setActiveTab: (tab: Tab) => void;
}

export function Navigation({ activeTab, setActiveTab }: NavigationProps) {
  const { t } = useLanguage();
  const { profile, requireAccount } = useAuth();
  const [syncStatus, setSyncStatus] = useState<'on' | 'syncing' | 'offline'>('on');
  
  // Real-time Cloud Sync & SOS long press states
  const [hybridSyncActive, setHybridSyncActive] = useState(false);
  const [isPressingSOS, setIsPressingSOS] = useState(false);
  const [sosTriggered, setSosTriggered] = useState(false);
  const sosTimerRef = useRef<any>(null);

  useEffect(() => {
    const handleOnline = () => {
      setSyncStatus('syncing');
      setTimeout(() => setSyncStatus('on'), 2500);
    };
    const handleOffline = () => {
      setSyncStatus('offline');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    
    if (!navigator.onLine) {
      Promise.resolve().then(() => {
        setSyncStatus('offline');
      });
    }

    const handleCustomSync = () => {
      setSyncStatus('syncing');
      setTimeout(() => setSyncStatus('on'), 2200);
    };
    window.addEventListener('sw_sync_started', handleCustomSync);

    // Turn green when hybrid sync starts
    const handleHybridSync = () => {
      setHybridSyncActive(true);
      setTimeout(() => setHybridSyncActive(false), 3500);
    };
    window.addEventListener('supabase-sync-updated', handleHybridSync);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('sw_sync_started', handleCustomSync);
      window.removeEventListener('supabase-sync-updated', handleHybridSync);
    };
  }, []);

  const startSosTimer = (e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault();
    haptics.heavy();
    setIsPressingSOS(true);
    sosTimerRef.current = setTimeout(async () => {
      haptics.heavy();
      setSosTriggered(true);
      setIsPressingSOS(false);
      
      const sendWithCoords = (lat: number | null, lng: number | null) => sendSosToFirestore(lat, lng);
      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (pos) => sendWithCoords(pos.coords.latitude, pos.coords.longitude),
          () => sendWithCoords(null, null)
        );
      } else {
        sendWithCoords(null, null);
      }
    }, 1200); // 1.2 seconds long-press
  };

  const cancelSosTimer = () => {
    setIsPressingSOS(false);
    if (sosTimerRef.current) clearTimeout(sosTimerRef.current);
  };

  const sendSosToFirestore = async (lat: number | null, lng: number | null) => {
    if (!requireAccount()) return;
    try {
      await addDoc(collection(db, 'sos_alerts'), {
        userId: profile?.uid || 'anonymous',
        userName: profile?.username || 'Guest Resident',
        contactName: localStorage.getItem('konnects_sos_name') || '',
        contactPhone: localStorage.getItem('konnects_sos_phone') || '',
        status: 'active',
        coords: lat !== null && lng !== null ? { lat, lng } : null,
        address: lat !== null && lng !== null
          ? `GPS Location (${lat.toFixed(4)}, ${lng.toFixed(4)})`
          : 'Location unavailable (device did not share GPS)',
        triggeredAt: serverTimestamp()
      });
      alert('SOS alert recorded in KonnectS. No call or text is sent automatically — call your emergency contact or 999 now if you need help.');
    } catch(err) {
      console.warn('SOS alert write failed:', err);
      setSosTriggered(false);
      alert('We could not record your SOS alert. If you are in danger, call 999 now.');
    }
  };

  const tabs: { id: Tab; icon: any; label: string }[] = [
    { id: 'home', icon: profile?.isWorkerMode ? Briefcase : Home, label: profile?.isWorkerMode ? 'Worker Pro' : t('nav.home') },
    { id: 'showcase', icon: Film, label: 'Showcase' },
    { id: 'marketplace', icon: ShoppingBag, label: t('nav.marketplace') },
    { id: 'services', icon: Briefcase, label: t('nav.services') },
    { id: 'rides', icon: Car, label: t('nav.rides') },
    { id: 'profile', icon: User, label: t('nav.profile') },
  ];

  const sosButton = (
    <button
      onMouseDown={startSosTimer}
      onMouseUp={cancelSosTimer}
      onMouseLeave={cancelSosTimer}
      onTouchStart={startSosTimer}
      onTouchEnd={cancelSosTimer}
      className={`h-9 px-3 rounded-full flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider shadow-lg transition-all border outline-none cursor-pointer ${
        isPressingSOS 
          ? 'bg-rose-600 border-rose-700 text-white animate-pulse scale-95 ring-4 ring-rose-400/30' 
          : sosTriggered 
          ? 'bg-rose-700 border-rose-800 text-white' 
          : 'bg-white/95 dark:bg-slate-900/95 backdrop-blur-md text-rose-600 dark:text-rose-400 border-rose-200 dark:border-rose-900/60 hover:bg-rose-50 dark:hover:bg-rose-950/40'
      }`}
      title="Long-press for 1.2s to record an SOS alert with your location"
    >
      <ShieldAlert size={14} className={isPressingSOS ? 'animate-spin text-white' : 'text-rose-500'} />
      <span>{isPressingSOS ? 'Holding...' : sosTriggered ? 'SOS Active' : 'SOS'}</span>
      {isPressingSOS && (
        <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
      )}
    </button>
  );

  return (
    <>
      {/* Floating Emergency SOS Long-Press Safety Control (Positioned cleanly above right-side floating controls) */}
      <div className="fixed bottom-[220px] right-6 z-40 select-none lg:hidden">
        {sosButton}
      </div>

      {/* Laptop footer navigation (lg and up): nav + logo in the footer bar */}
      <nav className="fixed bottom-4 inset-x-0 z-40 hidden lg:flex justify-center select-none pointer-events-none">
        <div className="pointer-events-auto flex h-16 items-center gap-1 rounded-full border border-slate-200/80 dark:border-slate-800/80 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl px-3 shadow-2xl shadow-slate-900/10">
          {tabs.map((tab, idx) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <Fragment key={tab.id}>
              {idx === 3 && (
                <button
                  key="footer-logo"
                  onClick={() => { haptics.light(); setActiveTab('home'); }}
                  className="relative flex shrink-0 flex-col items-center justify-center mx-1 cursor-pointer outline-none"
                  aria-label="KonnectS home"
                >
                  <span className="-mt-9 flex h-14 w-14 items-center justify-center rounded-full bg-[#fdf9f6] shadow-lg shadow-indigo-500/25 ring-4 ring-white dark:ring-slate-900 overflow-hidden">
                    <img src="/assets/logo-emblem-v5.png" alt="" aria-hidden="true" className="h-full w-full object-contain" />
                  </span>
                  <span className="text-[11px] font-black tracking-tight text-slate-600 dark:text-slate-300 -mt-0.5">KonnectS</span>
                </button>
              )}
              <button
                key={tab.id}
                onClick={() => { haptics.light(); setActiveTab(tab.id); }}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex items-center gap-2 rounded-full px-3.5 py-2 text-sm font-bold transition-colors cursor-pointer outline-none ${
                  isActive
                    ? 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-300'
                    : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                }`}
              >
                <Icon size={18} strokeWidth={isActive ? 2.5 : 2} />
                <span>{tab.label}</span>
                {tab.id === 'showcase' && (
                  <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-indigo-500 animate-pulse" />
                )}
              </button>
              </Fragment>
            );
          })}
          <div className="shrink-0 ml-1">{sosButton}</div>
        </div>
      </nav>

      {/* Mobile/tablet top header (below lg): logo + SOS on every page */}
      <header className="fixed top-0 inset-x-0 z-40 lg:hidden bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border-b border-slate-200/80 dark:border-slate-800/80 select-none">
        <div className="flex h-14 items-center justify-between px-4">
          <button
            onClick={() => { haptics.light(); setActiveTab('home'); }}
            className="flex items-center gap-2 cursor-pointer outline-none"
            aria-label="KonnectS home"
          >
            <span className="text-base font-black tracking-tight text-slate-900 dark:text-white">KonnectS</span>
          </button>
          <div className="shrink-0">{sosButton}</div>
        </div>
      </header>

      {/* Mobile/tablet bottom navigation (below lg) */}
      <nav className="fixed bottom-0 left-0 right-0 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border-t border-slate-200/80 dark:border-slate-800/80 pb-safe z-40 select-none shadow-lg lg:hidden">
        <div className="max-w-md md:max-w-2xl mx-auto flex items-center justify-around h-16 md:h-[72px] px-1">
          {tabs.map((tab, idx) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <Fragment key={tab.id}>
              {idx === 3 && (
                <button
                  key="footer-logo"
                  onClick={() => { haptics.light(); setActiveTab('home'); }}
                  className="relative flex-1 flex flex-col items-center justify-center h-full cursor-pointer outline-none"
                  aria-label="KonnectS home"
                >
                  <span className="-mt-7 flex h-12 w-12 items-center justify-center rounded-full bg-[#fdf9f6] shadow-lg shadow-indigo-500/25 ring-4 ring-white dark:ring-slate-900 overflow-hidden">
                    <img src="/assets/logo-emblem-v5.png" alt="" aria-hidden="true" className="h-full w-full object-contain" />
                  </span>
                  <span className="text-[10.5px] md:text-[11px] font-black tracking-tight text-slate-600 dark:text-slate-300 mt-0.5">KonnectS</span>
                </button>
              )}
              <button
                key={tab.id}
                onClick={() => {
                  haptics.light();
                  setActiveTab(tab.id);
                }}
                className={`relative flex-1 flex flex-col items-center justify-center h-full min-h-[48px] py-1 transition-colors cursor-pointer outline-none ${
                  isActive ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-300'
                }`}
                id={`nav-btn-${tab.id}`}
              >
                <div className="relative flex items-center justify-center">
                  <motion.div 
                    animate={isActive ? { scale: 1.15, y: -2 } : { scale: 1, y: 0 }}
                    transition={{ type: 'spring', stiffness: 450, damping: 25 }}
                    className="p-1"
                  >
                    <Icon size={20} strokeWidth={isActive ? 2.5 : 2} />
                  </motion.div>
                  {tab.id === 'showcase' && (
                    <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-indigo-500 animate-pulse" />
                  )}
                </div>

                <span className={`text-[9.5px] md:text-[11px] font-bold tracking-tight transition-all ${
                  isActive ? 'font-black text-indigo-600 dark:text-indigo-400' : 'text-slate-400 dark:text-slate-500'
                }`}>
                  {tab.label}
                </span>

                {isActive && (
                  <motion.div
                    layoutId="active-nav-indicator"
                    className="absolute bottom-1 w-1 h-1 rounded-full bg-indigo-600 dark:bg-indigo-400 shadow-sm shadow-indigo-500/50"
                  />
                )}
              </button>
              </Fragment>
            );
          })}
        </div>
      </nav>
    </>
  );
}
