import { Car, Clock, Loader2, MessageSquare, Navigation, Pencil, RotateCcw, X } from 'lucide-react';
import { Avatar, panel, primaryButton, secondaryButton } from '../showcase/ui';
import {
  directionsUrl, driverCanRelease, formatPence, isExpired, nextDriverStep, pickupPoint, riderCanCancel,
  statusHeadline, timeAgo, type RideRequest, type RideRole, type RideStatus,
} from './model';
import { ConfirmButton, RouteLine, TripProgress, VehicleBadge } from './RideParts';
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
}

/** A ride in progress, for the rider or the driver on it. */
export function TripCard({ ride, role, now, busy, onChat, onCancel, onEditAndRetry, onAdvance, onRelease }: TripCardProps) {
  const expired = isExpired(ride, now);
  const searching = ride.status === 'searching' && !expired;
  const counterpartId = role === 'rider' ? ride.driverId : ride.riderId;
  const counterpartName = (role === 'rider' ? ride.driverName : ride.riderName) || (role === 'rider' ? 'Your driver' : 'Rider');
  const step = role === 'driver' ? nextDriverStep(ride.status) : null;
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
            </div>
          </div>
          <button type="button" onClick={() => onChat(counterpartId, counterpartName)} className={`${secondaryButton} shrink-0`}>
            <MessageSquare size={16} aria-hidden="true" /> Message
          </button>
        </div>
      )}

      {role === 'driver' && (
        <div className="space-y-2">
          {step && onAdvance && (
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
            Collect the fare from the rider at the end of the trip. The estimate is a guide: agree any change with the rider.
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
          {ride.status !== 'searching' && (
            <p className="text-xs text-slate-500 dark:text-slate-400">Pay your driver directly at the end of the trip.</p>
          )}
        </div>
      )}
    </section>
  );
}
