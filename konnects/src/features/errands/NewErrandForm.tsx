import { useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Loader2, Minus, Plus, Search, Store, Trash2 } from 'lucide-react';
import { inputClass, panel, primaryButton, secondaryButton } from '../showcase/ui';
import { currentPosition, describePoint, findPlace } from '../rides/geocode';
import { AppMap, MapLegend, type MapPin } from '../map/AppMap';
import {
  MAX_ITEMS, MAX_QTY, STORE_BRANDS, newItemId, parsePounds, poundsInput, requestProblem,
  type ErrandItem, type ErrandPlace,
} from './model';
import { findStores } from './stores';

export interface NewErrandInput {
  store: ErrandPlace;
  dropoff: ErrandPlace;
  items: ErrandItem[];
  itemsEstimatePence: number;
  notes: string;
}

const emptyItem = (): ErrandItem => ({ id: newItemId(), name: '', qty: 1, note: '' });

/** Store, drop-off, shopping list and a rough total: everything a driver needs to quote. */
export function NewErrandForm({ sending, onSend }: { sending: boolean; onSend: (input: NewErrandInput) => void }) {
  const [dropoffText, setDropoffText] = useState('');
  const [dropoff, setDropoff] = useState<ErrandPlace | null>(null);
  const [storeQuery, setStoreQuery] = useState<string>('Tesco');
  const [stores, setStores] = useState<ErrandPlace[] | null>(null);
  const [store, setStore] = useState<ErrandPlace | null>(null);
  const [items, setItems] = useState<ErrandItem[]>([emptyItem()]);
  const [estimate, setEstimate] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState<'locate' | 'address' | 'stores' | null>(null);
  const [problem, setProblem] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  const lookup = async <T,>(kind: 'locate' | 'address' | 'stores', fn: (signal: AbortSignal) => Promise<T>): Promise<T | null> => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(kind);
    setProblem('');
    try {
      return await fn(controller.signal);
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') setProblem((err as Error)?.message || 'Lookup failed. Try again.');
      return null;
    } finally {
      if (abortRef.current === controller) setBusy(null);
    }
  };

  const useMyLocation = () => void lookup('locate', async (signal) => {
    const point = await currentPosition();
    const place = await describePoint(point, signal);
    setDropoff({ name: 'Drop-off', address: place.label, lat: place.lat, lng: place.lng });
    setDropoffText(place.label);
  });

  const findAddress = () => void lookup('address', async (signal) => {
    const place = await findPlace(dropoffText, signal);
    if (!place) throw new Error("We couldn't find that address. Try adding the postcode.");
    setDropoff({ name: 'Drop-off', address: dropoffText.trim() || place.label, lat: place.lat, lng: place.lng });
  });

  // A shop near the drop-off: a brand ("Lidl") or any shop's name or address.
  const searchStores = () => void lookup('stores', async (signal) => {
    if (!dropoff) throw new Error('Add your drop-off address first, so we can look for shops near you.');
    const found = await findStores(storeQuery.trim(), dropoff, signal);
    if (found.length === 0) {
      // Maybe a full address was typed: try it as one place.
      const place = await findPlace(storeQuery, signal);
      if (place) found.push({ name: storeQuery.trim().split(',')[0].slice(0, 120), address: place.label, lat: place.lat, lng: place.lng });
    }
    setStores(found);
    setStore(found.length === 1 ? found[0] : null);
    if (found.length === 0) throw new Error(`No "${storeQuery.trim()}" found within about 6 km. Try another shop or type its address.`);
  });

  const estimatePence = parsePounds(estimate);
  const cleanItems = items.filter((i) => i.name.trim());
  const formProblem = requestProblem({ store, dropoff, items: cleanItems, itemsEstimatePence: estimatePence, notes });

  const pins = useMemo<MapPin[]>(() => {
    const out: MapPin[] = [];
    if (dropoff) out.push({ id: 'dropoff', kind: 'dropoff', lat: dropoff.lat, lng: dropoff.lng, label: dropoff.address });
    for (const [i, s] of (stores ?? []).entries()) out.push({ id: `store-${i}`, kind: 'store', lat: s.lat, lng: s.lng, label: `${s.name}, ${s.address}` });
    return out;
  }, [dropoff, stores]);
  const selectedPinId = store && stores ? `store-${stores.indexOf(store)}` : null;

  const updateItem = (id: string, patch: Partial<ErrandItem>) => setItems((cur) => cur.map((i) => (i.id === id ? { ...i, ...patch } : i)));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (formProblem || !store || !dropoff || estimatePence == null) {
      setProblem(formProblem ?? 'Check the form.');
      return;
    }
    onSend({ store, dropoff, items: cleanItems, itemsEstimatePence: estimatePence, notes });
  };

  return (
    <form onSubmit={submit} className={`${panel} space-y-5 p-5`} aria-labelledby="new-errand-title" noValidate>
      <div>
        <h2 id="new-errand-title" className="text-base font-semibold text-slate-900 dark:text-white">New Shop &amp; Drop request</h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          A local driver buys your shopping and brings it to you. Drivers send their price; you choose one before anything is charged.
        </p>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold text-slate-900 dark:text-white">1. Drop-off address</legend>
        <div className="flex gap-2">
          <input
            className={inputClass}
            value={dropoffText}
            onChange={(e) => { setDropoffText(e.target.value); setDropoff(null); setStores(null); setStore(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); findAddress(); } }}
            placeholder="House number, street and postcode"
            aria-label="Drop-off address"
            autoComplete="street-address"
          />
          <button type="button" onClick={findAddress} disabled={!dropoffText.trim() || busy !== null} className={`${secondaryButton} shrink-0`}>
            {busy === 'address' ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Search size={16} aria-hidden="true" />}
            <span className="sr-only sm:not-sr-only">Find</span>
          </button>
        </div>
        <button type="button" onClick={useMyLocation} disabled={busy !== null} className="inline-flex items-center gap-1.5 text-sm font-medium text-brand hover:underline disabled:opacity-50 cursor-pointer">
          {busy === 'locate' ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Crosshair size={14} aria-hidden="true" />}
          Use my location
        </button>
        {dropoff && <p className="text-xs text-emerald-700 dark:text-emerald-400">Found: {dropoff.address}</p>}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold text-slate-900 dark:text-white">2. Store</legend>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Popular stores">
          {STORE_BRANDS.map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => { setStoreQuery(b); setStores(null); setStore(null); }}
              aria-pressed={storeQuery === b}
              className={`rounded-full border px-3 py-1.5 text-xs font-semibold cursor-pointer ${storeQuery === b
                ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300'
                : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'}`}
            >
              {b}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            className={inputClass}
            value={storeQuery}
            onChange={(e) => { setStoreQuery(e.target.value); setStores(null); setStore(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); searchStores(); } }}
            placeholder="Any shop: name or address"
            aria-label="Store name or address"
          />
          <button type="button" onClick={searchStores} disabled={!storeQuery.trim() || busy !== null} className={`${secondaryButton} shrink-0`}>
            {busy === 'stores' ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Store size={16} aria-hidden="true" />}
            Find nearby
          </button>
        </div>

        {(dropoff || stores) && (
          <div className="space-y-2">
            <AppMap
              pins={pins}
              selectedId={selectedPinId}
              onPinClick={(pin) => { const i = Number(pin.id.replace('store-', '')); if (pin.kind === 'store' && stores?.[i]) setStore(stores[i]); }}
              routeIds={selectedPinId ? [selectedPinId, 'dropoff'] : undefined}
              className="h-56 sm:h-64"
              label="Map of nearby stores and your drop-off"
            />
            <MapLegend kinds={['store', 'dropoff']} />
          </div>
        )}

        {stores && stores.length > 0 && (
          <ul className="space-y-2" aria-label="Stores found">
            {stores.map((s, i) => (
              <li key={`${s.lat},${s.lng},${i}`}>
                <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm ${store === s ? 'border-indigo-600 bg-indigo-50/60 dark:bg-indigo-950/40' : 'border-slate-200 dark:border-slate-700'}`}>
                  <input type="radio" name="store" className="mt-1" checked={store === s} onChange={() => setStore(s)} />
                  <span className="min-w-0">
                    <span className="block font-semibold text-slate-900 dark:text-white">{s.name}</span>
                    <span className="block truncate text-slate-500 dark:text-slate-400">{s.address}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold text-slate-900 dark:text-white">3. Shopping list</legend>
        <ul className="space-y-2">
          {items.map((item, n) => (
            <li key={item.id} className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
              <div className="flex items-center gap-2">
                <input
                  className={inputClass}
                  value={item.name}
                  onChange={(e) => updateItem(item.id, { name: e.target.value.slice(0, 80) })}
                  placeholder={n === 0 ? 'e.g. Semi-skimmed milk 2 pints' : 'Item'}
                  aria-label={`Item ${n + 1}`}
                />
                <div className="flex shrink-0 items-center rounded-xl border border-slate-200 dark:border-slate-700" role="group" aria-label={`Quantity of item ${n + 1}`}>
                  <button type="button" onClick={() => updateItem(item.id, { qty: Math.max(1, item.qty - 1) })} className="flex h-10 w-9 items-center justify-center cursor-pointer" aria-label="One fewer">
                    <Minus size={14} aria-hidden="true" />
                  </button>
                  <span className="w-6 text-center text-sm font-semibold tabular-nums" aria-live="polite">{item.qty}</span>
                  <button type="button" onClick={() => updateItem(item.id, { qty: Math.min(MAX_QTY, item.qty + 1) })} className="flex h-10 w-9 items-center justify-center cursor-pointer" aria-label="One more">
                    <Plus size={14} aria-hidden="true" />
                  </button>
                </div>
                {items.length > 1 && (
                  <button type="button" onClick={() => setItems((cur) => cur.filter((i) => i.id !== item.id))} className="flex h-10 w-9 shrink-0 items-center justify-center text-slate-400 hover:text-rose-600 cursor-pointer" aria-label={`Remove item ${n + 1}`}>
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                )}
              </div>
              <input
                className={`${inputClass} mt-2 py-2 text-xs`}
                value={item.note}
                onChange={(e) => updateItem(item.id, { note: e.target.value.slice(0, 120) })}
                placeholder="Note or swap, e.g. any brand is fine"
                aria-label={`Note for item ${n + 1}`}
              />
            </li>
          ))}
        </ul>
        {items.length < MAX_ITEMS && (
          <button type="button" onClick={() => setItems((cur) => [...cur, emptyItem()])} className={`${secondaryButton} w-full`}>
            <Plus size={16} aria-hidden="true" /> Add item
          </button>
        )}
      </fieldset>

      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="sr-only">4. Budget and notes</legend>
        <label className="block text-sm">
          <span className="font-semibold text-slate-900 dark:text-white">Rough shopping total</span>
          <span className="mt-1 flex items-center rounded-xl border border-slate-200 bg-white pl-3 dark:border-slate-700 dark:bg-slate-950">
            <span className="text-slate-500" aria-hidden="true">£</span>
            <input
              className="w-full rounded-xl bg-transparent px-2 py-2.5 text-sm text-slate-900 focus:outline-none dark:text-slate-100"
              inputMode="decimal"
              value={estimate}
              onChange={(e) => setEstimate(e.target.value)}
              onBlur={() => { const p = parsePounds(estimate); if (p != null) setEstimate(poundsInput(p)); }}
              placeholder="25.00"
              aria-describedby="estimate-help"
            />
          </span>
          <span id="estimate-help" className="mt-1 block text-xs text-slate-500 dark:text-slate-400">You pay the real receipt total, not this.</span>
        </label>
        <label className="block text-sm">
          <span className="font-semibold text-slate-900 dark:text-white">Notes for the driver (optional)</span>
          <textarea
            className={`${inputClass} mt-1 min-h-[76px]`}
            value={notes}
            onChange={(e) => setNotes(e.target.value.slice(0, 500))}
            placeholder="Doorbell, parking, substitutions…"
          />
        </label>
      </fieldset>

      {problem && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{problem}</p>}

      <button type="submit" disabled={sending || busy !== null} className={`${primaryButton} w-full`}>
        {sending && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
        Ask drivers for quotes
      </button>
      {!problem && formProblem && <p className="text-center text-xs text-slate-500 dark:text-slate-400">{formProblem}</p>}
    </form>
  );
}
