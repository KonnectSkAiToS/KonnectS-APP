import React, { useState, useEffect, useCallback } from 'react';
import { Star, Shield, Check, MessageSquare, Award, ArrowRight, User } from 'lucide-react';
import { collection, query, where, getDocs, addDoc, serverTimestamp, orderBy } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { reviewerFirstName } from '../features/jobs/model';
import { motion, AnimatePresence } from 'framer-motion';

export interface Review {
  id?: string;
  providerId?: string;
  /** Set on worker reviews written after a completed KonnectS job (the only kind accepted now). */
  bookingId?: string;
  reviewerName?: string;
  rating: number;
  comment: string;
  createdAt?: any;
}



interface TestimonialsProps {
  providerId?: string;
  providerName?: string;
  productId?: string;
  productName?: string;
  onReviewAdded?: () => void;
}

export function Testimonials({ providerId, providerName, productId, productName, onReviewAdded }: TestimonialsProps) {
  const { user, profile, requireAccount } = useAuth();
  // Worker reviews can only be written by the customer of a completed job (from Home or
  // My quote requests), so for a worker this list is read-only.
  const canWrite = Boolean(productId);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [loading, setLoading] = useState(true);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [hoverRating, setHoverRating] = useState<number | null>(null);

  const displayTargetName = providerName || productName || 'Item';

  const fetchReviews = useCallback(async () => {
    setLoading(true);
    try {
      let q;
      if (productId) {
        q = query(
          collection(db, 'reviews'),
          where('productId', '==', productId),
          orderBy('createdAt', 'desc')
        );
      } else {
        q = query(
          collection(db, 'reviews'),
          where('providerId', '==', providerId || 'spro-general'),
          orderBy('createdAt', 'desc')
        );
      }
      const snap = await getDocs(q);
      const docs = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) } as Review));
      
      setReviews(docs);
    } catch (err) {
      console.warn('Reviews fetch failed or rules pending.', err);
      setReviews([]);
    } finally {
      setLoading(false);
    }
  }, [providerId, productId]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) fetchReviews();
    });
    return () => {
      active = false;
    };
  }, [fetchReviews]);

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !requireAccount() || !user || user.isAnonymous) return;
    if (!comment.trim()) return;

    setSubmitting(true);
    try {
      const name = reviewerFirstName(profile);
      await addDoc(collection(db, 'reviews'), {
        userId: user.uid,
        productId,
        rating,
        comment: comment.trim(),
        ...(name ? { reviewerName: name } : {}),
        createdAt: serverTimestamp(),
      });

      setComment('');
      setRating(5);
      
      // Trigger refresh
      await fetchReviews();
      
      if (onReviewAdded) {
        onReviewAdded();
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'reviews');
    } finally {
      setSubmitting(false);
    }
  };

  // Speak review confirmation using Web Speech API
  const speakReviewConfirmation = () => {
    const synth = window.speechSynthesis;
    if (synth) {
      const text = `Thank you for posting your review for ${displayTargetName}! Your verified feedback has been published.`;
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 1.05;
      utterance.pitch = 1.0;
      synth.speak(utterance);
    }
  };

  const averageRating = reviews.length > 0
    ? (reviews.reduce((acc, r) => acc + r.rating, 0) / reviews.length).toFixed(1)
    : '–';

  return (
    <div className="space-y-6 pt-5 mt-6 border-t border-slate-100">
      <div className="flex justify-between items-center">
        <div>
          <h4 className="text-xs font-black text-slate-900 uppercase tracking-widest flex items-center space-x-1.5">
            <Award size={14} className="text-indigo-600" />
            <span>Reviews</span>
          </h4>
          <p className="text-[10px] text-slate-400 font-bold uppercase mt-1 leading-none">Trust-score for {displayTargetName}</p>
        </div>
        <div className="flex items-center space-x-1.5 bg-amber-50/70 border border-amber-100 px-2.5 py-1 rounded-xl">
          <Star size={12} className="text-amber-500 fill-amber-500" />
          <span className="text-xs font-black text-amber-700">{averageRating} ({reviews.length})</span>
        </div>
      </div>

      {loading ? (
        <div className="py-4 flex justify-center">
          <span className="text-[10px] uppercase font-black text-slate-400 tracking-widest animate-pulse">Retrieving Credentials...</span>
        </div>
      ) : reviews.length === 0 ? (
        <div className="p-5 text-center bg-slate-50 border border-transparent rounded-2xl">
          <p className="text-[10px] text-slate-450 font-bold uppercase tracking-wider">No customer feedback posted yet.</p>
          <p className="text-[9px] text-slate-400 mt-0.5 font-medium">
            {canWrite ? 'Be the first to review it.' : 'Reviews come from customers who finished a job through KonnectS.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3 max-h-[250px] overflow-y-auto no-scrollbar pr-1">
          {reviews.map((rev, idx) => (
            <div key={idx} className="p-4 bg-slate-50 border border-slate-100 rounded-2xl space-y-1">
              <div className="flex justify-between items-center">
                <div className="flex items-center space-x-1.5">
                  <div className="w-5 h-5 rounded-full bg-slate-200 flex items-center justify-center text-slate-500 text-[9px] font-black uppercase">
                    {(rev.reviewerName || 'C').charAt(0)}
                  </div>
                  <span className="text-[11px] font-black text-slate-800">{rev.reviewerName || 'Customer'}</span>
                  {rev.bookingId && (
                    <span className="inline-flex items-center text-[7px] font-black uppercase tracking-wider px-1 py-0.5 rounded bg-emerald-50 text-emerald-600 border border-emerald-100">
                      <Check size={8} className="mr-0.5 stroke-[3]" /> Verified job
                    </span>
                  )}
                </div>
                <div className="flex items-center space-x-0.5">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Star 
                      key={i} 
                      size={10} 
                      className={i < rev.rating ? 'text-amber-500 fill-amber-500' : 'text-slate-200'} 
                    />
                  ))}
                </div>
              </div>
              <p className="text-[11px] text-slate-600 font-medium leading-relaxed italic">
                "{rev.comment}"
              </p>
            </div>
          ))}
        </div>
      )}

      {!canWrite && (
        <p className="text-[10px] text-slate-500 font-medium">
          Hired them through KonnectS? Once you confirm the job is done, you can review them from Home.
        </p>
      )}

      {/* Add new review form (products only) */}
      {canWrite && <form onSubmit={(e) => { handleSubmitReview(e); speakReviewConfirmation(); }} className="p-4 bg-indigo-50/30 border border-indigo-150/45 rounded-2xl space-y-3.5">
        <span className="text-[9px] font-black uppercase tracking-widest text-indigo-650 block">Share a Verified Recommendation</span>
        
        {/* Star Selection */}
        <div className="flex items-center space-x-1.5">
          <span className="text-[10px] font-bold text-slate-500 uppercase">Your Rating:</span>
          <div className="flex items-center space-x-1">
            {Array.from({ length: 5 }).map((_, i) => {
              const currentStar = i + 1;
              const fill = (hoverRating !== null ? currentStar <= hoverRating : currentStar <= rating);
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => setRating(currentStar)}
                  onMouseEnter={() => setHoverRating(currentStar)}
                  onMouseLeave={() => setHoverRating(null)}
                  className="p-0.5 hover:scale-110 active:scale-95 transition-transform border-none bg-transparent cursor-pointer"
                >
                  <Star 
                    size={18} 
                    className={fill ? 'text-amber-500 fill-amber-500' : 'text-slate-300'} 
                  />
                </button>
              );
            })}
          </div>
        </div>

        {/* Input comment */}
        <div className="relative">
          <input
            type="text"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Write comments about your experience..."
            className="w-full pl-4 pr-12 py-2.5 bg-white rounded-xl border border-slate-150 text-xs font-bold text-slate-700 outline-none focus:ring-1 focus:ring-indigo-600"
          />
          <button
            type="submit"
            disabled={submitting || !comment.trim()}
            className="absolute right-1.5 top-1.5 p-1 bg-indigo-650 disabled:opacity-40 text-white rounded-lg hover:bg-slate-900 active:scale-95 transition-all border-none"
          >
            <ArrowRight size={14} />
          </button>
        </div>
      </form>}
    </div>
  );
}
