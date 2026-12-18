import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Car, History, KeyRound, ShoppingBag } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { profilePath } from '../../routes';
import { haptics } from '../../utils/haptics';
import { useVoiceAction } from '../../voice/voiceActions';
import { useResumeIntent } from '../auth/useResumeIntent';
import { useToast } from '../profile/useToast';
import { ErrorPanel, panel, secondaryButton } from '../showcase/ui';
import { BookRideForm } from './BookRideForm';
import { DriverRegistration } from './DriverRegistration';
import { EMPTY_DRAFT, loadDraft, saveDraft, type RideDraft } from './draft';
import type { Place } from './geocode';
import { isBasePaid, isFinished, isLive, pickupPoint, type RideRequest, type RideStatus } from './model';
import { HistoryRow } from './RideParts';
import { RideRequestList } from './RideRequestList';
import {
  acceptRide, advanceRide, cancelRide, refundRidePayment, releaseRide, requestRide, requestRideExtra,
  ridePaymentError, rideWriteError, settleRidePayment, startRidePayment, type RidePaymentKind,
} from './rideService';
import { RidePaymentCard, TripCard } from './TripCard';
import { parseVehicle } from '../vehicle/model';
import { VehicleProfileForm } from '../vehicle/VehicleProfileForm';
import { RidesSwitch } from '../errands/ShopDropView';
import { useDriverRides, useNow, useOpenRequests, useRiderRides } from './useRides';

const HISTORY_SIZE = 6;

const STEP_DONE: Partial<Record<RideStatus, string>> = {
  driver_arriving: 'The rider can see you are on your way.',
  in_progress: 'Trip started. Have a good drive.',
  completed: 'Trip completed. The fare goes into your wallet once paid.',
};

/**
 * The Rides tab. In customer mode the person books a ride and follows it; in
 * worker mode they see open requests and drive. A live ride on either side
 * always stays on screen, whatever the mode, so nobody loses track of a trip.
 */
