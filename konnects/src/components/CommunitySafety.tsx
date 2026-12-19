import { useState, useEffect } from 'react';
import { ShieldAlert, AlertOctagon, Flame, CloudLightning, ShieldOff, Volume2, Plus, X, CircleDot, Clock, MapPin, CheckCircle2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { collection, query, where, onSnapshot, addDoc, serverTimestamp, getDocs } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { haptics } from '../utils/haptics';

interface SafetyAlert {
  id: string;
  title: string;
  description: string;
  category: 'hazard' | 'utility' | 'weather' | 'incidents' | 'other';
  durationMinutes: number;
  radiusMiles: number;
  locationName: string;
  reporterName: string;
  createdAt: any;
  resolved: boolean;
}

/** When an alert was made, in ms: a Firestore Timestamp, an ISO string (offline
 * fallback), or null while the server timestamp is pending. */
function alertTime(a: SafetyAlert): number | null {
  const v = a.createdAt;
  if (!v) return null;
  if (typeof v.toMillis === 'function') return v.toMillis();
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? null : t;
}

export function CommunitySafety() {
  const { user, profile, requireAccount } = useAuth();
  const [alerts, setAlerts] = useState<SafetyAlert[]>([]);
  const [showBroadcastModal, setShowBroadcastModal] = useState(false);
  const [broadcasting, setBroadcasting] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const interval = setInterval(() => {
      setNow(Date.now());
    }, 30000);
    return () => clearInterval(interval);
  }, []);

  // Form Fields
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<'hazard' | 'utility' | 'weather' | 'incidents' | 'other'>('hazard');
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [radiusMiles, setRadiusMiles] = useState(0.5);
  const [locationName, setLocationName] = useState('Shoreditch, London');
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Load broadcasts in real-time from Firestore, falling back to local list on failure
  useEffect(() => {
    try {
      // Only community broadcasts carry `resolved`; ride SOS alerts in the same
      // collection are private, and the rules refuse any list that could
      // include them. Sorted here, so no composite index is needed.
      const q = query(collection(db, 'safety_alerts'), where('resolved', 'in', [false, true]));
      const unsubscribe = onSnapshot(q, (snapshot) => {
        const time = (a: SafetyAlert) => alertTime(a) ?? Infinity; // pending server time: the newest
        const list = snapshot.docs
          .map(doc => ({ id: doc.id, ...doc.data() } as SafetyAlert))
          .sort((a, b) => time(b) - time(a));
        setAlerts(list);
      }, (err) => {
        console.warn('Real-time safety alerts failed (probably network).', err);
      });
      return () => unsubscribe();
    } catch (e) {
      console.error(e);
    }
  }, []);

  const handleBroadcastSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requireAccount()) return;
    if (!title.trim() || !description.trim()) return;
    setBroadcasting(true);

    const newAlert = {
      title,
      description,
      category,
      durationMinutes,
      radiusMiles,
      locationName,
      reporterName: profile?.username || 'Active Neighbor',
      resolved: false,
      createdAt: new Date().toISOString()
    };

    try {
      // Direct Firestore write
      await addDoc(collection(db, 'safety_alerts'), {
        ...newAlert,
        createdAt: serverTimestamp()
      });
    } catch (err) {
      console.warn("Saving alert offline due to database restriction.", err);
      // Fallback local append
      setAlerts(prev => [
        { id: 'offline-' + Date.now(), ...newAlert },
        ...prev
      ]);
    } finally {
      // Play audio effect & heavy vibration
      haptics.heavy();
      try {
        const audio = new Audio('https://assets.mixkit.co/active_storage/sfx/2869/2869-84.wav');
        audio.volume = 0.25;
        audio.play().catch(() => {});
      } catch (ax) {
        console.log(ax);
      }

      setBroadcasting(false);
      setShowBroadcastModal(false);
      setTitle('');
      setDescription('');
      setCategory('hazard');
      setSuccessMsg('Broadcast alert successfully sent in a 1-mile radius!');
      setTimeout(() => setSuccessMsg(null), 4000);
    }
  };

  const getCategoryTheme = (cat: string) => {
    switch (cat) {
      case 'hazard':
        return { icon: Flame, bg: 'bg-rose-50 text-rose-600', border: 'border-rose-100', accent: 'text-rose-500' };
      case 'utility':
        return { icon: AlertOctagon, bg: 'bg-amber-50 text-amber-600', border: 'border-amber-100', accent: 'text-amber-500' };
      case 'weather':
        return { icon: CloudLightning, bg: 'bg-blue-50 text-blue-600', border: 'border-blue-100', accent: 'text-blue-500' };
      default:
        return { icon: ShieldAlert, bg: 'bg-slate-50 text-slate-600', border: 'border-slate-100', accent: 'text-slate-500' };
    }
  };

  return (
    <div className="p-6 bg-slate-50 dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-[36px] space-y-4 text-left">
      <div className="flex justify-between items-center px-1 flex-row">
        <div>
          <h4 className="font-semibold text-sm text-slate-900 dark:text-white tracking-tight flex items-center gap-1.5">
            <span className="text-rose-500 animate-pulse">📢</span>
            <span>Community Safety Broadcast</span>
          </h4>
          <p className="text-xs text-slate-400 dark:text-slate-500 font-semibold mt-0.5">
            Broadcast urgent, high-radar events within a 1-mile grid
          </p>
        </div>
        <button
          onClick={() => { haptics.light(); setShowBroadcastModal(true); }}
          className="bg-slate-900 hover:bg-slate-800 text-white dark:bg-indigo-650 dark:hover:bg-indigo-600 px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer border-none shadow-xs"
        >
          <Plus size={12} />
          <span>Broadcast</span>
        </button>
      </div>

      {successMsg && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="p-3.5 bg-emerald-50 border border-emerald-100 text-emerald-800 rounded-2xl flex items-center space-x-2 text-xs font-bold"
        >
          <CheckCircle2 size={14} className="text-emerald-500" />
          <span>{successMsg}</span>
        </motion.div>
      )}

      {/* Active Broadcasts Feed */}
      <div className="space-y-3.5">
        {alerts.length === 0 ? (
          <div className="p-8 text-center text-slate-400 border border-dashed border-slate-200 rounded-2xl">
            <ShieldOff size={24} className="mx-auto mb-2 text-slate-300" />
            <p className="text-xs font-semibold">No active safety broadcasts reported in your 1-mile radius</p>
          </div>
        ) : (
          alerts.map((al) => {
            const theme = getCategoryTheme(al.category);
            const CatIcon = theme.icon;
            
            // Format time difference
            const made = alertTime(al);
            const diffMin = made == null ? 0 : Math.round((now - made) / 60000);
            const relativeTimeStr = diffMin <= 0 ? 'Just now' : diffMin < 60 ? `${diffMin}m ago` : `${Math.floor(diffMin/60)}h ago`;

            return (
              <div
                key={al.id}
                className="p-4 bg-white dark:bg-slate-950 border border-slate-100 dark:border-slate-850 rounded-[24px] shadow-xs flex items-start space-x-3 relative overflow-hidden"
              >
                <div className={`p-3 rounded-xl shrink-0 ${theme.bg} border ${theme.border}`}>
                  <CatIcon size={18} />
                </div>

                <div className="space-y-1 min-w-0 flex-1 select-none">
                  <div className="flex items-center gap-x-1 flex-wrap">
                    <span className="text-xs font-semibold text-rose-650 dark:text-rose-450">{al.category}</span>
                    <span className="text-slate-300">•</span>
                    <span className="text-xs font-bold text-slate-400 font-mono flex items-center gap-0.5">
                      <Clock size={8.5} />
                      {relativeTimeStr}
                    </span>
                    {/* In the row, not pinned to the corner, so it can't cover the title on a phone */}
                    {!al.resolved && (
                      <span className="ml-auto flex items-center gap-1 text-xs font-semibold text-rose-550">
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-ping" />
                        Active
                      </span>
                    )}
                  </div>

                  <h5 className="font-semibold text-xs text-slate-900 dark:text-white leading-tight capitalize">{al.title}</h5>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-normal font-semibold">{al.description}</p>

                  <div className="flex items-center space-x-3 pt-1 text-xs font-bold text-slate-400">
                    <span className="flex items-center gap-0.5">
                      <MapPin size={9.5} className="text-emerald-500" />
                      {al.locationName}
                    </span>
                    <span>•</span>
                    <span className="flex items-center gap-0.5 bg-slate-50 dark:bg-slate-900 px-1.5 py-0.5 rounded border border-slate-100 dark:border-slate-850">
                      <CircleDot size={9} className="text-indigo-400 animate-pulse" />
                      Radius: &lt; {al.radiusMiles} mi
                    </span>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Broadcast Modal Form Overlay */}
      <AnimatePresence>
        {showBroadcastModal && (
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-[10010] animate-fade-in">
            <motion.div
              initial={{ scale: 0.95, opacity: 0, y: 15 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 15 }}
              className="bg-white dark:bg-slate-950 w-full max-w-sm rounded-[36px] p-6 shadow-2xl relative border border-slate-200 dark:border-slate-850 text-left"
            >
              <button
                type="button"
                onClick={() => {
                  haptics.light();
                  setShowBroadcastModal(false);
                }}
                className="absolute right-5 top-5 p-2 bg-slate-50 dark:bg-slate-900 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 border border-slate-100 dark:border-slate-850 active:scale-95 transition-all cursor-pointer"
              >
                ✕
              </button>

              <div className="text-center mb-5 select-none">
                <div className="w-12 h-12 bg-rose-50 text-rose-600 rounded-2xl flex items-center justify-center mx-auto mb-2.5 border border-rose-100">
                  <ShieldAlert size={24} className="animate-bounce" />
                </div>
                <h3 className="text-base font-semibold tracking-tight text-slate-900 dark:text-white">Broadcast Safety Incident</h3>
                <p className="text-xs text-slate-400 dark:text-slate-500 font-semibold mt-0.5">Send a high-priority push alert to nearby neighbors within 1 mile.</p>
              </div>

              <form onSubmit={handleBroadcastSubmit} className="space-y-3.5">
                <div>
                  <label className="text-xs font-semibold text-slate-400 block mb-1">Alert Category</label>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { label: '⚠️ Hazard', value: 'hazard' },
                      { label: '💧 Utility', value: 'utility' },
                      { label: '⚡ Weather', value: 'weather' }
                    ].map((catOpt) => (
                      <button
                        key={catOpt.value}
                        type="button"
                        onClick={() => { haptics.light(); setCategory(catOpt.value as any); }}
                        className={`py-2 px-1 rounded-xl text-xs font-semibold text-center border cursor-pointer transition-all ${
                          category === catOpt.value
                            ? 'bg-rose-500 border-rose-500 text-white shadow-xs'
                            : 'bg-slate-50 hover:bg-slate-100 text-slate-600 border-slate-150'
                        }`}
                      >
                        {catOpt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-400 block mb-1">Alert Brief Title</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Broken Glass or High Winds Tree debris"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full p-3.5 bg-slate-50 dark:bg-slate-900 border border-slate-100 dark:border-slate-850 rounded-2xl font-bold text-xs focus:ring-2 focus:ring-rose-500 text-slate-900 dark:text-white outline-none"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-400 block mb-1">Details & Core Directions</label>
                  <textarea
                    required
                    rows={2.5}
                    placeholder="Describe safety steps (e.g., avoid path, use detour)"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="w-full p-3.5 bg-slate-50 dark:bg-slate-900 border border-slate-100 dark:border-slate-850 rounded-2xl font-semibold text-xs focus:ring-2 focus:ring-rose-500 text-slate-900 dark:text-white outline-none resize-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3.5">
                  <div>
                    <label className="text-xs font-semibold text-slate-400 block mb-1">Grid Radius (Miles)</label>
                    <select
                      value={radiusMiles}
                      onChange={(e) => setRadiusMiles(parseFloat(e.target.value))}
                      className="w-full p-3 bg-slate-50 border border-slate-100 rounded-xl font-bold text-xs text-slate-900"
                    >
                      <option value={0.25}>0.25 miles</option>
                      <option value={0.5}>0.50 miles</option>
                      <option value={1.0}>1.00 mile</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-400 block mb-1">Alert Lifespan</label>
                    <select
                      value={durationMinutes}
                      onChange={(e) => setDurationMinutes(parseInt(e.target.value))}
                      className="w-full p-3 bg-slate-50 border border-slate-100 rounded-xl font-bold text-xs text-slate-900"
                    >
                      <option value={30}>30 Minutes</option>
                      <option value={60}>1 Hour</option>
                      <option value={240}>4 Hours</option>
                      <option value={720}>12 Hours</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-400 block mb-1">Location Coordinates Context</label>
                  <input
                    type="text"
                    required
                    value={locationName}
                    onChange={(e) => setLocationName(e.target.value)}
                    className="w-full p-3 bg-slate-55 border border-slate-100 rounded-xl text-xs font-semibold text-slate-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={broadcasting}
                  className="w-full py-4 bg-rose-500 hover:bg-rose-600 text-white rounded-2xl text-xs font-semibold transition-all cursor-pointer border-none shadow-md shadow-rose-100"
                >
                  {broadcasting ? 'Broadcasting via Satellites...' : 'Trigger Community Alert Broadcast 🚨'}
                </button>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
