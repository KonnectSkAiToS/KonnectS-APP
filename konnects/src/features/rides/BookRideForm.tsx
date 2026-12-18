import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { ArrowUpDown, Car, Check, Crosshair, Loader2, MapPin, Users } from 'lucide-react';
import { inputClass, panel, primaryButton } from '../showcase/ui';
import { currentPosition, describePoint, findPlace, type Place } from './geocode';
import {
  FARES, VEHICLE_CLASSES, estimatePence, formatMiles, formatPence, tripMiles, tripProblem, type VehicleClass,
} from './model';
import type { RideDraft } from './draft';
import { VEHICLE_SERVICES, VEHICLE_SERVICE_LABELS } from '../vehicle/model';

interface BookRideFormProps {
  draft: RideDraft;
  setDraft: Dispatch<SetStateAction<RideDraft>>;
  /** Writing the request: disables the form. */
  requesting: boolean;
  onRequest: (quote: { pickup: Place; destination: Place; farePence: number; miles: number }) => void;
}

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Where from, where to, which car, and a fare estimate the rider can check before booking. */
export function BookRideForm({ draft, setDraft, requesting, onRequest }: BookRideFormProps) {
  const [looking, setLooking] = useState(false);
  const [locating, setLocating] = useState(false);
  const [problem, setProblem] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  const { pickupPlace, destinationPlace, vehicleClass } = draft;
  const miles = useMemo(
    () => (pickupPlace && destinationPlace ? tripMiles(pickupPlace, destinationPlace) : null),
    [pickupPlace, destinationPlace],
  );
  const distanceProblem = miles !== null ? tripProblem(miles) : null;
  const readyMiles = miles !== null && !distanceProblem ? miles : null;
  const farePence = readyMiles !== null ? estimatePence(vehicleClass, readyMiles) : null;

  const editPickup = (pickup: string) => { setProblem(''); setDraft((d) => ({ ...d, pickup, pickupPlace: null })); };
  const editDestination = (destination: string) => { setProblem(''); setDraft((d) => ({ ...d, destination, destinationPlace: null })); };

  const swap = () => {
    setProblem('');
    setDraft((d) => ({ ...d, pickup: d.destination, destination: d.pickup, pickupPlace: d.destinationPlace, destinationPlace: d.pickupPlace }));
  };

  const pickupFromLocation = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setProblem('');
    setLocating(true);
    try {
      const point = await currentPosition();
      const place = await describePoint(point, controller.signal);
      setDraft((d) => ({ ...d, pickup: place.label, pickupPlace: place }));
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') setProblem(`${(err as Error).message} Type your pickup instead.`);
    } finally {
      if (!controller.signal.aborted) setLocating(false);
    }
  };

  /** Matches the typed addresses to places, one lookup at a time (the service's usage policy). */
  const lookUp = async () => {
    const pickupText = draft.pickup.trim();
    const destinationText = draft.destination.trim();
    if (!pickupText || !destinationText) {
      setProblem(!pickupText ? 'Add a pickup address or postcode.' : 'Add where you are going.');
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setProblem('');
    setLooking(true);
    try {
      const pickup = pickupPlace ?? await findPlace(pickupText, controller.signal);
      if (!pickup) { setProblem(`We couldn't find “${pickupText}”. Try a postcode, or use your location.`); return; }
      const destination = destinationPlace ?? await findPlace(destinationText, controller.signal);
      if (!destination) { setProblem(`We couldn't find “${destinationText}”. Try a postcode or a fuller address.`); return; }
      // Only keep the matches if the rider hasn't changed the text meanwhile.
      setDraft((d) => (sameText(d.pickup, pickupText) && sameText(d.destination, destinationText)
        ? { ...d, pickupPlace: pickup, destinationPlace: destination }
        : d));
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') setProblem("We couldn't look up those addresses. Check your connection and try again.");
    } finally {
      if (!controller.signal.aborted) setLooking(false);
    }
  };

  const submit = () => {
    if (pickupPlace && destinationPlace && farePence !== null && readyMiles !== null) {
      onRequest({ pickup: pickupPlace, destination: destinationPlace, farePence, miles: readyMiles });
    } else {
      void lookUp();
    }
  };

  const disabled = requesting || looking;
  const message = problem || distanceProblem;

  return (
    <form
      className={`${panel} space-y-5 p-5`}
      aria-labelledby="book-ride-title"
      onSubmit={(e) => { e.preventDefault(); submit(); }}
      noValidate
    >
      <h2 id="book-ride-title" className="text-base font-semibold text-slate-900 dark:text-white">Where to?</h2>

      <div className="relative space-y-3">
        <div>
          <label htmlFor="ride-pickup" className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">Pickup</label>
          <div className="relative">
            <span aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-[3px] border-indigo-600" />
            <input
              id="ride-pickup"
              value={draft.pickup}
              onChange={(e) => editPickup(e.target.value)}
              placeholder="Address or postcode"
              autoComplete="street-address"
              maxLength={300}
              disabled={requesting}
              className={`${inputClass} py-3 pl-10 pr-12`}
            />
            <button
              type="button"
              onClick={() => void pickupFromLocation()}
              disabled={locating || requesting}
              aria-label="Use my current location as pickup"
              title="Use my location"
              className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-indigo-600 transition hover:bg-indigo-50 disabled:opacity-50 cursor-pointer dark:text-indigo-300 dark:hover:bg-indigo-950"
            >
              {locating ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : <Crosshair size={18} aria-hidden="true" />}
            </button>
          </div>
          {pickupPlace && !sameText(pickupPlace.label, draft.pickup) && <Matched label={pickupPlace.label} />}
        </div>

        <div>
          <label htmlFor="ride-destination" className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">Destination</label>
          <div className="relative">
            <MapPin size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-900 dark:text-white" />
            <input
              id="ride-destination"
              value={draft.destination}
              onChange={(e) => editDestination(e.target.value)}
              placeholder="Address, place or postcode"
              maxLength={300}
              disabled={requesting}
              className={`${inputClass} py-3 pl-10`}
            />
          </div>
          {destinationPlace && !sameText(destinationPlace.label, draft.destination) && <Matched label={destinationPlace.label} />}
        </div>

        {(draft.pickup || draft.destination) && (
          <button
            type="button"
            onClick={swap}
            disabled={requesting}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-brand hover:underline disabled:opacity-50 cursor-pointer"
          >
            <ArrowUpDown size={14} aria-hidden="true" /> Swap pickup and destination
          </button>
        )}
      </div>

      <fieldset>
        <legend className="mb-2 text-sm font-medium text-slate-700 dark:text-slate-300">What do you need?</legend>
        <div className="flex flex-wrap gap-1.5">
          {VEHICLE_SERVICES.map((s) => (
            <button key={s} type="button" aria-pressed={draft.serviceType === s}
              onClick={() => setDraft((d) => ({ ...d, serviceType: s }))} disabled={requesting}
              className={`min-h-10 rounded-full border px-3 py-1.5 text-sm font-medium transition cursor-pointer disabled:opacity-60 ${
                draft.serviceType === s
                  ? 'border-indigo-600 bg-indigo-600 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'}`}>
              {VEHICLE_SERVICE_LABELS[s]}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
          {draft.serviceType === 'passenger'
            ? 'A driver with enough seats accepts. Their vehicle, seats and charge per mile are on their driver card.'
            : 'Only drivers who offer this work, with the load capacity for it, see your request. Their vehicle photo, load size and charge per mile are on their driver card; price = per-mile × miles, confirmed before you pay.'}
        </p>
      </fieldset>

      <fieldset>
        <legend className="mb-2 text-sm font-medium text-slate-700 dark:text-slate-300">Car size</legend>
        <div className="grid grid-cols-2 gap-3" role="radiogroup">
          {VEHICLE_CLASSES.map((cls) => {
            const selected = vehicleClass === cls;
            const Icon = cls === 'xl' ? Users : Car;
            return (
              <button
                key={cls}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setDraft((d) => ({ ...d, vehicleClass: cls as VehicleClass }))}
                disabled={requesting}
                className={`rounded-xl border p-4 text-left transition cursor-pointer disabled:opacity-60 ${
                  selected
                    ? 'border-indigo-600 bg-indigo-50 ring-1 ring-indigo-600 dark:bg-indigo-950/50'
                    : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900'
                }`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                    <Icon size={16} aria-hidden="true" className="text-brand" /> {FARES[cls].label}
                  </span>
                  {readyMiles !== null && <span className="text-sm font-semibold text-slate-900 dark:text-white">{formatPence(estimatePence(cls, readyMiles))}</span>}
                </span>
                <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">{FARES[cls].seats}</span>
              </button>
            );
          })}
        </div>
      </fieldset>

      {message && (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
          {message}
        </p>
      )}

      {readyMiles !== null && (
        <p className="text-sm text-slate-600 dark:text-slate-300">
          About {formatMiles(readyMiles)} by road. {FARES[vehicleClass].label} is {formatPence(FARES[vehicleClass].basePence)} plus{' '}
          {formatPence(FARES[vehicleClass].perMilePence)} a mile. Locked upfront PHV fare for this quote. No surge. Tolls/charges only if agreed; diversion extra is agreed after arrival (accept full or reject and pay half).
        </p>
      )}

      <div className="space-y-2">
        <button type="submit" disabled={disabled || Boolean(distanceProblem)} className={`${primaryButton} w-full py-3`}>
          {(looking || requesting) && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
          {requesting
            ? 'Sending request…'
            : looking
              ? 'Checking addresses…'
              : farePence !== null
                ? `Request ${FARES[vehicleClass].label} · ${formatPence(farePence)}`
                : 'See prices'}
        </button>
        <p className="text-center text-xs text-slate-500 dark:text-slate-400">
          A KonnectS driver near you accepts the request. Pay the minimum in the app when your driver accepts.
        </p>
      </div>
    </form>
  );
}

function Matched({ label }: { label: string }) {
  return (
    <p className="mt-1.5 flex items-start gap-1 text-xs text-slate-500 dark:text-slate-400">
      <Check size={14} aria-hidden="true" className="mt-px shrink-0 text-emerald-600" />
      <span className="min-w-0 truncate">Found: {label}</span>
    </p>
  );
}
