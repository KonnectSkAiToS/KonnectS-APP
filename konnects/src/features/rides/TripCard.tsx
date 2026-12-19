import { useEffect, useState } from 'react';
import { Car, CheckCircle2, Clock, CreditCard, Loader2, MessageSquare, Navigation, Pencil, RotateCcw, X } from 'lucide-react';
import { Avatar, panel, primaryButton, secondaryButton } from '../showcase/ui';
import {
  directionsUrl, driverCanRelease, extraCapPence, extraHalfPence, formatPence, isBasePaid, isExpired,
  minimumFarePence, nextDriverStep, paymentStatusLabel, pickupPoint, riderCanCancel, riderCanPayBase,
  buildReceipt, statusHeadline, timeAgo, type RideRequest, type RideRole, type RideStatus,
} from './model';
import { loadPickupPin, raiseSafetyAlert, verifyPickupPinRemote, type RidePaymentKind } from './rideService';
import { ConfirmButton, RouteLine, TripProgress, VehicleBadge } from './RideParts';
import { VehicleSummaryLine } from '../vehicle/VehicleProfileForm';
import { parseVehicle, quoteForTrip } from '../vehicle/model';
import { AppMap } from '../map/AppMap';

interface TripCardProps {
  ride: RideRequest;
  role: RideRole;
  now: number;
  busy: boolean;
  onChat: (id: string, name: string) => void;
  /** Rider: cancel the ride. */
  onCancel?: () => void;
  /** Rider, expired request: cancel it and put the addresses back in the form. */
  onEditAndRetry?: () => void;
  /** Driver: the next step. */
  onAdvance?: (status: RideStatus) => void;
  /** Driver: hand the ride back to other drivers. */
  onRelease?: () => void;
  /** Rider: start Stripe Checkout for base fare / extra. */
  onPay?: (kind: RidePaymentKind) => void;
  /** Driver, completed: request extra for a diversion. */
  onRequestExtra?: (extraAmountPence: number, reason: string) => void;
  /** Rider, cancelled after paying: refund the base fare. */
  onRefund?: () => void;
}

