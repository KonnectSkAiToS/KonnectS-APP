/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Home, ShoppingBag, Briefcase, Car, User, Wrench, ShieldAlert, Images, Bell, ArrowLeftRight, ToggleLeft, ToggleRight } from 'lucide-react';
import { motion } from 'framer-motion';
import { useLanguage } from '../contexts/LanguageContext';
import { useState, useEffect, useRef } from 'react';
import { haptics } from '../utils/haptics';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../lib/firebase';
import { collection, addDoc, serverTimestamp } from 'firebase/firestore';
import { GlobalSearch } from './GlobalSearch';
import { NotificationsDrawer } from './NotificationsDrawer';
import { useNotifications } from '../hooks/useNotifications';
import { UserAvatar } from './UserAvatar';

type Tab = 'home' | 'showcase' | 'marketplace' | 'services' | 'rides' | 'profile' | 'workspace';

interface NavigationProps {
  activeTab: Tab;
  setActiveTab: (tab: Tab) => void;
}

export function Navigation({ activeTab, setActiveTab }: NavigationProps) {
  const { t } = useLanguage();
  const { profile, requireAccount, isGuest, openAuth, toggleWorkerMode } = useAuth();
  const { unreadCount } = useNotifications();
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [switchingMode, setSwitchingMode] = useState(false);
  const isWorkerMode = !!profile?.isWorkerMode;

  // Same handler the old account menu and the Profile page use (AuthContext.toggleWorkerMode).
  const switchMode = async () => {
    if (switchingMode) return;
    haptics.light();
    setSwitchingMode(true);
    try {
      await toggleWorkerMode();
    } catch (error) {
      console.warn('Worker mode toggle error:', error);
    } finally {
      setSwitchingMode(false);
    }
  };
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
    { id: 'showcase', icon: Images, label: 'Showcase' },
    { id: 'marketplace', icon: ShoppingBag, label: t('nav.marketplace') },
    // Wrench, not Briefcase: the phone nav is icon-only and Worker Pro already uses Briefcase.
    { id: 'services', icon: Wrench, label: t('nav.services') },
    { id: 'rides', icon: Car, label: t('nav.rides') },
    { id: 'profile', icon: User, label: t('nav.profile') },
  ];

  // Signed-in users see their own small avatar in the Profile tab.
  const renderTabIcon = (tab: { id: Tab; icon: any }, size: number, isActive: boolean) => {
    if (tab.id === 'profile' && !isGuest && profile) {
      return (
        <UserAvatar
          avatarUrl={profile.avatarUrl || profile.photoURL}
          firstName={profile.firstName}
          lastName={profile.lastName}
          fullName={profile.fullName}
          username={profile.username}
          className={`${size >= 24 ? 'h-[26px] w-[26px]' : size >= 20 ? 'h-[22px] w-[22px]' : 'h-5 w-5'} rounded-full ${isActive ? 'ring-2 ring-indigo-600 dark:ring-indigo-400' : ''}`}
          badgeClassName="text-[8px] font-bold leading-none"
        />
      );
    }
    const Icon = tab.icon;
    return <Icon size={size} strokeWidth={isActive ? 2.5 : 2} />;
  };

  const sosButton = (
    <button
      onMouseDown={startSosTimer}
      onMouseUp={cancelSosTimer}
      onMouseLeave={cancelSosTimer}
      onTouchStart={startSosTimer}
      onTouchEnd={cancelSosTimer}
      className={`h-10 px-3 rounded-full flex items-center gap-1.5 text-sm font-semibold transition-all border outline-none cursor-pointer ${
        isPressingSOS 
          ? 'bg-rose-600 border-rose-700 text-white animate-pulse scale-95 ring-4 ring-rose-400/30' 
          : sosTriggered 
          ? 'bg-rose-700 border-rose-800 text-white' 
          : 'bg-white text-rose-600 border-rose-200 hover:bg-rose-50'
      }`}
      title="Long-press for 1.2s to record an SOS alert with your location"
    >
      <ShieldAlert size={14} className={isPressingSOS ? 'animate-spin text-white' : 'text-rose-500'} />
      <span className={isPressingSOS || sosTriggered ? '' : 'hidden sm:inline'}>{isPressingSOS ? 'Holding...' : sosTriggered ? 'SOS active' : 'SOS'}</span>
      {isPressingSOS && (
        <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
      )}
    </button>
  );

  return (
    <>
      {/* One top bar on every screen: brand, search + filters, notifications, SOS, account */}
      <header className="fixed top-0 inset-x-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border-b border-slate-200/80 dark:border-slate-800/80 shadow-sm select-none">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 sm:gap-4 px-3 sm:px-6">
          <button
            onClick={() => { haptics.light(); setActiveTab('home'); }}
            className="flex shrink-0 items-center gap-2.5 border-0 bg-transparent p-0 text-left cursor-pointer outline-none"
            aria-label="KonnectS home"
          >
            {/* Whole logo, tagline included: object-contain so nothing is cropped */}
            <img
              src="/assets/logo-full-192.png"
              alt=""
              aria-hidden="true"
              width={48}
              height={48}
              className="h-11 w-11 shrink-0 rounded-xl bg-[#fdf9f6] object-contain"
            />
            <span className="hidden md:inline text-lg font-semibold tracking-tight text-slate-900 dark:text-white">KonnectS</span>
          </button>

          <div className="flex-1 min-w-0 mx-auto max-w-2xl">
            <GlobalSearch />
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => { haptics.light(); setNotificationsOpen(true); }}
              aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
              className="relative flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer transition-colors"
            >
              <Bell size={18} />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1 text-xs font-semibold leading-none text-white border-2 border-white">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>

            {!isGuest && sosButton}

            {isGuest ? (
              <button
                type="button"
                onClick={() => { haptics.light(); openAuth('login'); }}
                className="cursor-pointer rounded-full border-none bg-brand px-4 h-10 text-sm font-semibold text-white shadow-sm transition-all active:scale-95"
              >
                Sign in
              </button>
            ) : (
              <button
                type="button"
                onClick={switchMode}
                disabled={switchingMode}
                aria-label={isWorkerMode ? 'Worker mode on. Switch to User mode' : 'User mode on. Switch to Worker mode'}
                title={isWorkerMode ? 'Switch to User mode' : 'Switch to Worker mode'}
                className={`flex h-10 shrink-0 items-center gap-1 sm:gap-1.5 rounded-full border px-2.5 sm:px-3 text-xs font-semibold transition-all active:scale-95 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-70 ${
                  isWorkerMode
                    ? 'border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-700 dark:border-indigo-400 dark:bg-indigo-500 dark:hover:bg-indigo-400'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                {/* Phones: a toggle-switch symbol. sm and up: person / briefcase icon. */}
                {isWorkerMode ? (
                  <ToggleRight size={18} aria-hidden="true" className="sm:hidden" />
                ) : (
                  <ToggleLeft size={18} aria-hidden="true" className="sm:hidden" />
                )}
                {isWorkerMode ? (
                  <Briefcase size={15} aria-hidden="true" className="hidden sm:block" />
                ) : (
                  <User size={15} aria-hidden="true" className="hidden sm:block" />
                )}
                {/* The button's aria-label names the mode; the word is dropped under 360px to keep search usable. */}
                <span className="max-[359px]:hidden">{isWorkerMode ? 'Worker' : 'User'}</span>
                <ArrowLeftRight
                  size={13}
                  aria-hidden="true"
                  className={`hidden sm:block ${switchingMode ? 'animate-spin' : ''} ${isWorkerMode ? 'text-indigo-100' : 'text-slate-400'}`}
                />
              </button>
            )}
          </div>
        </div>
      </header>

      <NotificationsDrawer open={notificationsOpen} onClose={() => setNotificationsOpen(false)} />

      {/* Laptop footer navigation (lg and up): the six tabs */}
      <nav aria-label="Main navigation" className="fixed bottom-4 inset-x-0 z-40 hidden lg:flex justify-center select-none pointer-events-none">
        <div className="pointer-events-auto flex h-16 items-center gap-1 rounded-full border border-slate-200/80 dark:border-slate-800/80 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl px-3 shadow-2xl shadow-slate-900/10">
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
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
                {renderTabIcon(tab, 18, isActive)}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Mobile/tablet bottom navigation (below lg): icons only. Each button
          keeps its name in aria-label and title for screen readers and hover. */}
      <nav aria-label="Main navigation" className="fixed bottom-0 left-0 right-0 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border-t border-slate-200/80 dark:border-slate-800/80 pb-safe z-40 select-none shadow-lg lg:hidden">
        <div className="max-w-md md:max-w-2xl mx-auto flex items-center justify-around h-16 px-1">
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  haptics.light();
                  setActiveTab(tab.id);
                }}
                aria-label={tab.label}
                title={tab.label}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex-1 flex items-center justify-center h-full min-h-[48px] min-w-[48px] transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded-2xl ${
                  isActive ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-300'
                }`}
                id={`nav-btn-${tab.id}`}
              >
                {isActive && (
                  <motion.span
                    layoutId="active-nav-indicator"
                    aria-hidden="true"
                    className="absolute inset-x-1 top-1/2 -translate-y-1/2 mx-auto h-10 max-w-[52px] rounded-full bg-indigo-50 dark:bg-indigo-950/60"
                    transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                  />
                )}
                <span className="relative flex items-center justify-center" aria-hidden="true">
                  {renderTabIcon(tab, 24, isActive)}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
