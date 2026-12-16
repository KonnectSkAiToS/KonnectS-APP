import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Loader2, Star, X } from 'lucide-react';
import { FirebaseError } from 'firebase/app';
import { useAuth } from '../../contexts/AuthContext';
import { Field } from '../showcase/Field';
import { friendlyError } from '../showcase/portfolioService';
import { inputClass, primaryButton, secondaryButton } from '../showcase/ui';
import { REVIEW_COMMENT_MAX, reviewerFirstName, validateReview, type Job } from './model';
import { createJobReview } from './jobService';

interface Props {
  job: Pick<Job, 'id' | 'workerId' | 'serviceType'>;
  workerName: string;
  onClose: () => void;
  onDone: () => void;
}

const RATING_WORDS = ['', 'Poor', 'Not great', 'OK', 'Good', 'Excellent'];

/** The one review a customer can leave for a job they confirmed was done. */
export function ReviewSheet({ job, workerName, onClose, onDone }: Props) {
  const { user, profile } = useAuth();
  const commentId = useId();
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const firstStar = useRef<HTMLButtonElement>(null);
  const name = reviewerFirstName(profile);

  useEffect(() => { firstStar.current?.focus(); }, []);

  const requestClose = () => {
    if (submitting) return;
    if ((rating > 0 || comment.trim()) && !window.confirm('Discard your review?')) return;
    onClose();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') requestClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || !user || user.isAnonymous) return;
    const problem = validateReview({ rating, comment });
    setError(problem);
    if (problem) return;
    setSubmitting(true);
    try {
      await createJobReview(job, user.uid, { rating, comment }, name);
      onDone();
    } catch (err) {
      console.error('[jobs] review failed', err);
      // The review ID is the booking ID, so a second review is refused as a permission error.
      setError(err instanceof FirebaseError && err.code === 'permission-denied'
        ? "This review couldn't be saved. You may have reviewed this job already."
        : friendlyError(err, 'Could not save your review. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  const shown = hover || rating;

  return (
    <div className="fixed inset-0 z-[200] flex items-end justify-center bg-slate-950/50 backdrop-blur-sm sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) requestClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="review-title" className="flex max-h-[92dvh] w-full max-w-md flex-col rounded-t-3xl bg-white shadow-2xl dark:bg-slate-900 sm:rounded-3xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <div className="min-w-0">
            <h2 id="review-title" className="truncate text-lg font-extrabold text-slate-900 dark:text-white">Review {workerName}</h2>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">{job.serviceType}</p>
          </div>
          <button type="button" onClick={requestClose} disabled={submitting} aria-label="Close" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 cursor-pointer dark:hover:bg-slate-800">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5">
            <fieldset>
              <legend className="mb-2 text-sm font-semibold text-slate-800 dark:text-slate-200">How did it go?</legend>
              <div className="flex items-center gap-1" onMouseLeave={() => setHover(0)}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    ref={n === 1 ? firstStar : undefined}
                    type="button"
                    onClick={() => setRating(n)}
                    onMouseEnter={() => setHover(n)}
                    disabled={submitting}
                    aria-pressed={rating === n}
                    aria-label={`${n} ${n === 1 ? 'star' : 'stars'}, ${RATING_WORDS[n]}`}
                    className="rounded-lg p-1 cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600"
                  >
                    <Star size={32} aria-hidden="true" className={n <= shown ? 'fill-amber-400 text-amber-400' : 'text-slate-300 dark:text-slate-600'} />
                  </button>
                ))}
                <span className="ml-2 text-sm font-semibold text-slate-700 dark:text-slate-300" aria-live="polite">{RATING_WORDS[shown]}</span>
              </div>
            </fieldset>

            <Field label="Tell others about it (optional)" htmlFor={commentId} hint={`${comment.trim().length}/${REVIEW_COMMENT_MAX}`}>
              <textarea
                id={commentId}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                maxLength={REVIEW_COMMENT_MAX}
                rows={4}
                placeholder="Were they on time? How was the work? Would you hire them again?"
                disabled={submitting}
                className={`${inputClass} resize-y`}
              />
            </Field>

            <p className="text-xs text-slate-500 dark:text-slate-400">
              {name ? <>Shown with your first name, “{name}”.</> : 'Shown without your name.'} You can't edit a review after posting it. Don't include anything private, like your address.
            </p>
          </div>

          <div className="space-y-2 border-t border-slate-100 px-5 py-4 dark:border-slate-800">
            {error && <p role="alert" className="text-sm font-semibold text-rose-600 dark:text-rose-400">{error}</p>}
            <div className="flex gap-2">
              <button type="button" onClick={requestClose} disabled={submitting} className={`${secondaryButton} flex-1`}>Cancel</button>
              <button type="submit" disabled={submitting} className={`${primaryButton} flex-[2]`}>
                {submitting ? <><Loader2 size={16} className="animate-spin" aria-hidden="true" /> Posting…</> : 'Post review'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
