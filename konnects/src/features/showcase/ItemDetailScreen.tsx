import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { ArrowLeft, Bookmark, BookmarkCheck, CalendarDays, ClipboardList, Clock3, ImageOff, MapPin, MessageCircle, PoundSterling, Trash2, UserRound } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { showcasePath } from '../../routes';
import { getJobReview } from '../jobs/jobService';
import type { ToastApi } from '../profile/useToast';
import { BeforeAfterSlider } from './BeforeAfterSlider';
import { formatDate, useBack } from './helpers';
import { isVerifiedJob, statusNote, type PortfolioItem } from './model';
import { decideOnJobItem, friendlyError, friendlyLoadError, getPortfolioItem, type CustomerDecision } from './portfolioService';
import { TRADE_LABELS } from './trades';
import { useAsyncResource } from './useAsyncResource';
import { useProfiles } from './useProfiles';
import type { useSavedWorkers } from './useSavedWorkers';
import { Avatar, EmptyState, ErrorPanel, pageClass, panel, primaryButton, RatingLine, secondaryButton, Stars, VerifiedJobBadge, VerifiedTick } from './ui';

interface Props {
  itemId: string;
  saved: ReturnType<typeof useSavedWorkers>;
  toast: ToastApi;
  onChat: (workerId: string, name: string) => void;
  onRequestQuote: (workerId: string, itemId: string | null) => void;
}

const DECISION_CONFIRM: Record<CustomerDecision, string> = {
  approve: 'Publish these photos? Anyone browsing Showcase will see them, with the area but never your name or address.',
  decline: "Don't publish these photos? They will be deleted and no one else will see them.",
  remove: 'Remove these photos of your job from Showcase? They will be deleted. This cannot be undone.',
};

