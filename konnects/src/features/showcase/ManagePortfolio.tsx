import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { BriefcaseBusiness, ImagePlus, Pencil, Trash2 } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { profilePath, showcasePath } from '../../routes';
import { useToast, type ToastApi } from '../profile/useToast';
import { AddWorkSheet } from './AddWorkSheet';
import { ItemCard } from './ItemCard';
import { MAX_LIVE_ITEMS_PER_WORKER, statusNote, type PortfolioItem } from './model';
import { useAsyncResource } from './useAsyncResource';
import { deletePortfolioItem, friendlyError, friendlyLoadError, listMyItems } from './portfolioService';
import { CardSkeleton, EmptyState, ErrorPanel, gridClass, primaryButton, secondaryButton } from './ui';

interface Props {
  /** Pass the page's toast; without one the component shows its own. */
  toast?: ToastApi;
}

/** The signed-in worker's own portfolio: add, edit and delete work. Used on /showcase/mine and in the worker dashboard. */
export function ManagePortfolio({ toast: pageToast }: Props) {
  const ownToast = useToast();
  const toast = pageToast ?? ownToast.toast;
  const navigate = useNavigate();
  const { user, profile, isGuest, requireAccount, requireWorkerMode } = useAuth();
  const uid = user && !user.isAnonymous ? user.uid : null;
  const { data, error: loadError, reload, mutate } = useAsyncResource(uid, () => listMyItems(uid as string));
  useEffect(() => { if (loadError) console.error('[showcase] my portfolio failed', loadError); }, [loadError]);
  const items: PortfolioItem[] | null = data ?? null;
  const error = loadError ? friendlyLoadError(loadError, "We couldn't load your portfolio. Please try again.") : null;
  const [sheet, setSheet] = useState<{ editing: PortfolioItem | null } | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  if (isGuest || !uid) {
    return (
      <EmptyState icon={<BriefcaseBusiness size={22} />} title="Sign in to build your portfolio">
        <p>Show customers near you the work you have done.</p>
        <button type="button" onClick={() => requireAccount()} className={`${primaryButton} mt-4`}>Sign in</button>
      </EmptyState>
    );
  }

  if (!profile?.isWorker) {
    return (
      <EmptyState icon={<BriefcaseBusiness size={22} />} title="Set up your worker profile first">
        <p>Portfolios are for workers. Set up your worker profile, then post photos of your jobs.</p>
        <button type="button" onClick={() => navigate(profilePath('worker_setup'))} className={`${primaryButton} mt-4`}>Set up worker profile</button>
      </EmptyState>
    );
  }

  // Items the customer declined or removed are only notes now: they don't count.
  const isNote = (i: PortfolioItem) => i.status === 'declined_by_customer' || i.status === 'removed_by_customer';
  const counted = (items ?? []).filter((i) => !isNote(i)).length;
  const atLimit = counted >= MAX_LIVE_ITEMS_PER_WORKER;
  // The customer approved what they saw, so an approved KonnectS job can no longer be edited.
  const canEdit = (i: PortfolioItem) => i.status === 'pending_consent' || (i.status === 'live' && i.bookingId === null);
  const openAdd = () => {
    if (atLimit) {
      toast.info(`You can have up to ${MAX_LIVE_ITEMS_PER_WORKER} jobs in your portfolio. Delete an older one to add more.`);
      return;
    }
    if (requireWorkerMode('post')) setSheet({ editing: null });
  };
  const openEdit = (item: PortfolioItem) => {
    if (requireWorkerMode('post')) setSheet({ editing: item });
  };

  const remove = async (item: PortfolioItem) => {
    setDeletingId(item.id);
    try {
      await deletePortfolioItem(item);
      mutate((cur) => cur.filter((i) => i.id !== item.id));
      toast.success(isNote(item) ? 'Note cleared.' : 'Removed from your portfolio.');
    } catch (err) {
      console.error('[showcase] delete failed', err);
      toast.error(friendlyError(err, 'Could not delete that. Please try again.'));
    } finally {
      setDeletingId(null);
      setConfirmingId(null);
    }
  };

  return (
    <div>
      {!pageToast && ownToast.ToastHost}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {items === null ? ' ' : `${counted} of ${MAX_LIVE_ITEMS_PER_WORKER} jobs. Customers nearby see them in Local work.`}
        </p>
        <div className="flex gap-2">
          <button type="button" onClick={() => navigate(showcasePath({ view: 'worker', workerId: uid }))} className={secondaryButton}>
            View as customer
          </button>
          <button type="button" onClick={openAdd} disabled={items === null} className={primaryButton}>
            <ImagePlus size={16} aria-hidden="true" /> Add work
          </button>
        </div>
      </div>

      {!profile.isWorkerMode && (
        <p className="mb-4 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          Switch to worker mode to add or edit work.
        </p>
      )}

      {error ? (
        <ErrorPanel message={error} onRetry={reload} />
      ) : items === null ? (
        <div className={gridClass} aria-busy="true">{Array.from({ length: 4 }, (_, i) => <CardSkeleton key={i} />)}</div>
      ) : items.length === 0 ? (
        <EmptyState icon={<ImagePlus size={22} />} title="Post your first job">
          <p>Photos of finished work, or a before and after, help customers choose you. Jobs with clear photos get more messages.</p>
          <button type="button" onClick={openAdd} className={`${primaryButton} mt-4`}>Add work</button>
        </EmptyState>
      ) : (
        <ul className={gridClass}>
          {items.map((item) => (
            <li key={item.id} className="flex flex-col gap-2">
              <ItemCard item={item} worker={null} showWorker={false} note={statusNote(item, 'worker')} onOpen={() => navigate(showcasePath({ view: 'item', itemId: item.id }))} />
              {confirmingId === item.id ? (
                <div className="flex gap-2" role="group" aria-label={`Delete ${item.title}?`}>
                  <button type="button" onClick={() => setConfirmingId(null)} disabled={deletingId === item.id} className={`${secondaryButton} flex-1 !min-h-9 !px-2 text-xs`}>Keep</button>
                  <button
                    type="button"
                    onClick={() => void remove(item)}
                    disabled={deletingId === item.id}
                    className="inline-flex min-h-9 flex-1 items-center justify-center rounded-xl bg-rose-600 px-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                  >
                    {deletingId === item.id ? 'Deleting…' : 'Delete'}
                  </button>
                </div>
              ) : isNote(item) ? (
                <button type="button" onClick={() => void remove(item)} disabled={deletingId === item.id} className={`${secondaryButton} !min-h-9 !px-2 text-xs`} aria-label={`Clear the note about ${item.title}`}>
                  <Trash2 size={14} aria-hidden="true" /> Clear note
                </button>
              ) : (
                <div className="flex gap-2">
                  {canEdit(item) && (
                    <button type="button" onClick={() => openEdit(item)} className={`${secondaryButton} flex-1 !min-h-9 !px-2 text-xs`}>
                      <Pencil size={14} aria-hidden="true" /> Edit
                    </button>
                  )}
                  <button type="button" onClick={() => setConfirmingId(item.id)} className={`${secondaryButton} flex-1 !min-h-9 !px-2 text-xs`} aria-label={`Delete ${item.title}`}>
                    <Trash2 size={14} aria-hidden="true" /> Delete
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {sheet && (
        <AddWorkSheet
          editing={sheet.editing}
          onClose={() => setSheet(null)}
          onSaved={(message) => {
            setSheet(null);
            toast.success(message);
            reload();
          }}
        />
      )}
    </div>
  );
}