/** A ride in progress, for the rider or the driver on it. */
export function TripCard({ ride, role, now, busy, onChat, onCancel, onEditAndRetry, onAdvance, onRelease, onPay }: TripCardProps) {
  const expired = isExpired(ride, now);
  const searching = ride.status === 'searching' && !expired;
  const counterpartId = role === 'rider' ? ride.driverId : ride.riderId;
  const counterpartName = (role === 'rider' ? ride.driverName : ride.riderName) || (role === 'rider' ? 'Your driver' : 'Rider');
  const step = role === 'driver' ? nextDriverStep(ride.status) : null;
  // A ride from before pickup PINs has nothing to check: the server says so.
  const [pinSkipped, setPinSkipped] = useState(false);
  // Before pickup the driver heads to the rider; once on the trip, to the destination.
  const directionsTarget = ride.status === 'in_progress' ? ride.destination : (pickupPoint(ride) ?? ride.pickup);

  return (
    <section className={`${panel} space-y-4 p-5`} aria-labelledby={`trip-${ride.id}`} aria-live="polite">
      <div className="flex items-start gap-3">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${expired ? 'bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400' : 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-300'}`}>
          {searching ? <Loader2 size={20} className="animate-spin" aria-hidden="true" /> : expired ? <Clock size={20} aria-hidden="true" /> : <Car size={20} aria-hidden="true" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {role === 'rider' ? 'Your ride' : 'Your trip'} · requested {timeAgo(ride.createdAt, now)}
          </p>
          <h2 id={`trip-${ride.id}`} className="text-base font-semibold text-slate-900 dark:text-white">
            {statusHeadline(ride, role, now)}
          </h2>
        </div>
      </div>

      {expired ? (
        <p className="text-sm text-slate-600 dark:text-slate-300">
          No driver has accepted this request in 30 minutes, so drivers no longer see it. Cancel it and try again,
          perhaps a little later.
        </p>
      ) : (
        <TripProgress ride={ride} />
      )}

      {pickupPoint(ride) && ride.status !== 'completed' && ride.status !== 'cancelled' && (
        <AppMap
          pins={[{ id: 'pickup', kind: 'pickup', lat: ride.pickupLat!, lng: ride.pickupLng!, label: ride.pickup }]}
          className="h-44 sm:h-56"
          label="Map of the pickup point"
        />
      )}

      <div className="rounded-xl bg-slate-50 p-4 dark:bg-slate-800/60">
        <RouteLine pickup={ride.pickup} destination={ride.destination} />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-slate-700">
          <VehicleBadge ride={ride} />
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Estimate <span className="font-semibold text-slate-900 dark:text-white">{formatPence(ride.fareEstimatePence)}</span>
          </p>
        </div>
      </div>

      {searching && role === 'rider' && (
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Drivers nearby can see your request now. We'll let you know as soon as one accepts.
        </p>
      )}

      {counterpartId && (
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Avatar profile={{ avatarUrl: null, fullName: counterpartName }} size={40} />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">{counterpartName}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">{role === 'rider' ? 'Your driver' : 'Your rider'}</p>
              {role === 'rider' && (ride.driverVehicle
                ? <>
                    <VehicleSummaryLine vehicle={ride.driverVehicle} />
                    {(() => {
                      const v = parseVehicle(ride.driverVehicle);
                      const q = v && ride.tripDistanceMiles ? quoteForTrip(v, ride.tripDistanceMiles, ride.serviceType ?? 'passenger') : null;
                      return q && !q.problem
                        ? <p className="text-xs text-slate-500 dark:text-slate-400">Driver price: {formatPence(q.pence)} for about {ride.tripDistanceMiles} miles</p>
                        : null;
                    })()}
                  </>
                : <p className="text-xs text-amber-700 dark:text-amber-300">Vehicle details not added yet — message your driver to confirm what they are driving.</p>)}
            </div>
          </div>
          <button type="button" onClick={() => onChat(counterpartId, counterpartName)} className={`${secondaryButton} shrink-0`}>
            <MessageSquare size={16} aria-hidden="true" /> Message
          </button>
        </div>
      )}

      {role === 'rider' && ride.driverId && ride.status !== 'completed' && (
        <p className="rounded-xl bg-indigo-50 p-3 text-sm text-indigo-900 dark:bg-indigo-950 dark:text-indigo-100">
          Pickup PIN: <RiderPin rideId={ride.id} /> — tell it to your driver at pickup. Quote {ride.id.slice(0,8)} locked{ride.quoteDurationMinutes ? ` · about ${ride.quoteDurationMinutes} min` : ''} · no surge.
        </p>
      )}
      {ride.driverId && ride.status === 'in_progress' && (
        <button type="button" className={`${secondaryButton} w-full`} onClick={() => {
          navigator.geolocation?.getCurrentPosition(
            (pos) => void raiseSafetyAlert(ride.id, role === 'rider' ? ride.riderId : (ride.driverId ?? ''), { lat: pos.coords.latitude, lng: pos.coords.longitude }),
            () => void raiseSafetyAlert(ride.id, role === 'rider' ? ride.riderId : (ride.driverId ?? ''), null));
        }}>SOS — alert KonnectS support (call 999 in an emergency)</button>
      )}
      {ride.status !== 'searching' && (
        <div className="space-y-2 rounded-xl border border-slate-200 p-4 dark:border-slate-700" aria-label="Payment">
          <p className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            {isBasePaid(ride) ? <CheckCircle2 size={16} className="text-emerald-600" aria-hidden="true" /> : <CreditCard size={16} aria-hidden="true" />}
            {paymentStatusLabel(ride, role)}
          </p>
          {role === 'rider' && riderCanPayBase(ride) && onPay && (
            <>
              <button type="button" onClick={() => onPay('base')} disabled={busy} className={`${primaryButton} w-full`}>
                {busy && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                Pay {formatPence(minimumFarePence(ride))} now
              </button>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                This is the minimum fare shown when your driver accepted. If a diversion costs extra,
                your driver can ask after arrival — you choose to pay it in full, or reject and pay half.
              </p>
            </>
          )}
          {role === 'driver' && !isBasePaid(ride) && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              The rider pays the minimum fare in the app. You can hand the ride back before pickup if it stays unpaid.
            </p>
          )}
          {role === 'driver' && isBasePaid(ride) && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Fare is linked and held by KonnectS. It goes into your wallet when the trip is completed.
            </p>
          )}
        </div>
      )}

      {role === 'driver' && (
        <div className="space-y-2">
          {step && onAdvance && ride.status === 'driver_arriving' && !ride.pickupPinVerified && !pinSkipped && (
            <PinCheck rideId={ride.id} onLegacy={() => setPinSkipped(true)} />
          )}
          {step && onAdvance && (ride.status !== 'driver_arriving' || ride.pickupPinVerified || pinSkipped) && (
            <button type="button" onClick={() => onAdvance(step.status)} disabled={busy} className={`${primaryButton} w-full`}>
              {busy && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
              {step.label}
            </button>
          )}
          {/* geo: opens the driver's own maps app on a phone; desktops have no handler, so it is phone-only. */}
          <a href={directionsUrl(directionsTarget)} className={`${secondaryButton} w-full sm:hidden`}>
            <Navigation size={16} aria-hidden="true" />
            {ride.status === 'in_progress' ? 'Navigate to destination' : 'Navigate to pickup'}
          </a>
          {driverCanRelease(ride.status) && onRelease && (
            <ConfirmButton
              label="Can't make it"
              confirmLabel="Hand it back"
              question="Hand this ride back? It goes back to other drivers and the rider is told."
              onConfirm={onRelease}
              disabled={busy}
            >
              <RotateCcw size={16} aria-hidden="true" />
            </ConfirmButton>
          )}
          <p className="text-xs text-slate-500 dark:text-slate-400">
            If a diversion costs extra, you can request it after arrival. The rider pays it in full, or rejects and pays half.
          </p>
        </div>
      )}

      {role === 'rider' && (
        <div className="space-y-2">
          {expired && onEditAndRetry && (
            <button type="button" onClick={onEditAndRetry} disabled={busy} className={`${primaryButton} w-full`}>
              <Pencil size={16} aria-hidden="true" /> Cancel and try again
            </button>
          )}
          {riderCanCancel(ride.status) && onCancel && (
            <ConfirmButton
              label={expired ? 'Cancel request' : 'Cancel ride'}
              confirmLabel="Yes, cancel"
              question={ride.driverId ? `Cancel this ride? ${counterpartName} will be told.` : 'Cancel this ride request?'}
              onConfirm={onCancel}
              disabled={busy}
            >
              <X size={16} aria-hidden="true" />
            </ConfirmButton>
          )}

        </div>
      )}
    </section>
  );
}

/**
 * Payment actions for a finished ride. Completed rides leave the live card,
 * so without this the rider had nowhere to pay after arrival.
 */
export function RidePaymentCard({ ride, role, busy, onPay, onRequestExtra, onRefund }: {
  ride: RideRequest; role: RideRole; busy: boolean;
  onPay?: (kind: RidePaymentKind) => void;
  onRequestExtra?: (extraAmountPence: number, reason: string) => void;
  onRefund?: () => void;
}) {
  const [extraPounds, setExtraPounds] = useState('');
  const [reason, setReason] = useState('Diversion / road closure');
  const cap = extraCapPence(ride);
  const extra = ride.extraAmountPence ?? 0;
  const needsAction = ride.status === 'completed' || (ride.status === 'cancelled' && isBasePaid(ride));
  if (!needsAction) return null;
  return (
    <section className={`${panel} space-y-3 p-5`} aria-label="Ride payment">
      <h2 className="text-base font-semibold text-slate-900 dark:text-white">
        {ride.status === 'completed' ? 'Trip completed — payment' : 'Cancelled ride — payment'}
      </h2>
      {ride.status === 'completed' && (
        <div className="rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-800/60" aria-label="Receipt">
          <p className="font-semibold">Receipt · quote {ride.id.slice(0,8)}</p>
          {buildReceipt(ride).lines.map((l) => (
            <p key={l.label} className="flex justify-between"><span>{l.label}</span><span>{formatPence(Math.abs(l.pence))}</span></p>
          ))}
          <p className="mt-1 text-xs text-slate-500">Card / Apple Pay / Google Pay via Stripe Checkout (3DS/SCA where required). Cash: driver confirms receipt in app; commission is debited from driver wallet. Tax reserve is an estimate only — KonnectS does not pay HMRC for you.</p>
        </div>
      )}
      <p className="text-sm text-slate-600 dark:text-slate-300">
        {paymentStatusLabel(ride, role)}
        {ride.driverEarningsPence ? ` · Driver earnings ${formatPence(ride.driverEarningsPence)}` : ''}
      </p>

      {role === 'rider' && riderCanPayBase(ride) && onPay && (
        <button type="button" onClick={() => onPay('base')} disabled={busy} className={`${primaryButton} w-full`}>
          Pay {formatPence(minimumFarePence(ride))} now
        </button>
      )}
      {role === 'rider' && ride.status === 'cancelled' && isBasePaid(ride) && onRefund && (
        <button type="button" onClick={onRefund} disabled={busy} className={`${primaryButton} w-full`}>
          Get my {formatPence(ride.paidAmountPence ?? ride.fareEstimatePence)} refund
        </button>
      )}

      {ride.extraStatus === 'requested' && extra > 0 && (
        <div className="space-y-2 rounded-xl bg-amber-50 p-4 dark:bg-amber-950/40">
          <p className="text-sm font-semibold text-slate-900 dark:text-white">
            Driver requested {formatPence(extra)} extra{ride.extraReason ? ` — ${ride.extraReason}` : ''}
          </p>
          {role === 'rider' && onPay ? (
            <>
              <button type="button" onClick={() => onPay('extra_full')} disabled={busy} className={`${primaryButton} w-full`}>
                Accept — pay {formatPence(extra)}
              </button>
              <button type="button" onClick={() => onPay('extra_half')} disabled={busy} className={`${secondaryButton} w-full`}>
                Reject — pay half {formatPence(extraHalfPence(extra))}
              </button>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Rejecting still pays half; your driver absorbs the other half.
                The minimum fare you already paid is not refunded.
              </p>
            </>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Waiting for the rider: accept pays {formatPence(extra)}, reject pays half {formatPence(extraHalfPence(extra))}.
            </p>
          )}
        </div>
      )}
      {(ride.extraStatus === 'paid_full' || ride.extraStatus === 'paid_half') && (
        <p className="text-sm text-emerald-700 dark:text-emerald-300">
          Extra paid: {formatPence(ride.extraPaidAmountPence ?? 0)}
          {ride.extraStatus === 'paid_half' ? ' (50/50 — driver absorbed the rest)' : ''}
        </p>
      )}

      {role === 'driver' && ride.status === 'completed' && isBasePaid(ride) && !ride.extraStatus && onRequestExtra && (
        <form className="space-y-2" onSubmit={(e) => {
          e.preventDefault();
          const pence = Math.round(Number(extraPounds) * 100);
          if (Number.isInteger(pence) && pence > 0 && pence <= cap) onRequestExtra(pence, reason.trim() || 'Diversion');
        }}>
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-200">
            Extra for diversion (£, max {formatPence(cap)})
            <input value={extraPounds} onChange={(e) => setExtraPounds(e.target.value)} inputMode="decimal"
              placeholder="5.00" className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 dark:border-slate-600 dark:bg-slate-800" />
          </label>
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-200">
            Reason
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 dark:border-slate-600 dark:bg-slate-800" />
          </label>
          <button type="submit" disabled={busy} className={`${secondaryButton} w-full`}>Request extra</button>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Rider can accept and pay in full, or reject and pay half. You absorb the other half if they reject.
          </p>
        </form>
      )}
      {role === 'driver' && ride.status === 'completed' && !isBasePaid(ride) && (
        <p className="text-xs text-slate-500 dark:text-slate-400">Waiting for the rider to pay the fare in the app.</p>
      )}
    </section>
  );
}

/** Rider: the 4-digit pickup PIN, from this device or the rider-only private doc. */
function RiderPin({ rideId }: { rideId: string }) {
  const [pin, setPin] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    loadPickupPin(rideId)
      .then((p) => { if (live) setPin(p); })
      .catch((err) => { console.warn('[rides] pickup PIN failed to load', err); if (live) setPin(null); });
    return () => { live = false; };
  }, [rideId]);
  if (pin === undefined) return <strong>…</strong>;
  return <strong>{pin ?? 'not available, message your driver'}</strong>;
}