export function ItemDetailScreen({ itemId, saved, toast, onChat, onRequestQuote }: Props) {
  const navigate = useNavigate();
  const back = useBack();
  const { user } = useAuth();
  const [photoIndex, setPhotoIndex] = useState(0);
  const { data, error: loadError, reload } = useAsyncResource(itemId, () => getPortfolioItem(itemId));
  useEffect(() => { if (loadError) console.error('[showcase] item failed to load', loadError); }, [loadError]);
  const item: PortfolioItem | null | undefined = data;
  const error = loadError ? friendlyLoadError(loadError, "We couldn't load this work. Please try again.") : null;

  const { profiles } = useProfiles(item ? [item.workerId] : []);
  const worker = item ? profiles.get(item.workerId) ?? null : null;
  const workerName = worker?.fullName ?? 'this worker';
  const isOwner = Boolean(item && user && !user.isAnonymous && user.uid === item.workerId);
  const isCustomer = Boolean(item && user && !user.isAnonymous && item.customerId !== null && user.uid === item.customerId);
  const verified = Boolean(item && isVerifiedJob(item));
  const { data: review } = useAsyncResource(item && verified ? item.bookingId : null, () => getJobReview(item?.bookingId as string));
  const [deciding, setDeciding] = useState(false);

  const decide = async (decision: CustomerDecision) => {
    if (!item || !window.confirm(DECISION_CONFIRM[decision])) return;
    setDeciding(true);
    try {
      await decideOnJobItem(item.id, decision);
      toast.success(decision === 'approve' ? 'Published with a Verified job badge.' : 'Done. The photos are being deleted.');
      reload();
    } catch (err) {
      console.error('[showcase] decision failed', decision, err);
      toast.error(friendlyError(err, 'That did not work. Please try again.'));
    } finally {
      setDeciding(false);
    }
  };

  const backButton = (
    <button type="button" onClick={back} className="mb-4 inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-slate-900 cursor-pointer dark:text-slate-300 dark:hover:text-white">
      <ArrowLeft size={16} aria-hidden="true" /> Back
    </button>
  );

  if (error) return <div className={pageClass}>{backButton}<ErrorPanel message={error} onRetry={reload} /></div>;
  if (item === undefined) {
    return (
      <div className={pageClass} aria-busy="true">
        {backButton}
        <div className="aspect-[4/3] w-full animate-pulse rounded-2xl bg-slate-100 dark:bg-slate-800 lg:max-w-2xl" />
      </div>
    );
  }
  if (item === null) {
    return (
      <div className={pageClass}>
        {backButton}
        <EmptyState icon={<ImageOff size={22} />} title="This work isn't available">
          <p>The worker may have removed it.</p>
          <button type="button" onClick={() => navigate(showcasePath({ view: 'browse' }))} className={`${secondaryButton} mt-4`}>See local work</button>
        </EmptyState>
      </div>
    );
  }

  const photo = item.photos[Math.min(photoIndex, item.photos.length - 1)];
  const note = isOwner ? statusNote(item, 'worker') : isCustomer ? statusNote(item, 'customer') : null;
  const details = [
    { icon: MapPin, label: item.area },
    item.timeTaken && { icon: Clock3, label: item.timeTaken },
    item.priceRange && { icon: PoundSterling, label: item.priceRange },
    formatDate(item.createdAt) && { icon: CalendarDays, label: `Posted ${formatDate(item.createdAt)}` },
  ].filter(Boolean) as Array<{ icon: typeof MapPin; label: string }>;

  return (
    <div className={pageClass}>
      {backButton}
      {note && (
        <p role="status" className="mb-4 rounded-xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
          {note}{item.status === 'pending_consent' ? '. Only you and the other side of this job can see it.' : ''}
        </p>
      )}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-4">
          {item.before && item.after && <BeforeAfterSlider before={item.before} after={item.after} title={item.title} />}
          {photo && (
            <div className="space-y-2">
              <div className="aspect-[4/3] w-full overflow-hidden rounded-2xl bg-slate-100 dark:bg-slate-800">
                <img src={photo.url} alt={`${item.title}, photo ${photoIndex + 1} of ${item.photos.length}`} className="h-full w-full object-contain" />
              </div>
              {item.photos.length > 1 && (
                <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Choose a photo">
                  {item.photos.map((p, i) => (
                    <button
                      key={p.path}
                      type="button"
                      onClick={() => setPhotoIndex(i)}
                      aria-label={`Show photo ${i + 1}`}
                      aria-pressed={i === photoIndex}
                      className={`h-16 w-20 shrink-0 overflow-hidden rounded-lg border-2 cursor-pointer ${i === photoIndex ? 'border-indigo-600' : 'border-transparent opacity-70 hover:opacity-100'}`}
                    >
                      <img src={p.url} alt="" loading="lazy" className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wide text-indigo-600 dark:text-indigo-400">{TRADE_LABELS[item.trade]}</span>
              {verified && <VerifiedJobBadge />}
            </div>
            <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">{item.title}</h1>
            <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-2">
              {details.map(({ icon: Icon, label }) => (
                <li key={label} className="inline-flex items-center gap-1.5 text-sm text-slate-600 dark:text-slate-300">
                  <Icon size={15} aria-hidden="true" className="text-slate-400" /> {label}
                </li>
              ))}
            </ul>
            {item.caption && <p className="mt-4 whitespace-pre-line text-[15px] leading-relaxed text-slate-700 dark:text-slate-300">{item.caption}</p>}
            {verified && (
              <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                Booked through KonnectS. The customer confirmed the job was done and approved these photos.
              </p>
            )}
          </div>

          {review && (
            <figure className={`${panel} p-4`}>
              <figcaption className="mb-2 flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <Stars rating={review.rating} />
                <span>{review.reviewerName || 'The customer'}, verified customer</span>
                {formatDate(review.createdAt) && <span className="text-xs font-normal text-slate-500 dark:text-slate-400">{formatDate(review.createdAt)}</span>}
              </figcaption>
              {review.comment && <blockquote className="whitespace-pre-line text-sm text-slate-700 dark:text-slate-300">“{review.comment}”</blockquote>}
            </figure>
          )}
        </div>

        <aside className="lg:sticky lg:top-24 lg:self-start">
          <div className={`${panel} space-y-4 p-4`}>
            <div className="flex items-center gap-3">
              <Avatar profile={worker} size={48} />
              <div className="min-w-0">
                <p className="truncate text-base font-bold text-slate-900 dark:text-white">{worker?.fullName ?? 'KonnectS worker'}</p>
                {worker?.workerType && <p className="truncate text-xs capitalize text-slate-500 dark:text-slate-400">{worker.workerType}</p>}
              </div>
            </div>
            {worker && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {worker.verified && <VerifiedTick />}
                <RatingLine profile={worker} />
                {worker.hourlyRate && <span className="text-xs text-slate-600 dark:text-slate-300">£{worker.hourlyRate}/hour</span>}
              </div>
            )}

            {isOwner ? (
              <div className="space-y-2">
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  {item.status === 'live' ? `This is your work. Customers near ${item.outcode} can see it.` : 'This is your work. It is not public.'}
                </p>
                <button type="button" onClick={() => navigate(showcasePath({ view: 'mine' }))} className={`${secondaryButton} w-full`}>Manage my portfolio</button>
              </div>
            ) : isCustomer && item.status === 'pending_consent' ? (
              <div className="space-y-2">
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  {workerName === 'this worker' ? 'Your worker' : workerName} would like to show these photos of your job. If you approve, anyone can see them with the area “{item.area}”, never your name or address.
                </p>
                <button type="button" disabled={deciding} onClick={() => void decide('approve')} className={`${primaryButton} w-full`}>Approve and publish</button>
                <button type="button" disabled={deciding} onClick={() => void decide('decline')} className={`${secondaryButton} w-full`}>Don't publish</button>
              </div>
            ) : isCustomer && item.status !== 'live' ? (
              <button type="button" onClick={() => navigate(showcasePath({ view: 'job-photos' }))} className={`${secondaryButton} w-full`}>Photos of my jobs</button>
            ) : (
              <div className="grid gap-2">
                <button type="button" onClick={() => onRequestQuote(item.workerId, item.id)} className={`${primaryButton} w-full`}>
                  <ClipboardList size={16} aria-hidden="true" /> Request a quote
                </button>
                <div className="grid grid-cols-3 gap-2">
                  <button type="button" onClick={() => onChat(item.workerId, worker?.fullName ?? 'Worker')} className={`${secondaryButton} !px-2`}>
                    <MessageCircle size={16} aria-hidden="true" /> Message
                  </button>
                  <button type="button" onClick={() => navigate(showcasePath({ view: 'worker', workerId: item.workerId }))} className={`${secondaryButton} !px-2`}>
                    <UserRound size={16} aria-hidden="true" /> Profile
                  </button>
                  <button
                    type="button"
                    onClick={() => void saved.toggle(item.workerId)}
                    aria-pressed={saved.isSaved(item.workerId)}
                    className={`${secondaryButton} !px-2`}
                  >
                    {saved.isSaved(item.workerId)
                      ? <><BookmarkCheck size={16} aria-hidden="true" className="text-indigo-600" /> Saved</>
                      : <><Bookmark size={16} aria-hidden="true" /> Save</>}
                  </button>
                </div>
                <p className="text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                  Photos are posted by {workerName}. Check their reviews and verification before you hire.
                </p>
                {isCustomer && (
                  <button type="button" disabled={deciding} onClick={() => void decide('remove')} className="mt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 hover:underline cursor-pointer disabled:opacity-50 dark:text-rose-400">
                    <Trash2 size={13} aria-hidden="true" /> This is my job: remove these photos
                  </button>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
