import { useEffect, useMemo } from 'react';
import { fetchPublicProfiles, type PublicProfile } from '../profile/publicProfile';
import { useAsyncResource } from './useAsyncResource';

const EMPTY = new Map<string, PublicProfile | null>();

/** Public profiles for a list of uids. Missing or failed lookups map to null; the UI shows a neutral name. */
export function useProfiles(uids: string[]) {
  const key = useMemo(() => [...new Set(uids.filter(Boolean))].sort().join(','), [uids]);
  const { data, error, loading } = useAsyncResource(key || null, () => fetchPublicProfiles(key.split(',')));
  useEffect(() => { if (error) console.warn('[showcase] profiles failed to load', error); }, [error]);
  return { profiles: data ?? EMPTY, loading };
}