export function RidesView({ onChat }: { onChat: (id: string, name: string) => void }) {
  const navigate = useNavigate();
  const { user, profile, isGuest, requireUserMode, requireWorkerMode } = useAuth();
  const { toast, ToastHost } = useToast();
  const now = useNow();

  const uid = user?.uid ?? null;
  const workerMode = Boolean(profile?.isWorkerMode);
  const canDrive = Boolean(profile?.isWorker);
  // Only staff set this, once the driver's documents and right to work are approved.
  // firestore.rules show ride requests to approved drivers in worker mode only.
  const driverVerified = profile?.driverVerified === true;
  // Required before going available for rides: size, type and wheels.
  // Existing drivers without one are prompted below, never silently available.
  const vehicle = parseVehicle(profile?.vehicle);

  const [retry, setRetry] = useState(0);
  const rider = useRiderRides(uid, HISTORY_SIZE, retry);
  // Drivers are watched in either mode, so switching mode mid-trip never hides the trip.
  const driver = useDriverRides(uid, canDrive || workerMode, HISTORY_SIZE, retry);

  const riderLive = rider.rides?.find((r) => isLive(r)) ?? null;
  const driverLive = driver.rides?.find((r) => isLive(r)) ?? null;
  const open = useOpenRequests(workerMode && driverVerified && Boolean(vehicle) && !driverLive, retry);

  const [draft, setDraft] = useState<RideDraft>(loadDraft);
  useEffect(() => saveDraft(draft), [draft]);
  const [requesting, setRequesting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // "KonnectS, book a ride to Camden" fills the destination.
  useVoiceAction((action) => {
    if (action.type !== 'ride') return false;
    if (action.destination) {
      setDraft((d) => ({ ...d, destination: action.destination, destinationPlace: null }));
    } else {
      toast.info('Where would you like to go? Type or say a destination.');
    }
    return true;
  });

  // A guest who tapped Request and then signed up comes back to the same draft.
  useResumeIntent('ride-request', () => {
    toast.info("You're signed in. Check the details, then tap Request.");
  });

  const run = async (rideId: string, action: () => Promise<void>, kind: 'accept' | 'update', done?: string) => {
    setBusyId(rideId);
    try {
      await action();
      haptics.rideUpdate();
      if (done) toast.success(done);
    } catch (err) {
      console.warn('[rides] update failed', err);
      toast.error(rideWriteError(err, kind));
    } finally {
      setBusyId(null);
    }
  };

  const request = async (quote: { pickup: Place; destination: Place; farePence: number; miles: number }) => {
    if (!requireUserMode('book', { kind: 'ride-request', tab: 'rides' })) return;
    if (!uid) return;
    setRequesting(true);
    try {
      await requestRide({
        riderId: uid,
        riderName: profile?.fullName || [profile?.firstName, profile?.lastName].filter(Boolean).join(' ') || profile?.username || 'Rider',
        pickup: draft.pickup.trim() || quote.pickup.label,
        destination: draft.destination.trim() || quote.destination.label,
        pickupPoint: quote.pickup,
        destinationPoint: quote.destination,
        vehicleClass: draft.vehicleClass,
        serviceType: draft.serviceType,
        tripDistanceMiles: quote.miles,
        fareEstimatePence: quote.farePence,
      });
      haptics.success();
      setDraft(EMPTY_DRAFT);
      toast.success("Request sent. We'll tell you as soon as a driver accepts.");
    } catch (err) {
      console.warn('[rides] request failed', err);
      toast.error(rideWriteError(err, 'request'));
    } finally {
      setRequesting(false);
    }
  };

  const cancel = (ride: RideRequest) => run(ride.id, () => cancelRide(ride.id), 'update', 'Ride cancelled.');

  const cancelAndEdit = (ride: RideRequest) => run(ride.id, async () => {
    await cancelRide(ride.id);
    const point = pickupPoint(ride);
    setDraft({
      pickup: ride.pickup,
      destination: ride.destination,
      pickupPlace: point ? { ...point, label: ride.pickup } : null,
      destinationPlace: null,
      vehicleClass: ride.vehicleClass,
      serviceType: ride.serviceType ?? 'passenger',
    });
  }, 'update');

  const accept = (ride: RideRequest) => {
    if (!uid || !requireWorkerMode('ride')) return;
    if (!vehicle) { toast.error('Add your vehicle first: size, type and wheels.'); return; }
    const name = profile?.fullName || profile?.firstName || profile?.username || 'Driver';
    void run(ride.id, () => acceptRide(ride.id, uid, name, vehicle), 'accept', `Ride accepted. Head to ${ride.pickup}.`);
  };

  const advance = (ride: RideRequest, status: RideStatus) =>
    run(ride.id, () => advanceRide(ride.id, status), 'update', STEP_DONE[status]);

  const release = (ride: RideRequest) =>
    run(ride.id, () => releaseRide(ride.id), 'update', 'Ride handed back to other drivers.');

  const pay = async (ride: RideRequest, kind: RidePaymentKind) => {
    setBusyId(ride.id);
    try {
      window.location.href = await startRidePayment(ride.id, kind);
    } catch (err) {
      console.warn('[rides] payment failed to start', err);
      toast.error(ridePaymentError(err));
      setBusyId(null);
    }
  };
  const requestExtra = (ride: RideRequest, pence: number, reason: string) =>
    run(ride.id, () => requestRideExtra(ride.id, pence, reason), 'update', 'Extra requested. The rider can accept in full or reject and pay half.');
  const refund = (ride: RideRequest) =>
    run(ride.id, async () => { await refundRidePayment(ride.id); }, 'update', 'Refund started.');

  // A completed, paid ride settles into the driver's wallet (server-side, once).
  const settleKey = [...(rider.rides ?? []), ...(driver.rides ?? [])]
    .filter((r) => r.status === 'completed' && isBasePaid(r) && !r.paymentSettled)
    .map((r) => r.id).join(',');
  useEffect(() => {
    for (const id of settleKey.split(',').filter(Boolean)) {
      settleRidePayment(id).catch((err) => console.warn('[rides] settle failed', err));
    }
  }, [settleKey]);

  // Back from Stripe Checkout.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get('ridePayment');
    if (!result) return;
    if (result === 'done') toast.success('Payment received. Thank you.');
    else toast.info('Payment cancelled — you can pay from your ride below.');
    params.delete('ridePayment');
    window.history.replaceState(null, '', window.location.pathname + (params.toString() ? `?${params}` : ''));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A driver-side failure only blocks the screen when the person is driving.
  const loadFailed = Boolean(rider.error || (workerMode && driver.error));
  const riderLoading = Boolean(uid) && !rider.rides && !rider.error;
  const riderHistory = (rider.rides ?? []).filter((r) => isFinished(r.status));
  const driverHistory = (driver.rides ?? []).filter((r) => isFinished(r.status));
  const history = workerMode ? driverHistory : riderHistory;

  const trips = (
    <>
      {riderLive && (
        <TripCard
          ride={riderLive}
          role="rider"
          now={now}
          busy={busyId === riderLive.id}
          onChat={onChat}
          onCancel={() => void cancel(riderLive)}
          onEditAndRetry={() => void cancelAndEdit(riderLive)}
          onPay={(kind) => void pay(riderLive, kind)}
        />
      )}
      {(rider.rides ?? []).filter((r) => isFinished(r.status)).slice(0, 1).map((ride) => (
        <RidePaymentCard key={`pay-rider-${ride.id}`} ride={ride} role="rider" busy={busyId === ride.id}
          onPay={(kind) => void pay(ride, kind)} onRefund={() => void refund(ride)} />
      ))}
      {(driver.rides ?? []).filter((r) => r.status === 'completed').slice(0, 1).map((ride) => (
        <RidePaymentCard key={`pay-driver-${ride.id}`} ride={ride} role="driver" busy={busyId === ride.id}
          onRequestExtra={(pence, reason) => void requestExtra(ride, pence, reason)} />
      ))}
      {driverLive && (
        <TripCard
          ride={driverLive}
          role="driver"
          now={now}
          busy={busyId === driverLive.id}
          onChat={onChat}
          onAdvance={(status) => void advance(driverLive, status)}
          onRelease={() => void release(driverLive)}
        />
      )}
    </>
  );

  let main;
  if (loadFailed) {
    main = <ErrorPanel message="We couldn't load your rides. Check your connection." onRetry={() => setRetry((n) => n + 1)} />;
  } else if (workerMode) {
    main = (
      <>
        {trips}
        {!driverLive && uid && !driverVerified && <DriverRegistration uid={uid} profile={profile} />}
        {!driverLive && uid && driverVerified && !vehicle && (
          <VehicleProfileForm
            uid={uid}
            profile={profile}
            heading="Add your vehicle to start driving"
            intro="Before you can see or accept requests, complete your vehicle: photo, make/model, size and kind (car, van, tanker lorry…), 4-wheeler/6-wheeler, seats, load, how far you go, your charge per mile, and your work — passenger, commercial or packers & movers."
            onSaved={() => toast.success('Vehicle saved. You can now see ride requests.')}
          />
        )}
        {!driverLive && uid && driverVerified && vehicle && (
          <>
          <RideRequestList
            driverId={uid}
            rides={open.rides}
            failed={Boolean(open.error)}
            onRetry={() => setRetry((n) => n + 1)}
            now={now}
            busyId={busyId}
            onAccept={accept}
          />
          <details className="group">
            <summary className="cursor-pointer list-none rounded-2xl border border-slate-200 bg-white px-5 py-4 text-sm font-semibold text-slate-700 shadow-sm dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
              Edit your vehicle
            </summary>
            <div className="mt-3">
              <VehicleProfileForm uid={uid} profile={profile} onSaved={() => toast.success('Vehicle updated.')} />
            </div>
          </details>
          </>
        )}
      </>
    );
  } else if (riderLoading) {
    main = <div className={`${panel} h-96 animate-pulse`} aria-busy="true" aria-label="Loading your rides" />;
  } else {
    main = (
      <>
        {trips}
        {!riderLive && (
          <BookRideForm draft={draft} setDraft={setDraft} requesting={requesting} onRequest={(q) => void request(q)} />
        )}
      </>
    );
  }

  return (
    <div className="mx-auto min-h-screen w-full max-w-md px-4 pb-28 pt-6 text-left sm:px-6 md:max-w-2xl lg:max-w-5xl lg:px-8 lg:pb-12 xl:max-w-6xl">
      {ToastHost}
      <RidesSwitch current="rides" />

      <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold leading-tight text-slate-900 dark:text-white">Rides</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {workerMode
              ? 'Accept ride requests from people nearby and take them where they need to go.'
              : 'Get a lift from a local KonnectS driver. See the price before you book.'}
          </p>
        </div>
        {workerMode && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
            <KeyRound size={14} aria-hidden="true" /> Driving
          </span>
        )}
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <div className="space-y-4">{main}</div>

        <aside className="space-y-4">
          {history.length > 0 && (
            <section className={`${panel} p-5`} aria-labelledby="ride-history-title">
              <h2 id="ride-history-title" className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-white">
                <History size={16} aria-hidden="true" className="text-brand" />
                {workerMode ? 'Recent trips' : 'Recent rides'}
              </h2>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {history.map((ride) => (
                  <HistoryRow
                    key={ride.id}
                    ride={ride}
                    now={now}
                    counterpart={workerMode ? ride.riderName : ride.driverName}
                  />
                ))}
              </ul>
            </section>
          )}

          {!workerMode && (
            <section className={`${panel} p-5`} aria-labelledby="ride-how-title">
              <h2 id="ride-how-title" className="mb-3 text-base font-semibold text-slate-900 dark:text-white">How it works</h2>
              <ol className="space-y-3 text-sm text-slate-600 dark:text-slate-300">
                {[
                  'Add your pickup and destination to see the price for each car size.',
                  'A KonnectS driver nearby accepts. You can follow the trip here and message them.',
                  'Pay the minimum fare in the app when your driver accepts. Extra for a diversion is agreed after arrival.',
                ].map((text, i) => (
                  <li key={text} className="flex gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-xs font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                      {i + 1}
                    </span>
                    <span>{text}</span>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {!isGuest && user && (
            workerMode ? (
              <section className={`${panel} p-5`}>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">Need a ride yourself?</h2>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Booking happens in customer mode. You can switch back any time.</p>
                <button type="button" onClick={() => requireUserMode('book')} className={`${secondaryButton} mt-3 w-full`}>
                  <ShoppingBag size={16} aria-hidden="true" /> Switch to customer mode
                </button>
              </section>
            ) : canDrive ? (
              <section className={`${panel} p-5`}>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">Driving today?</h2>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  {driverVerified
                    ? 'Switch to worker mode to see ride requests from people nearby.'
                    : 'Switch to worker mode and register as a driver. Our team checks your documents first.'}
                </p>
                <button type="button" onClick={() => requireWorkerMode('ride')} className={`${secondaryButton} mt-3 w-full`}>
                  <Car size={16} aria-hidden="true" /> Start driving
                </button>
              </section>
            ) : (
              <section className={`${panel} p-5`}>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">Want to drive?</h2>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Set up a worker profile to offer rides and services on KonnectS.</p>
                <button type="button" onClick={() => navigate(profilePath('worker_setup'))} className={`${secondaryButton} mt-3 w-full`}>
                  <Car size={16} aria-hidden="true" /> Become a driver
                </button>
              </section>
            )
          )}
        </aside>
      </div>
    </div>
  );
}
