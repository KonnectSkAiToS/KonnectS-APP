import { useNavigate } from 'react-router';
import { ArrowLeft, Bookmark, MessageCircle, Trash2 } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { showcasePath } from '../../routes';
import { useBack } from './helpers';
import { useProfiles } from './useProfiles';
import type { useSavedWorkers } from './useSavedWorkers';
import { Avatar, EmptyState, pageClass, panel, primaryButton, RatingLine, secondaryButton, VerifiedTick } from './ui';

interface Props {
  saved: ReturnType<typeof useSavedWorkers>;
  onChat: (workerId: string, name: string) => void;
}

export function SavedScreen({ saved, onChat }: Props) {
  const navigate = useNavigate();
  const back = useBack();
  const { isGuest, requireAccount } = useAuth();
  const { profiles, loading } = useProfiles(saved.savedIds);

  return (
    <div className={pageClass}>
      <button type="button" onClick={back} className="mb-4 inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-slate-900 cursor-pointer dark:text-slate-300 dark:hover:text-white">
        <ArrowLeft size={16} aria-hidden="true" /> Back
      </button>
      <h1 className="mb-1 text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">Saved workers</h1>
      <p className="mb-5 text-sm text-slate-600 dark:text-slate-400">Workers you saved to compare. Only you can see this list.</p>

      {isGuest ? (
        <EmptyState icon={<Bookmark size={22} />} title="Sign in to save workers">
          <p>Create a free account to keep a shortlist of workers you like.</p>
          <button type="button" onClick={() => requireAccount()} className={`${primaryButton} mt-4`}>Sign in</button>
        </EmptyState>
      ) : saved.loading || (loading && saved.savedIds.length > 0 && profiles.size === 0) ? (
        <div className="space-y-3" aria-busy="true">
          {[0, 1, 2].map((i) => <div key={i} className={`${panel} h-20 animate-pulse`} />)}
        </div>
      ) : saved.savedIds.length === 0 ? (
        <EmptyState icon={<Bookmark size={22} />} title="No saved workers yet">
          <p>Tap Save on a worker's profile or work to add them here.</p>
          <button type="button" onClick={() => navigate(showcasePath({ view: 'browse' }))} className={`${secondaryButton} mt-4`}>See local work</button>
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {saved.savedIds.map((id) => {
            const worker = profiles.get(id) ?? null;
            const name = worker?.fullName ?? 'KonnectS worker';
            return (
              <li key={id} className={`${panel} flex flex-wrap items-center gap-3 p-3`}>
                <button
                  type="button"
                  onClick={() => navigate(showcasePath({ view: 'worker', workerId: id }))}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                >
                  <Avatar profile={worker} size={44} />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-bold text-slate-900 dark:text-white">{name}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-2">
                      {worker?.verified && <VerifiedTick />}
                      {worker && <RatingLine profile={worker} />}
                    </span>
                  </span>
                </button>
                <div className="flex gap-2">
                  <button type="button" onClick={() => onChat(id, name)} className={secondaryButton} aria-label={`Message ${name}`}>
                    <MessageCircle size={16} aria-hidden="true" />
                  </button>
                  <button type="button" onClick={() => void saved.toggle(id)} className={secondaryButton} aria-label={`Remove ${name} from saved`}>
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
