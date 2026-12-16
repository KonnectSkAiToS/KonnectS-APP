import { useCallback, useEffect } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useAsyncResource } from './useAsyncResource';
import { friendlyError, listSavedWorkerIds, saveWorker, unsaveWorker } from './portfolioService';

const NONE: string[] = [];

/** The signed-in customer's saved workers, with optimistic save/unsave. Guests are asked to sign in. */
export function useSavedWorkers(onError: (message: string) => void) {
  const { user, requireAccount } = useAuth();
  const uid = user && !user.isAnonymous ? user.uid : null;
  const { data, error, loading, mutate } = useAsyncResource(uid, () => listSavedWorkerIds(uid as string));
  const ids = data ?? NONE;
  useEffect(() => { if (error) console.warn('[showcase] saved workers failed to load', error); }, [error]);

  const isSaved = useCallback((workerId: string) => ids.includes(workerId), [ids]);

  const toggle = useCallback(async (workerId: string) => {
    if (!uid) {
      requireAccount();
      return;
    }
    if (workerId === uid) return;
    const wasSaved = ids.includes(workerId);
    const without = (cur: string[]) => cur.filter((id) => id !== workerId);
    mutate((cur) => (wasSaved ? without(cur) : [workerId, ...without(cur)]));
    try {
      if (wasSaved) await unsaveWorker(uid, workerId);
      else await saveWorker(uid, workerId);
    } catch (err) {
      mutate((cur) => (wasSaved ? [workerId, ...without(cur)] : without(cur)));
      onError(friendlyError(err, wasSaved ? 'Could not remove that worker.' : 'Could not save that worker.'));
    }
  }, [uid, ids, mutate, requireAccount, onError]);

  return { savedIds: ids, isSaved, toggle, loading };
}
