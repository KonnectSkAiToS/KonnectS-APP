/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { BrandLogo } from './BrandLogo';

const SEEN_KEY = 'konnects_splash_seen';
const SHOW_MS = 1400;
const SHOW_MS_REDUCED_MOTION = 600;

// Once per browser session: a refresh or a return visit within the session goes straight to the app.
function alreadySeen(): boolean {
  try {
    return sessionStorage.getItem(SEEN_KEY) === '1';
  } catch {
    return false; // storage blocked (private mode): show it, it only lasts a moment
  }
}

/**
 * Shows the branded splash over the app for a moment when it first opens. The app keeps loading underneath,
 * so the splash never delays anything; it just covers the first frames.
 */
export function SplashGate({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState(() => !alreadySeen());

  useEffect(() => {
    if (!visible) return;
    try {
      sessionStorage.setItem(SEEN_KEY, '1');
    } catch {
      /* ignore */
    }
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const timer = window.setTimeout(() => setVisible(false), reduceMotion ? SHOW_MS_REDUCED_MOTION : SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [visible]);

  return (
    <>
      {children}
      <AnimatePresence>
        {visible && (
          <motion.div
            key="splash"
            role="status"
            aria-label="Loading KonnectS"
            className="fixed inset-0 z-[20000] flex flex-col items-center justify-center bg-[#FDF9F6] px-6 text-center"
            initial={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.45 }}
          >
            <motion.div initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.5 }}>
              <BrandLogo variant="full" className="h-56 w-56" alt="KonnectS, third hand for you" />
            </motion.div>
            <h1 className="mt-4 text-3xl font-black tracking-tight text-[#4c1d95]">KonnectS</h1>
            <p className="mt-2 text-[10px] font-bold uppercase tracking-[0.22em] text-slate-500">UK's All-In-One Super App</p>
            <div className="mt-8 flex items-center gap-2" aria-hidden="true">
              {['#db2777', '#7e22ce', '#caa028'].map((color, i) => (
                <motion.span
                  key={color}
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: color }}
                  animate={{ opacity: [0.25, 1, 0.25] }}
                  transition={{ duration: 1.1, repeat: Infinity, delay: i * 0.18 }}
                />
              ))}
            </div>
            <p className="absolute bottom-8 text-[9px] font-bold uppercase italic tracking-[0.2em] text-slate-400">
              KonnectS • Encrypted &amp; Secure
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
