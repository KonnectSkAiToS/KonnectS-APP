import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Bot, Bug, HelpCircle, Mic, Plus } from 'lucide-react';
import { haptics } from '../utils/haptics';

/**
 * Single floating action button (bottom-left) that replaces the old
 * separate floating mic / help / report / AI-assistant buttons.
 * Tap or long-press opens a labeled menu explaining each option.
 */
export function QuickActionsFab({
  onReport,
  activeTab,
}: {
  onReport: () => void;
  activeTab?: string;
}) {
  const [open, setOpen] = useState(false);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressFired = useRef(false);

  // Close the menu when the user navigates to another tab.
  useEffect(() => {
    setOpen(false);
  }, [activeTab]);

  const startLongPress = () => {
    longPressFired.current = false;
    longPressTimer.current = setTimeout(() => {
      longPressFired.current = true;
      haptics.success();
      setOpen(true);
    }, 550);
  };

  const cancelLongPress = () => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
  };

  const handleClick = () => {
    // A long-press already opened the menu; don't toggle it shut.
    if (longPressFired.current) {
      longPressFired.current = false;
      return;
    }
    haptics.light();
    setOpen((v) => !v);
  };

  const run = (action: () => void) => {
    setOpen(false);
    action();
  };

  const options = [
    {
      key: 'voice',
      icon: Mic,
      label: 'Voice command',
      hint: 'Speak to navigate the app',
      onClick: () => window.dispatchEvent(new CustomEvent('konnects:voice-command')),
    },
    {
      key: 'ai',
      icon: Bot,
      label: 'AI assistant',
      hint: 'Ask questions, get help fast',
      onClick: () => window.dispatchEvent(new CustomEvent('konnects:ai-assistant')),
    },
    {
      key: 'help',
      icon: HelpCircle,
      label: 'Help & support',
      hint: 'Voice commands guide and help',
      onClick: () => window.dispatchEvent(new CustomEvent('konnects:voice-help')),
    },
    {
      key: 'report',
      icon: Bug,
      label: 'Report a problem',
      hint: 'Tell us what went wrong',
      onClick: onReport,
    },
  ];

  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-40 bg-slate-900/20"
            aria-hidden="true"
          />
        )}
      </AnimatePresence>

      <div className="fixed bottom-[76px] left-4 lg:bottom-6 lg:left-6 z-50 flex flex-col items-start gap-2">
        <AnimatePresence>
          {open && (
            <motion.div
              initial={{ opacity: 0, y: 12, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.95 }}
              transition={{ duration: 0.16 }}
              className="flex flex-col gap-2"
              role="menu"
              aria-label="Quick actions"
            >
              {options.map((opt) => {
                const Icon = opt.icon;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    role="menuitem"
                    onClick={() => run(opt.onClick)}
                    className="flex items-center gap-3 rounded-2xl border border-slate-200/80 bg-white py-2.5 pl-3 pr-4 text-left shadow-xl transition-all active:scale-95 cursor-pointer dark:border-slate-800 dark:bg-slate-900"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-300">
                      <Icon size={18} />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-bold leading-tight text-slate-800 dark:text-slate-100">
                        {opt.label}
                      </span>
                      <span className="block text-[11px] leading-tight text-slate-500 dark:text-slate-400">
                        {opt.hint}
                      </span>
                    </span>
                  </button>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>

        <button
          type="button"
          aria-label={open ? 'Close quick actions' : 'Open quick actions: voice command, AI assistant, help, report a problem'}
          aria-expanded={open}
          onClick={handleClick}
          onMouseDown={startLongPress}
          onMouseUp={cancelLongPress}
          onMouseLeave={cancelLongPress}
          onTouchStart={startLongPress}
          onTouchEnd={cancelLongPress}
          onContextMenu={(e) => e.preventDefault()}
          className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-900 text-white shadow-2xl shadow-slate-900/30 transition-all active:scale-90 cursor-pointer border-none select-none touch-none"
        >
          <Plus
            size={22}
            className={`transition-transform duration-200 ${open ? 'rotate-45' : ''}`}
          />
        </button>
      </div>
    </>
  );
}