/** Driver, at pickup: the rider says their PIN; the server checks it (5 tries). */
function PinCheck({ rideId, onLegacy }: { rideId: string; onLegacy: () => void }) {
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await verifyPickupPinRemote(rideId, pin);
      if (res.legacy) onLegacy();
      else if (!res.verified) setError('That PIN is not right. Ask the rider to read it again.');
      // On success the ride updates and the start button appears.
    } catch (err) {
      const msg = (err as { message?: string })?.message;
      setError(msg && msg !== 'internal' ? msg : 'Could not check the PIN. Try again, or message the rider.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void check(); }}>
      <label htmlFor={`pin-${rideId}`} className="block text-sm font-medium text-slate-700 dark:text-slate-200">
        Ask the rider for their 4-digit pickup PIN
      </label>
      <div className="flex gap-2">
        <input
          id={`pin-${rideId}`}
          inputMode="numeric"
          autoComplete="off"
          maxLength={4}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
          className="w-28 rounded-xl border border-slate-300 bg-white px-3 py-2 text-center text-lg tracking-widest dark:border-slate-700 dark:bg-slate-900"
        />
        <button type="submit" disabled={busy || pin.length !== 4} className={`${primaryButton} flex-1`}>
          {busy && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
          Check PIN
        </button>
      </div>
      {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
    </form>
  );
}
