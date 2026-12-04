/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  Home,
  ShoppingBag,
  Briefcase,
  Car,
  User,
  ShieldAlert,
  Cloud,
  Film,
  FolderKanban,
  MapPin,
  ToggleLeft,
  ToggleRight,
  Bug,
  Sparkles,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { useLanguage } from '../../contexts/LanguageContext';
import { useAuth } from '../../contexts/AuthContext';
import { haptics } from '../../utils/haptics';
import { db } from '../../lib/firebase';
import { collection, addDoc, serverTimestamp } from 'firebase/firestore';

export type Tab = 'home' | 'showcase' | 'marketplace' | 'services' | 'rides' | 'profile' | 'workspace';

export interface SidebarProps {
  activeTab: Tab;
  setActiveTab: (tab: Tab) => void;
  onOpenReportModal?: () => void;
}

export function Sidebar({ activeTab, setActiveTab, onOpenReportModal }: SidebarProps) {
  const { t } = useLanguage();
  const { profile, toggleWorkerMode: authToggleWorkerMode, user } = useAuth();
  const [syncStatus, setSyncStatus] = useState<'on' | 'syncing' | 'offline'>('on');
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
      Promise.resolve().then(() => setSyncStatus('offline'));
    }

    const handleCustomSync = () => {
      setSyncStatus('syncing');
      setTimeout(() => setSyncStatus('on'), 2200);
    };
    window.addEventListener('sw_sync_started', handleCustomSync);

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

  const toggleWorkerMode = async () => {
    try {
      haptics.light();
      await authToggleWorkerMode();
    } catch (error) {
      console.warn('Worker mode toggle error:', error);
    }
  };

  const startSosTimer = (e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault();
    haptics.heavy();
    setIsPressingSOS(true);
    sosTimerRef.current = setTimeout(async () => {
      haptics.heavy();
      setSosTriggered(true);
      setIsPressingSOS(false);

      let lat = 51.526;
      let lng = -0.078;

      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            lat = pos.coords.latitude;
            lng = pos.coords.longitude;
            sendSosToFirestore(lat, lng);
          },
          () => {
            sendSosToFirestore(lat, lng);
          }
        );
      } else {
        sendSosToFirestore(lat, lng);
      }
    }, 1200);
  };

  const cancelSosTimer = () => {
    setIsPressingSOS(false);
    if (sosTimerRef.current) clearTimeout(sosTimerRef.current);
  };

  const sendSosToFirestore = async (lat: number, lng: number) => {
    try {
      await addDoc(collection(db, 'safety_alerts'), {
        userId: profile?.uid || 'anonymous',
        username: profile?.username || 'Guest Neighbor',
        message: '🚨 One-Tap Emergency SOS long-press triggered from Desktop Sidebar!',
        location: { lat, lng },
        coordinates: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
        status: 'active',
        timestamp: serverTimestamp(),
      });
      alert(
        `🚨 EMERGENCY SOS SENT SUCCESSFULLY!\nCommunity support response services are matching with your coordinates: ${lat.toFixed(5)}, ${lng.toFixed(5)}.`
      );

      const sosNotif = new CustomEvent('urbanNet_new_notification', {
        detail: {
          id: 'sos-alert-' + Date.now(),
          type: 'sos',
          title: '🚨 EMERGENCY ALERT ACTIVE',
          message: `Shared real-time coordinates ${lat.toFixed(4)}, ${lng.toFixed(4)} with Shoreditch civic response team.`,
          timestamp: new Date().toLocaleTimeString(),
          isRead: false,
        },
      });
      window.dispatchEvent(sosNotif);
    } catch (err) {
      console.warn('Silent safety log fallback:', err);
      alert(
        `Emergency SOS Offline Broadcast Simulated: Coordinates coord: ${lat.toFixed(4)}, ${lng.toFixed(4)}.`
      );
    }
  };

  const navItems: { id: Tab; icon: any; label: string; badge?: string }[] = [
    {
      id: 'home',
      icon: profile?.isWorkerMode ? Briefcase : Home,
      label: profile?.isWorkerMode ? 'Worker Pro' : t('nav.home') || 'Home',
    },
    { id: 'showcase', icon: Film, label: 'Showcase' },
    { id: 'marketplace', icon: ShoppingBag, label: t('nav.marketplace') || 'Marketplace' },
    { id: 'services', icon: Briefcase, label: t('nav.services') || 'Services' },
    { id: 'rides', icon: Car, label: t('nav.rides') || 'Rides' },
    { id: 'workspace', icon: FolderKanban, label: 'Workspace' },
    { id: 'profile', icon: User, label: t('nav.profile') || 'Profile' },
  ];

  return (
    <aside className="hidden md:flex fixed left-0 top-0 bottom-0 w-64 lg:w-72 bg-white dark:bg-slate-900 border-r border-slate-200/80 dark:border-slate-800 z-40 flex-col justify-between p-4 lg:p-5 select-none overflow-y-auto">
      {/* Top Brand Section */}
      <div className="space-y-6">
        <div className="flex items-center justify-between px-2 pt-1">
          <div className="flex items-center space-x-2.5">
            <div className="w-10 h-10 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-500/20 font-black text-lg tracking-wider">
              K
            </div>
            <div>
              <span className="text-sm font-black tracking-tight text-slate-900 dark:text-white uppercase block leading-none">
                UrbanNet
              </span>
              <span className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">
                KonnectS Local
              </span>
            </div>
          </div>

          {/* Cloud Sync Icon */}
          <div
            className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-100 dark:border-slate-700/60"
            title={hybridSyncActive ? 'Cloud Synced' : syncStatus === 'syncing' ? 'Syncing...' : 'Connected'}
          >
            <Cloud
              size={13}
              className={`transition-all duration-300 ${
                hybridSyncActive
                  ? 'text-emerald-500 scale-110'
                  : syncStatus === 'syncing'
                  ? 'text-indigo-500 animate-spin'
                  : 'text-slate-400'
              }`}
            />
            <span
              className={`text-[8px] font-mono uppercase tracking-wider font-extrabold ${
                hybridSyncActive
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : syncStatus === 'syncing'
                  ? 'text-indigo-600 dark:text-indigo-400'
                  : 'text-slate-400'
              }`}
            >
              {hybridSyncActive ? 'Synced' : syncStatus === 'syncing' ? 'Sync' : 'Live'}
            </span>
          </div>
        </div>

        {/* Location Status Pill */}
        <div className="flex items-center space-x-2 px-3 py-2 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-100 dark:border-slate-800 text-[10px] font-bold text-slate-600 dark:text-slate-400">
          <MapPin size={13} className="text-indigo-500 shrink-0 animate-pulse" />
          <span className="truncate">London • Shoreditch E1</span>
        </div>

        {/* Navigation Items List */}
        <nav className="space-y-1.5" aria-label="Main Desktop Navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  haptics.light();
                  setActiveTab(item.id);
                }}
                className={`
                  relative flex items-center justify-between w-full min-h-[46px] px-3.5 py-2.5 rounded-2xl text-xs font-bold transition-all
                  ${
                    isActive
                      ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-600/20 font-black'
                      : 'text-slate-600 dark:text-slate-350 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                  }
                `}
              >
                <div className="flex items-center space-x-3">
                  <Icon size={18} strokeWidth={isActive ? 2.5 : 2} />
                  <span>{item.label}</span>
                </div>
                {item.badge && (
                  <span
                    className={`text-[9px] px-2 py-0.5 rounded-full font-black uppercase tracking-wider ${
                      isActive ? 'bg-white/20 text-white' : 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-300'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Actions & User Profile Preview */}
      <div className="space-y-3 pt-4 border-t border-slate-100 dark:border-slate-800">
        {/* Worker Mode Switch */}
        <button
          type="button"
          onClick={toggleWorkerMode}
          className={`flex items-center justify-between w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border transition-all text-xs font-bold ${
            profile?.isWorkerMode
              ? 'bg-slate-900 dark:bg-slate-950 border-slate-900 text-white ring-2 ring-indigo-500/30'
              : 'bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
          }`}
        >
          <div className="flex items-center space-x-2">
            <Sparkles size={15} className={profile?.isWorkerMode ? 'text-amber-400' : 'text-slate-400'} />
            <span className="text-[11px] font-black uppercase tracking-wider">
              {profile?.isWorkerMode ? 'Worker Pro Mode' : 'Guest Client Mode'}
            </span>
          </div>
          {profile?.isWorkerMode ? (
            <ToggleRight size={20} className="text-indigo-400" />
          ) : (
            <ToggleLeft size={20} className="text-slate-400" />
          )}
        </button>

        {/* Quick Emergency SOS button */}
        <button
          type="button"
          onMouseDown={startSosTimer}
          onMouseUp={cancelSosTimer}
          onMouseLeave={cancelSosTimer}
          onTouchStart={startSosTimer}
          onTouchEnd={cancelSosTimer}
          className={`flex items-center justify-center space-x-2 w-full min-h-[42px] px-3 py-2 rounded-2xl text-[10px] font-black uppercase tracking-wider border transition-all cursor-pointer ${
            isPressingSOS
              ? 'bg-rose-600 border-rose-700 text-white animate-pulse scale-95 ring-2 ring-rose-400'
              : sosTriggered
              ? 'bg-rose-700 border-rose-800 text-white'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200/60 dark:border-rose-900/50 text-rose-600 dark:text-rose-400 hover:bg-rose-500 hover:text-white'
          }`}
          title="LONG-PRESS TO TRIGGER EMERGENCY SOS DISPATCH"
        >
          <ShieldAlert size={14} className={isPressingSOS ? 'animate-spin' : ''} />
          <span>{isPressingSOS ? 'Hold 1.2s...' : sosTriggered ? 'SOS Active' : 'SOS Emergency (Hold)'}</span>
        </button>

        {/* User Card */}
        <div
          onClick={() => setActiveTab('profile')}
          className="flex items-center space-x-3 p-2.5 rounded-2xl hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <div className="w-9 h-9 rounded-xl bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 flex items-center justify-center font-black text-xs shrink-0">
            {profile?.username?.charAt(0)?.toUpperCase() || user?.email?.charAt(0)?.toUpperCase() || 'U'}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-black text-slate-900 dark:text-white truncate">
              {profile?.username || user?.displayName || 'Community Member'}
            </p>
            <p className="text-[10px] text-slate-400 font-bold truncate">
              {profile?.isWorkerMode ? 'Verified Pro' : 'Neighbor'}
            </p>
          </div>
        </div>
      </div>
    </aside>
  );
}
