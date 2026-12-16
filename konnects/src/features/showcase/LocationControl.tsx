import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Crosshair, Globe2, Loader2, MapPin, X } from 'lucide-react';
import { RADIUS_OPTIONS, type RadiusMiles } from './model';
import type { useViewerLocation } from './useViewerLocation';
import { inputClass, primaryButton, secondaryButton } from './ui';

type ViewerLocationApi = ReturnType<typeof useViewerLocation>;

/** "Near SW11 · 10 mi" button that opens a small panel to change the area and radius. */
export function LocationControl({ api }: { api: ViewerLocationApi }) {
  const [open, setOpen] = useState(false);
  const [district, setDistrict] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const { location, radius } = api;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const onClick = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick);
    };
  }, [open]);

  const run = async (action: () => Promise<void> | void) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      setOpen(false);
      setDistrict('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const submitDistrict = (e: FormEvent) => {
    e.preventDefault();
    if (district.trim()) void run(() => api.chooseDistrict(district));
  };

  const summary = location.center ? `Near ${location.label} · ${radius} mi` : location.label;

  return (
    <div className="relative" ref={panelRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
      >
        <MapPin size={15} className="text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
        <span className="max-w-[14rem] truncate">{summary}</span>
        <span className="text-xs font-medium text-indigo-600 dark:text-indigo-400">Change</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Choose an area"
          className="absolute left-0 z-30 mt-2 w-[min(22rem,calc(100vw-2rem))] space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xl dark:border-slate-700 dark:bg-slate-900"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Where do you need the work done?</h2>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 cursor-pointer dark:hover:bg-slate-800">
              <X size={16} />
            </button>
          </div>

          <form onSubmit={submitDistrict} className="space-y-2">
            <label htmlFor={inputId} className="block text-xs font-semibold text-slate-600 dark:text-slate-300">Postcode district</label>
            <div className="flex gap-2">
              <input
                id={inputId}
                value={district}
                onChange={(e) => setDistrict(e.target.value)}
                placeholder="e.g. SW11 or M1"
                autoComplete="off"
                autoCapitalize="characters"
                maxLength={8}
                className={inputClass}
              />
              <button type="submit" disabled={busy || !district.trim()} className={primaryButton}>
                {busy ? <Loader2 size={16} className="animate-spin" aria-label="Checking" /> : 'Go'}
              </button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Only the district (like SW11) is used, never your full postcode.</p>
          </form>

          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={busy || api.locating} onClick={() => void run(api.chooseDevice)} className={secondaryButton}>
              {api.locating ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Crosshair size={15} aria-hidden="true" />}
              My location
            </button>
            <button type="button" disabled={busy} onClick={() => void run(api.chooseAnywhere)} className={secondaryButton}>
              <Globe2 size={15} aria-hidden="true" /> Anywhere
            </button>
          </div>
          {api.hasProfileLocation && location.source !== 'profile' && (
            <button type="button" onClick={() => void run(api.reset)} className="text-xs font-semibold text-indigo-600 hover:underline cursor-pointer dark:text-indigo-400">
              Use the address on my profile
            </button>
          )}

          {location.center && (
            <fieldset>
              <legend className="mb-2 text-xs font-semibold text-slate-600 dark:text-slate-300">Distance</legend>
              <div className="flex gap-2">
                {RADIUS_OPTIONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={radius === r}
                    onClick={() => api.setRadius(r as RadiusMiles)}
                    className={`min-h-10 flex-1 rounded-xl border text-sm font-semibold transition cursor-pointer ${
                      radius === r
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                    }`}
                  >
                    {r} mi
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          {error && <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">{error}</p>}
        </div>
      )}
    </div>
  );
}
