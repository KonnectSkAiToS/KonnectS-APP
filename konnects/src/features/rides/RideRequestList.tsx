import { useMemo, useState } from 'react';
import { Crosshair, Inbox, Loader2 } from 'lucide-react';
import { EmptyState, ErrorPanel, panel, primaryButton } from '../showcase/ui';
import { currentPosition } from './geocode';
import {
  formatMiles, formatPence, haversineMiles, openRequestsFor, pickupPoint, timeAgo, type LatLng, type RideRequest,
} from './model';
import { RouteLine, VehicleBadge } from './RideParts';
import { VEHICLE_SERVICE_LABELS } from '../vehicle/model';

interface RideRequestListProps {
  driverId: string;
  rides: RideRequest[] | null;
  failed: boolean;
  onRetry: () => void;
  now: number;
  busyId: string | null;
  onAccept: (ride: RideRequest) => void;
}

/** Ride requests a driver in worker mode can accept, live. */
export function RideRequestList({ driverId, rides, failed, onRetry, now, busyId, onAccept }: RideRequestListProps) {
  const [here, setHere] = useState<LatLng | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationProblem, setLocationProblem] = useState('');

  const open = useMemo(() => {
    const list = openRequestsFor(rides ?? [], driverId, now).map((ride) => {
      const point = pickupPoint(ride);
      return { ride, away: here && point ? haversineMiles(here, point) : null };
    });
    // With the driver's location, nearest pickups first; requests without a pinned pickup go last.
    if (here) list.sort((a, b) => (a.away ?? Infinity) - (b.away ?? Infinity));
    return list;
  }, [rides, driverId, now, here]);

  const locate = async () => {
    setLocating(true);
    setLocationProblem('');
    try {
      setHere(await currentPosition());
    } catch (err) {
      setLocationProblem(`${(err as Error).message} Requests stay in the order they came in.`);
    } finally {
      setLocating(false);
    }
  };

  return (
    <section aria-labelledby="ride-requests-title">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="ride-requests-title" className="text-base font-semibold text-slate-900 dark:text-white" aria-live="polite">
          Ride requests{rides ? <span className="font-normal text-slate-500 dark:text-slate-400"> · {open.length} open</span> : null}
        </h2>
        {open.length > 0 && !here && (
          <button
            type="button"
            onClick={() => void locate()}
            disabled={locating}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-brand hover:underline disabled:opacity-50 cursor-pointer"
          >
            {locating ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Crosshair size={14} aria-hidden="true" />}
            Nearest first
          </button>
        )}
      </div>
      {locationProblem && <p className="mb-3 text-xs text-rose-600 dark:text-rose-400">{locationProblem}</p>}

      {failed ? (
        <ErrorPanel message="We couldn't load ride requests right now." onRetry={onRetry} />
      ) : !rides ? (
        <div className={`${panel} flex items-center justify-center gap-2 p-8 text-sm text-slate-500`} aria-busy="true">
          <Loader2 size={16} className="animate-spin" aria-hidden="true" /> Loading requests…
        </div>
      ) : open.length === 0 ? (
        <EmptyState icon={<Inbox size={22} />} title="No ride requests right now">
          <p>New requests from people nearby appear here straight away. Keep this page open while you're available to drive.</p>
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {open.map(({ ride, away }) => (
            <li key={ride.id} className={`${panel} space-y-3 p-4`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">{ride.riderName || 'Rider'}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {VEHICLE_SERVICE_LABELS[ride.serviceType ?? 'passenger']} · {timeAgo(ride.createdAt, now)}
                    {ride.tripDistanceMiles ? ` · ${formatMiles(ride.tripDistanceMiles)} trip` : ''}
                    {away !== null && ` · pickup ${formatMiles(away)} away`}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-base font-semibold text-slate-900 dark:text-white">{formatPence(ride.fareEstimatePence)}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">estimate</p>
                </div>
              </div>
              <RouteLine pickup={ride.pickup} destination={ride.destination} compact />
              <div className="flex items-center justify-between gap-3">
                <VehicleBadge ride={ride} />
                <button
                  type="button"
                  onClick={() => onAccept(ride)}
                  disabled={busyId !== null}
                  className={primaryButton}
                >
                  {busyId === ride.id && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                  Accept
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
