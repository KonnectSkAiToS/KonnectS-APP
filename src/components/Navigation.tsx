/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Home, Store, Wrench, CarFront, UserRound, CircleAlert, Cloud, ChevronDown, Film, Briefcase } from 'lucide-react';
import { motion } from 'framer-motion';
import { useLanguage } from '../contexts/LanguageContext';
import type { Language } from '../contexts/LanguageContext';
import { useState, useEffect, useRef } from 'react';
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
  const { language, setLanguage } = useLanguage();
  const [syncStatus, setSyncStatus] = useState<'on' | 'syncing' | 'offline'>('on');
  const [hybridSyncActive, setHybridSyncActive] = useState(false);
  const [isPressingSOS, setIsPressingSOS] = useState(false);
  const [sosTriggered, setSosTriggered] = useState(false);
  const sosTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const handleOnline = () => {
      setSyncStatus('syncing');
      setTimeout(() => setSyncStatus('on'), 2500);
    };
    const handleOffline = () => setSyncStatus('offline');
    const handleCustomSync = () => {
      setSyncStatus('syncing');
      setTimeout(() => setSyncStatus('on'), 2200);
    };
    const handleHybridSync = () => {
      setHybridSyncActive(true);
      setTimeout(() => setHybridSyncActive(false), 3500);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('sw_sync_started', handleCustomSync);
    window.addEventListener('supabase-sync-updated', handleHybridSync);
    if (!navigator.onLine) {
      Promise.resolve().then(() => setSyncStatus('offline'));
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('sw_sync_started', handleCustomSync);
      window.removeEventListener('supabase-sync-updated', handleHybridSync);
      if (sosTimerRef.current) clearTimeout(sosTimerRef.current);
    };
  }, []);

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
    } catch (error) {
      console.warn('SOS alert write failed:', error);
      setSosTriggered(false);
      alert('We could not record your SOS alert. If you are in danger, call 999 now.');
    }
  };

  const startSosTimer = (event: React.MouseEvent | React.TouchEvent) => {
    event.preventDefault();
    haptics.heavy();
    setIsPressingSOS(true);
    sosTimerRef.current = setTimeout(() => {
      haptics.heavy();
      setSosTriggered(true);
      setIsPressingSOS(false);

      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (position) => void sendSosToFirestore(position.coords.latitude, position.coords.longitude),
          () => void sendSosToFirestore(null, null)
        );
      } else {
        void sendSosToFirestore(null, null);
      }
    }, 1200);
  };

  const cancelSosTimer = () => {
    setIsPressingSOS(false);
    if (sosTimerRef.current) clearTimeout(sosTimerRef.current);
  };

  const tabs: { id: Tab; icon: typeof Home; label: string }[] = [
    {
      id: 'home',
      icon: profile?.isWorkerMode ? Briefcase : Home,
      label: profile?.isWorkerMode ? 'Worker Pro' : t('nav.home'),
    },
    { id: 'showcase', icon: Film, label: 'Showcase' },
    { id: 'marketplace', icon: Store, label: t('nav.marketplace') },
    { id: 'services', icon: Wrench, label: t('nav.services') },
    { id: 'rides', icon: CarFront, label: t('nav.rides') },
    { id: 'profile', icon: UserRound, label: t('nav.profile') },
  ];

  const languageOptions: { value: Language; label: string }[] = [
    { value: 'en', label: 'English' },
    { value: 'bn', label: 'বাংলা' },
    { value: 'pl', label: 'Polski' },
    { value: 'tr', label: 'Türkçe' },
    { value: 'so', label: 'Soomaali' },
    { value: 'cy', label: 'Cymraeg' },
    { value: 'gd', label: 'Gàidhlig' },
  ];

  const renderSyncIndicator = () => (
    <motion.div
      animate={syncStatus === 'syncing' ? {
        scale: [1, 1.04, 1],
        boxShadow: ['0 1px 3px rgba(99,102,241,0.2)', '0 2px 8px rgba(99,102,241,0.4)', '0 1px 3px rgba(99,102,241,0.2)'],
      } : { scale: 1 }}
      transition={syncStatus === 'syncing' ? { duration: 2, repeat: Infinity, ease: 'easeInOut' } : undefined}
      className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold ${
        syncStatus === 'on'
          ? 'border-emerald-100 bg-emerald-50 text-emerald-700 dark:border-emerald-950/40 dark:bg-emerald-950/30 dark:text-emerald-400'
          : syncStatus === 'syncing'
            ? 'border-indigo-100 bg-indigo-50 text-indigo-700 dark:border-indigo-950/40 dark:bg-indigo-950/30 dark:text-indigo-400'
            : 'border-amber-100 bg-amber-50 text-amber-700 dark:border-amber-950/40 dark:bg-amber-950/30 dark:text-amber-400'
      }`}
    >
      <span className={`h-2 w-2 rounded-full ${
        syncStatus === 'on' ? 'bg-emerald-500' : syncStatus === 'syncing' ? 'bg-indigo-500' : 'bg-amber-500'
      }`} />
      {syncStatus === 'on' ? 'Up to date' : syncStatus === 'syncing' ? 'Syncing' : 'Offline'}
    </motion.div>
  );

  const renderSosButton = (className = '') => (
    <button
      type="button"
      onMouseDown={startSosTimer}
      onMouseUp={cancelSosTimer}
      onMouseLeave={cancelSosTimer}
      onTouchStart={startSosTimer}
      onTouchEnd={cancelSosTimer}
      aria-label={isPressingSOS ? 'Keep holding to send emergency alert' : 'Press and hold to send an emergency alert'}
      className={`flex items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-bold transition-all ${
        isPressingSOS
          ? 'scale-95 animate-pulse border-red-700 bg-red-600 text-white ring-2 ring-red-400'
          : sosTriggered
            ? 'border-red-800 bg-red-700 text-white'
            : 'border-red-200 bg-red-50 text-red-700 hover:bg-red-500 hover:text-white dark:border-red-900 dark:bg-red-950/40 dark:text-red-400'
      } ${className}`}
      title="Press and hold to trigger emergency SOS"
    >
      <CircleAlert size={14} className={isPressingSOS ? 'animate-spin' : ''} />
      <span>{isPressingSOS ? 'Hold...' : sosTriggered ? 'SOS Active' : 'SOS'}</span>
    </button>
  );

  const renderTabs = (variant: 'desktop' | 'mobile') => tabs.flatMap((tab, idx) => {
    const logoButton = idx === 3 ? (
      <button
        key="footer-logo"
        type="button"
        onClick={() => { haptics.light(); setActiveTab('home'); }}
        aria-label="KonnectS home"
        className={variant === 'mobile'
          ? "relative flex flex-1 flex-col items-center justify-center min-h-[44px] min-w-[44px] touch-manipulation bg-transparent border-0 cursor-pointer"
          : "flex shrink-0 items-center gap-2 mx-1 bg-transparent border-0 cursor-pointer"}
      >
        <span className={variant === 'mobile'
          ? "-mt-8 flex h-12 w-12 items-center justify-center rounded-full bg-[#fdf9f6] shadow-lg shadow-indigo-500/25 ring-4 ring-white dark:ring-surface overflow-hidden"
          : "flex h-10 w-10 items-center justify-center rounded-full bg-[#fdf9f6] shadow-md shadow-indigo-500/25 ring-2 ring-indigo-100 overflow-hidden"}>
          <img src="/assets/logo-emblem-v5.png" alt="KonnectS" className="h-full w-full object-contain" />
        </span>
        <span className={variant === 'mobile'
          ? "text-[9.5px] font-black tracking-tight text-slate-500 dark:text-muted mt-0.5"
          : "text-base font-black tracking-tight text-slate-900 dark:text-foreground"}>KonnectS</span>
      </button>
    ) : null;
    const Icon = tab.icon;
    const isActive = activeTab === tab.id;
    const isDesktop = variant === 'desktop';

    const tabButton = (
      <button
        key={tab.id}
        type="button"
        onClick={() => {
          haptics.light();
          setActiveTab(tab.id);
        }}
        aria-current={isActive ? 'page' : undefined}
        className={isDesktop
          ? `relative flex h-11 items-center gap-2 rounded-xl px-3 text-sm font-semibold transition-colors ${
            isActive ? 'bg-white text-indigo-600 shadow-sm dark:bg-slate-800 dark:text-indigo-300' : 'whitespace-nowrap text-muted hover:bg-white/70 hover:text-slate-700 dark:hover:bg-slate-800/70 dark:hover:text-foreground'
          }`
          : `relative flex h-full flex-1 flex-col items-center justify-center gap-1 text-[10px] md:text-[11px] font-semibold transition-colors ${
            isActive ? 'text-brand' : 'text-slate-400'
          } min-h-[44px] min-w-[44px] touch-manipulation`}
        id={`nav-${variant}-btn-${tab.id}`}
      >
        <Icon size={isDesktop ? 18 : 21} strokeWidth={isActive ? 2.5 : 2} />
        <span className={isDesktop ? '' : 'max-w-full truncate'}>{tab.label}</span>
        {isActive && !isDesktop && (
          <motion.span
            layoutId={`active-nav-indicator-${variant}`}
            className="absolute bottom-1 h-1 w-1 rounded-full bg-brand"
          />
        )}
      </button>
    );
    return logoButton ? [logoButton, tabButton] : [tabButton];
  });

  return (
    <>
      {/* Mobile/tablet top header (below lg): logo + SOS on every page */}
      <header className="sticky top-0 z-40 lg:hidden border-b border-emerald-100 bg-white/95 shadow-sm backdrop-blur-xl dark:border-border-subtle dark:bg-surface/95 select-none">
        <div className="flex h-14 items-center justify-between px-4">
          <button
            type="button"
            onClick={() => setActiveTab('home')}
            aria-label="KonnectS home"
            className="flex items-center gap-2 border-0 bg-transparent p-0 text-left cursor-pointer"
          >
            <span className="text-base font-black tracking-tight text-slate-900 dark:text-foreground">KonnectS</span>
          </button>
          <div className="shrink-0">{renderSosButton('!px-3 !py-2')}</div>
        </div>
      </header>

      <nav aria-label="Main navigation" className="sticky top-0 z-40 hidden border-b border-emerald-100 bg-white/95 shadow-sm backdrop-blur-xl dark:border-border-subtle dark:bg-surface/95 lg:block">
        <div className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-indigo-600 via-violet-500 to-indigo-300" />
        <div className="mx-auto flex h-[72px] max-w-7xl items-center gap-5 px-6">
          <button
            type="button"
            onClick={() => setActiveTab('home')}
            aria-label="KonnectS home"
            className="flex shrink-0 items-center gap-3 border-0 bg-transparent p-0 text-left"
          >
            <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-foreground">KonnectS</span>
            <span className="hidden rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 xl:inline-flex dark:border-indigo-900 dark:bg-indigo-950/40 dark:text-indigo-300">UrbanNet</span>
          </button>
          <div className="flex flex-1 items-center justify-center gap-0.5 rounded-2xl border border-slate-200 bg-slate-100/80 p-1.5 shadow-inner dark:border-border-subtle dark:bg-surface-muted">
            {renderTabs('desktop')}
          </div>
          <div className="flex shrink-0 items-center gap-2.5">
            <div className={`hidden items-center gap-2 rounded-full border px-3 py-2 text-xs font-semibold xl:flex ${
              syncStatus === 'offline'
                ? 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300'
                : 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300'
            }`}>
              <span className={`h-2 w-2 rounded-full ${syncStatus === 'offline' ? 'bg-amber-500' : 'bg-emerald-500'}`} />
              <span>{syncStatus === 'offline' ? 'Mesh Cloud Offline' : hybridSyncActive ? 'Mesh Cloud Synced' : 'Mesh Cloud Ready'}</span>
            </div>
            {renderSosButton('!px-3 !py-2')}
            <label className="relative hidden h-10 items-center gap-1.5 rounded-full border border-slate-200 bg-slate-100 px-2.5 text-xs font-semibold text-slate-600 xl:flex dark:border-border-subtle dark:bg-surface-muted dark:text-muted">
              <span aria-hidden="true">{language === 'en' ? '🇬🇧' : language === 'bn' ? '🇧🇩' : '🌐'}</span>
              <span className="uppercase">{language}</span>
              <ChevronDown size={12} />
              <select
                aria-label="Select language"
                value={language}
                onChange={(event) => {
                  const selectedLanguage = languageOptions.find((option) => option.value === event.currentTarget.value);
                  if (selectedLanguage) void setLanguage(selectedLanguage.value);
                }}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              >
                {languageOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
            <span
              title={profile?.username || 'Guest'}
              className="hidden max-w-32 truncate rounded-full bg-slate-900 px-3 py-2 text-[11px] font-bold uppercase text-white xl:inline-flex"
            >
              {profile?.username || 'Guest'}
            </span>
          </div>
        </div>
      </nav>

      {/* Floating Emergency SOS Long-Press Safety Control (Positioned cleanly above right-side floating controls) */}
      <div className="fixed bottom-[220px] right-6 z-40 select-none lg:hidden">
        {renderSosButton('!px-3 !py-2 shadow-lg')}
      </div>

      <nav role="navigation" aria-label="Main navigation" className="fixed inset-x-0 bottom-0 z-40 border-t border-border-subtle bg-surface/95 pb-safe backdrop-blur-xl lg:hidden">
        <div className="relative mx-auto flex h-[4.5rem] md:h-20 max-w-xl md:max-w-2xl items-center px-2">
          <div className="absolute -top-3.5 right-3">
            {renderSyncIndicator()}
          </div>
          <div className="absolute -top-7 left-3 flex items-center gap-1.5 text-2xs font-medium text-subtle">
            <Cloud size={13} className={hybridSyncActive ? 'animate-bounce text-emerald-500' : ''} />
            {hybridSyncActive ? 'Cloud synced' : 'Cloud ready'}
          </div>
          <div className="flex h-full w-full items-center justify-around">
            {renderTabs('mobile')}
          </div>
        </div>
      </nav>
    </>
  );
}
