import { useLocation, useNavigate } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { parseShowcasePath, showcasePath } from '../../routes';
import { useVoiceAction } from '../../voice/voiceActions';
import { useToast } from '../profile/useToast';
import { BrowseScreen } from './BrowseScreen';
import { ItemDetailScreen } from './ItemDetailScreen';
import { ManagePortfolio } from './ManagePortfolio';
import { SavedScreen } from './SavedScreen';
import { WorkerScreen } from './WorkerScreen';
import { useSavedWorkers } from './useSavedWorkers';
import { pageClass } from './ui';

interface Props {
  onChat: (workerId: string, name: string) => void;
}

/**
 * The Showcase tab: a portfolio of real work that helps customers choose a
 * local worker (docs/SHOWCASE_SPEC.md). The URL decides the screen; see
 * parseShowcasePath in routes.ts.
 */
export function ShowcaseView({ onChat }: Props) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { toast, ToastHost } = useToast();
  const saved = useSavedWorkers(toast.error);
  const route = parseShowcasePath(pathname) ?? { view: 'browse' as const };

  // "Post a job photo" by voice opens the worker's own portfolio.
  useVoiceAction((action) => {
    if (action.type !== 'post') return false;
    navigate(showcasePath({ view: 'mine' }));
    return true;
  });

  let screen;
  switch (route.view) {
    case 'item':
      screen = <ItemDetailScreen key={route.itemId} itemId={route.itemId} saved={saved} onChat={onChat} />;
      break;
    case 'worker':
      screen = <WorkerScreen key={route.workerId} workerId={route.workerId} saved={saved} onChat={onChat} />;
      break;
    case 'saved':
      screen = <SavedScreen saved={saved} onChat={onChat} />;
      break;
    case 'mine':
      screen = (
        <div className={pageClass}>
          <button
            type="button"
            onClick={() => navigate(showcasePath({ view: 'browse' }))}
            className="mb-4 inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-slate-900 cursor-pointer dark:text-slate-300 dark:hover:text-white"
          >
            <ArrowLeft size={16} aria-hidden="true" /> Local work
          </button>
          <h1 className="mb-1 text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">My portfolio</h1>
          <ManagePortfolio toast={toast} />
        </div>
      );
      break;
    default:
      screen = <BrowseScreen />;
  }

  return (
    <>
      {ToastHost}
      {screen}
    </>
  );
}
