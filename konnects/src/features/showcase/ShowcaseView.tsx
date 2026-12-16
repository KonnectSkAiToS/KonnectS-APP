import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { parseShowcasePath, showcasePath } from '../../routes';
import { useVoiceAction } from '../../voice/voiceActions';
import { payloadString } from '../auth/pendingIntent';
import { useResumeIntent } from '../auth/useResumeIntent';
import { useToast } from '../profile/useToast';
import { MyQuoteRequestsScreen } from '../quotes/MyQuoteRequestsScreen';
import { RequestQuoteSheet } from '../quotes/RequestQuoteSheet';
import { timeLeftLabel } from '../quotes/model';
import { findWaitingRequest } from '../quotes/quoteService';
import { BrowseScreen } from './BrowseScreen';
import { ItemDetailScreen } from './ItemDetailScreen';
import { JobPhotosScreen } from './JobPhotosScreen';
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
  const { user, requireUserMode } = useAuth();
  const { toast, ToastHost } = useToast();
  const saved = useSavedWorkers(toast.error);
  const route = parseShowcasePath(pathname) ?? { view: 'browse' as const };
  const [quoteTarget, setQuoteTarget] = useState<{ workerId: string; itemId: string | null } | null>(null);

  // "Post a job photo" by voice opens the worker's own portfolio.
  useVoiceAction((action) => {
    if (action.type !== 'post') return false;
    navigate(showcasePath({ view: 'mine' }));
    return true;
  });

  /** "Request a quote": needs an account in customer mode, and one open request per worker at a time. */
  const requestQuote = async (workerId: string, itemId: string | null) => {
    if (user && !user.isAnonymous && user.uid === workerId) return;
    const intent = { kind: 'quote-request' as const, tab: 'showcase' as const, payload: { workerId, itemId } };
    if (!requireUserMode('book', intent)) return;
    if (!user) return;
    try {
      const waiting = await findWaitingRequest(user.uid, workerId);
      if (waiting) {
        toast.info(`You already asked for a quote. They have ${timeLeftLabel(waiting.expiresAt, new Date()).replace(' left', '')} to reply.`);
        navigate(showcasePath({ view: 'requests' }));
        return;
      }
    } catch (err) {
      // Not being able to check is no reason to block the request; the worker can still decline a duplicate.
      console.warn('[quotes] duplicate check failed', err);
    }
    setQuoteTarget({ workerId, itemId });
  };

  // A guest who tapped "Request a quote" and then signed up continues here.
  useResumeIntent('quote-request', (payload) => {
    const workerId = payloadString(payload, 'workerId');
    if (!workerId) return;
    void requestQuote(workerId, payloadString(payload, 'itemId') || null);
  });

  let screen;
  switch (route.view) {
    case 'item':
      screen = <ItemDetailScreen key={route.itemId} itemId={route.itemId} saved={saved} toast={toast} onChat={onChat} onRequestQuote={requestQuote} />;
      break;
    case 'worker':
      screen = <WorkerScreen key={route.workerId} workerId={route.workerId} saved={saved} onChat={onChat} onRequestQuote={requestQuote} />;
      break;
    case 'saved':
      screen = <SavedScreen saved={saved} onChat={onChat} />;
      break;
    case 'requests':
      screen = <MyQuoteRequestsScreen toast={toast} onChat={onChat} />;
      break;
    case 'job-photos':
      screen = <JobPhotosScreen toast={toast} />;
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
      {quoteTarget && (
        <RequestQuoteSheet
          workerId={quoteTarget.workerId}
          itemId={quoteTarget.itemId}
          onClose={() => setQuoteTarget(null)}
          onSent={(name) => {
            setQuoteTarget(null);
            toast.success(`Request sent to ${name}. You'll see their reply in My quote requests.`);
            navigate(showcasePath({ view: 'requests' }));
          }}
        />
      )}
    </>
  );
}
