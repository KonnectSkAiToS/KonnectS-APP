import { useId, useState } from 'react';
import type { PortfolioPhoto } from './model';

/** Drag (or use the arrow keys on) the handle to compare the before and after photos. */
export function BeforeAfterSlider({ before, after, title }: { before: PortfolioPhoto; after: PortfolioPhoto; title: string }) {
  const [split, setSplit] = useState(50);
  const id = useId();
  return (
    <div className="relative aspect-[4/3] w-full select-none overflow-hidden rounded-2xl bg-slate-100 dark:bg-slate-800">
      <img src={after.url} alt={`${title}: after`} className="absolute inset-0 h-full w-full object-cover" draggable={false} />
      <img
        src={before.url}
        alt={`${title}: before`}
        className="absolute inset-0 h-full w-full object-cover"
        style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
        draggable={false}
      />
      <div className="pointer-events-none absolute inset-y-0" style={{ left: `${split}%` }} aria-hidden="true">
        <div className="h-full w-0.5 -translate-x-1/2 bg-white shadow" />
        <div className="absolute top-1/2 h-9 w-9 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-black/40 shadow-lg" />
      </div>
      <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-black/60 px-2.5 py-1 text-xs font-bold text-white">Before</span>
      <span className="pointer-events-none absolute right-3 top-3 rounded-full bg-black/60 px-2.5 py-1 text-xs font-bold text-white">After</span>
      <label htmlFor={id} className="sr-only">Compare before and after</label>
      <input
        id={id}
        type="range"
        min={0}
        max={100}
        value={split}
        onChange={(e) => setSplit(Number(e.target.value))}
        className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
        aria-valuetext={`${split}% before`}
      />
    </div>
  );
}
