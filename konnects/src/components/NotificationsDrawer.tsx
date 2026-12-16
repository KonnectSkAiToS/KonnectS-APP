/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import { Bell, Briefcase, Car, Package, Search, Tag, Trash, X } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { saveNotifications, NotificationItem } from '../services/notificationService';
import { useNotifications } from '../hooks/useNotifications';
import { haptics } from '../utils/haptics';

const isRideType = (t: NotificationItem['type']) => t === 'ride' || t === 'booking';
const isMarketType = (t: NotificationItem['type']) =>
  t === 'order' || t === 'like' || t === 'discount' || t === 'launch' || t === 'search';

function typeIcon(type: NotificationItem['type']) {
  if (type === 'order') return <Package size={16} />;
  if (type === 'booking') return <Briefcase size={16} />;
  if (type === 'ride') return <Car size={16} />;
  if (type === 'discount') return <Tag size={16} />;
  if (type === 'search') return <Search size={16} />;
  return <Bell size={16} />;
}

export function NotificationsDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { notifications, unreadCount } = useNotifications();
  const [filter, setFilter] = useState<'All' | 'Rides' | 'Marketplace'>('All');
  const [dndEnabled, setDndEnabled] = useState(() => localStorage.getItem('dnd_enabled') === 'true');
  const [dndMuted, setDndMuted] = useState<string[]>(() => {
    const raw = localStorage.getItem('dnd_muted_categories');
    return raw ? raw.split(',').map((s) => s.trim()).filter(Boolean) : ['Marketplace'];
  });

  const visible = notifications.filter((n) => {
    if (filter === 'Rides' && !isRideType(n.type)) return false;
    if (filter === 'Marketplace' && !isMarketType(n.type)) return false;
    if (dndEnabled) {
      if (isRideType(n.type) && dndMuted.includes('Rides')) return false;
      if (isMarketType(n.type) && dndMuted.includes('Marketplace')) return false;
    }
    return true;
  });

  const toggleDnd = () => {
    const next = !dndEnabled;
    setDndEnabled(next);
    localStorage.setItem('dnd_enabled', String(next));
    haptics.light();
  };
  const toggleMuted = (cat: string) => {
    const next = dndMuted.includes(cat) ? dndMuted.filter((c) => c !== cat) : [...dndMuted, cat];
    setDndMuted(next);
    localStorage.setItem('dnd_muted_categories', next.join(','));
    haptics.light();
  };
  const markAllRead = () => saveNotifications(notifications.map((n) => ({ ...n, isRead: true })));
  const clearAll = () => saveNotifications([]);
  const toggleRead = (id: string) =>
    saveNotifications(notifications.map((n) => (n.id === id ? { ...n, isRead: !n.isRead } : n)));
  const remove = (id: string) => saveNotifications(notifications.filter((n) => n.id !== id));

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.4 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-900 z-[60]"
          />
          <motion.aside
            role="dialog"
            aria-label="Notifications"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 25, stiffness: 200 }}
            className="fixed right-0 top-0 bottom-0 w-full max-w-sm bg-white shadow-2xl border-l border-slate-200 z-[61] flex flex-col overflow-hidden text-left"
          >
            <div className="p-5 border-b border-slate-200 flex justify-between items-center">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Notifications</h2>
                <p className="text-xs text-slate-500">{unreadCount} unread</p>
              </div>
              <button
                onClick={onClose}
                aria-label="Close notifications"
                className="p-2 hover:bg-slate-50 text-slate-500 hover:text-slate-900 rounded-lg transition-colors bg-transparent border-none cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 border-b border-slate-200 space-y-3 shrink-0">
              <div className="flex gap-1 bg-slate-100 p-1 rounded-xl">
                {(['All', 'Rides', 'Marketplace'] as const).map((f) => (
                  <button
                    key={f}
                    onClick={() => {
                      haptics.light();
                      setFilter(f);
                    }}
                    className={`flex-1 py-1.5 text-xs font-medium rounded-lg border-none cursor-pointer transition-colors ${
                      filter === f ? 'bg-white text-slate-900 shadow-sm' : 'bg-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>

              <div className="flex justify-between items-center gap-3">
                <div>
                  <p className="text-sm font-medium text-slate-900">Do not disturb</p>
                  <p className="text-xs text-slate-500">Hide the categories you mute</p>
                </div>
                <button
                  type="button"
                  onClick={toggleDnd}
                  role="switch"
                  aria-checked={dndEnabled}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer border-none transition-colors ${
                    dndEnabled ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {dndEnabled ? 'On' : 'Off'}
                </button>
              </div>

              {dndEnabled && (
                <div className="flex gap-2 items-center flex-wrap">
                  <span className="text-xs text-slate-500">Muted:</span>
                  {['Rides', 'Marketplace'].map((cat) => {
                    const muted = dndMuted.includes(cat);
                    return (
                      <button
                        key={cat}
                        onClick={() => toggleMuted(cat)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                          muted ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        {cat}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {visible.length > 0 && (
              <div className="px-4 py-2 border-b border-slate-200 flex justify-between items-center shrink-0">
                <button onClick={markAllRead} className="text-sm font-medium text-brand bg-transparent border-none cursor-pointer">
                  Mark all as read
                </button>
                <button
                  onClick={clearAll}
                  className="flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-rose-600 bg-transparent border-none cursor-pointer"
                >
                  <Trash size={13} />
                  Clear all
                </button>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-4 space-y-3 no-scrollbar">
              {visible.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center p-6 text-center">
                  <span className="w-12 h-12 bg-slate-100 rounded-full flex items-center justify-center mb-3 text-slate-400">
                    <Bell size={20} />
                  </span>
                  <p className="text-sm font-medium text-slate-900">You are all caught up</p>
                  <p className="text-sm text-slate-500 mt-1">New booking and order updates will appear here.</p>
                </div>
              ) : (
                visible.map((n) => (
                  <div
                    key={n.id}
                    onClick={() => toggleRead(n.id)}
                    className={`group/item relative p-3.5 rounded-xl border cursor-pointer transition-colors ${
                      n.isRead ? 'bg-white border-slate-200' : 'bg-slate-50 border-slate-300'
                    }`}
                  >
                    <div className="flex items-start gap-3 pr-6">
                      <span className="p-2 rounded-lg bg-white border border-slate-200 text-brand shrink-0">{typeIcon(n.type)}</span>
                      <div className="min-w-0">
                        <h3 className={`text-sm ${n.isRead ? 'font-medium text-slate-700' : 'font-semibold text-slate-900'}`}>{n.title}</h3>
                        <p className="text-sm text-slate-500 mt-0.5 leading-snug">{n.message}</p>
                        <p className="text-xs text-slate-400 mt-1.5">{n.timestamp}</p>
                      </div>
                    </div>
                    {!n.isRead && <span className="absolute top-4 right-4 w-2 h-2 rounded-full bg-brand" />}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        remove(n.id);
                      }}
                      aria-label="Delete notification"
                      className="absolute bottom-2.5 right-2.5 opacity-0 group-hover/item:opacity-100 focus:opacity-100 p-1 text-slate-400 hover:text-rose-600 rounded-md transition-opacity bg-transparent border-none cursor-pointer"
                    >
                      <Trash size={14} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
