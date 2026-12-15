/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import { collection, query, where, orderBy, onSnapshot, limit, doc, getDoc, getDocs, setDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { ChatMessage } from '../types';
import { sendMessageSafely, containsContactDetails, CONTACT_POLICY_MESSAGE, MAX_CHAT_MESSAGE_LENGTH, isUnreadFor, chatRoleLabel, chatModeLabel, chatDisplayName, chatTickState, chatTickLabel, formatUnreadBadge, setTyping, clearTyping, isTypingActive, presenceState, presenceLabel, blockUser, unblockUser, reportUser, setChatMuted, unreadTotalExcludingMuted, typingDocId, directRoomId, TYPING_WRITE_THROTTLE_MS, REPORT_REASONS, type ReportReason } from '../services/chatService';
import { getQuickReplies } from '../services/geminiService';
import { haptics } from '../utils/haptics';
import { motion, AnimatePresence } from 'framer-motion';
import { Send, ArrowLeft, ShieldCheck, User, X, Sparkles, Scale, AlertTriangle, Percent, ShieldAlert, Volume2, VolumeX, Users, MessageSquare, Compass, Shield, Upload, Video, Image, FileText, CheckCircle2, MoreVertical, BellOff, Ban, Flag } from 'lucide-react';

interface ChatViewProps {
  recipientId: string | null;
  recipientName: string;
  onBack: () => void;
}

const COMMUNITY_ROOMS = [
  { id: 'comm-1', name: '🏫 Shoreditch Tool & Eq Share', desc: '0.2 mi • Coordinate ladders, drills, lawnmowers', icon: '🔧', color: 'bg-emerald-550 text-emerald-600' },
  { id: 'comm-2', name: '🌳 Hoxton Community Aid', desc: '0.5 mi • Coordinate grocery runs & neighbor aid', icon: '🤝', color: 'bg-indigo-550 text-indigo-600' },
  { id: 'comm-3', name: '🏥 Hackney Health & Support', desc: '0.8 mi • Support, checkups & medicine exchange', icon: '🩺', color: 'bg-rose-550 text-rose-600' }
];


export function ChatView({ recipientId, recipientName, onBack }: ChatViewProps) {
  const { user, profile, requireAccount } = useAuth() as any;
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversations, setConversations] = useState<any[]>([]);
  const [people, setPeople] = useState<any[]>([]);
  // Phase 2: real names/avatars/roles from public_profiles, keyed by uid,
  // and real unread counts derived from per-message readBy (no separate
  // conversation doc to diverge from the messages themselves).
  const [profilesById, setProfilesById] = useState<Record<string, any>>({});
  const [unreadByRoom, setUnreadByRoom] = useState<Record<string, number>>({});
  const markReadAttemptedRef = useRef<Set<string>>(new Set());
  // Phase 3: typing / presence / block / report / mute.
  const [presenceById, setPresenceById] = useState<Record<string, any>>({});
  const [mutedRooms, setMutedRooms] = useState<Set<string>>(new Set());
  const [blockedIds, setBlockedIds] = useState<Set<string>>(new Set());
  const [otherTyping, setOtherTyping] = useState(false);
  const [communityTypingNames, setCommunityTypingNames] = useState<string[]>([]);
  const [showThreadMenu, setShowThreadMenu] = useState(false);
  const [reportTarget, setReportTarget] = useState<{ uid: string; name: string; messageId?: string } | null>(null);
  const [reportReason, setReportReason] = useState<ReportReason>('spam');
  const [reportDetails, setReportDetails] = useState('');
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const lastTypingWriteRef = useRef(0);
  const typingRoomRef = useRef<{ roomId: string; isCommunity: boolean } | null>(null);
  const [view, setView] = useState<'list' | 'thread'>(recipientId ? 'thread' : 'list');
  const [activeRecipient, setActiveRecipient] = useState<any | null>(recipientId ? {id: recipientId, name: recipientName, isCommunity: false} : null);
  const [input, setInput] = useState('');
  // P0 chat fixes: latest-first pagination + optimistic send.
  // messageLimit/communityLimit grow when the user taps "Load older messages";
  // queries always fetch the newest page first, so new messages always show.
  const [messageLimit, setMessageLimit] = useState(50);
  const [communityLimit, setCommunityLimit] = useState(100);
  const [pendingMessages, setPendingMessages] = useState<Array<{
    id: string;
    roomKey: string;
    recipientId: string;
    isCommunity: boolean;
    text: string;
    status: 'sending' | 'failed';
  }>>([]);
  const [sendError, setSendError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const quickReplyForRef = useRef<string | null>(null);
  const [suggestedReplies, setSuggestedReplies] = useState<string[]>([]);
  const [isRepliesLoading, setIsRepliesLoading] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Community Chat variables
  const [listType, setListType] = useState<'direct' | 'community'>('direct');
  const [communityServerMessages, setCommunityServerMessages] = useState<any[]>([]);

  // Audio Playback states for Terms summary text conversion
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const audioUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  // Gemini state triggers
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [summaryResult, setSummaryResult] = useState<string | null>(null);
  const [showSummaryModal, setShowSummaryModal] = useState(false);

  // Dispute Triage state triggers
  const [showDisputeModal, setShowDisputeModal] = useState(false);
  const [isDisputing, setIsDisputing] = useState(false);
  // No hard-coded demo dispute: the form starts empty and the user writes
  // their own issue/statement. No transaction is linked from chat yet, so
  // none is invented here.
  const [selectedDisputeTx, setSelectedDisputeTx] = useState({
    id: '',
    serviceType: '',
    amount: 0,
    date: ''
  });
  const [disputeIssue, setDisputeIssue] = useState('');
  const [claimantMessage, setClaimantMessage] = useState('');
  const [disputeResult, setDisputeResult] = useState<any>(null);
  const [disputeError, setDisputeError] = useState<string | null>(null);

  // Evidence Locker states for autonomous AI dispute verification
  const [evidenceFiles, setEvidenceFiles] = useState<Array<{
    id: string;
    name: string;
    size: string;
    type: 'video' | 'photo';
    timestamp: string;
    status: 'analyzing' | 'verified' | 'failed';
    metadata: string[];
  }>>([]);
  const [isUploadingEvidence, setIsUploadingEvidence] = useState(false);

  // Toggle Speech summary output
  const handleToggleAudioSummary = () => {
    const synth = window.speechSynthesis;
    if (!synth) {
      alert("Speech synthesis is not supported on your device browser.");
      return;
    }

    if (isPlayingAudio) {
      synth.cancel();
      setIsPlayingAudio(false);
    } else {
      if (!summaryResult) return;
      haptics.beacon();
      synth.cancel();
      
      const cleanedText = summaryResult
        .replace(/•/g, '')
        .replace(/\*/g, '')
        .replace(/-/g, ' ');

      const utterance = new SpeechSynthesisUtterance(cleanedText);
      utterance.onend = () => {
        setIsPlayingAudio(false);
      };
      utterance.onerror = () => {
        setIsPlayingAudio(false);
      };
      audioUtteranceRef.current = utterance;
      setIsPlayingAudio(true);
      synth.speak(utterance);
    }
  };

  const handleTriageDispute = async () => {
    if (!disputeIssue.trim() || !claimantMessage.trim()) {
      setDisputeError('Please write the issue title and your statement first — nothing is pre-filled for you.');
      return;
    }
    haptics.beacon();
    setIsDisputing(true);
    setDisputeResult(null);
    setDisputeError(null);
    try {
      const chatHistory = messages.map(m => ({
        sender: m.senderId === user?.uid ? 'User' : recipientName || 'Counterparty',
        text: m.text
      }));
      const res = await fetch('/api/gemini/dispute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transaction: selectedDisputeTx,
          issue: disputeIssue,
          claimantMessage: claimantMessage,
          chatHistory: chatHistory,
          evidenceFiles: evidenceFiles
        })
      });
      if (!res.ok) throw new Error("Dispute service failed");
      const data = await res.json();
      setDisputeResult(data);
      haptics.success();
    } catch (err) {
      console.error("Failed to arbitrate dispute:", err);
      setDisputeError("We couldn't reach the dispute service, so no decision has been made and no money has moved. Please use Report a problem so KonnectS support can review your case.");
      haptics.error();
    } finally {
      setIsDisputing(false);
    }
  };

  const handleGenerateSummary = async () => {
    if (messages.length === 0) return;
    haptics.beacon();
    setIsSummarizing(true);
    setShowSummaryModal(true);
    setSummaryResult(null);
    try {
      const strippedConvo = messages.map(m => ({
        sender: m.senderId === user?.uid ? 'User' : recipientName || 'Counterparty',
        message: m.text
      }));
      const res = await fetch('/api/gemini/summarize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversation: strippedConvo })
      });
      if (!res.ok) throw new Error("Summary service failed");
      const data = await res.json();
      setSummaryResult(data.summary || "No clear summary could be extracted.");
      haptics.success();
    } catch (err) {
      console.error("Failed to generate summary:", err);
      setSummaryResult("• Failed to generate live summary. Please check your internet connection.");
      haptics.error();
    } finally {
      setIsSummarizing(false);
    }
  };

  // People directory (public_profiles): lets every role start a chat with
  // every other role, in every mode combination (Worker-Worker, User-User,
  // Worker-User): one account is both user and worker, so mode never gates
  // chat and nobody must switch mode to talk. Also mirror our own safe
  // profile (including current mode, display only) so others can find us.
  // Mirror and directory fetch are separate: a failed mirror write must
  // never block listing people to chat with, in either mode.
  useEffect(() => {
    if (!user?.uid) return;
    let cancelled = false;
    (async () => {
      if (profile?.username) {
        try {
          await setDoc(doc(db, 'public_profiles', user.uid), {
            uid: user.uid,
            username: profile.username,
            fullName: profile.fullName || profile.username,
            isWorker: Boolean(profile.isWorker),
            isWorkerMode: Boolean(profile.isWorkerMode),
            ...(profile.workerType ? { workerType: profile.workerType } : {}),
            rating: profile.rating || 0,
            reviewCount: profile.reviewCount || 0,
            verificationStatus: profile.verificationStatus || '',
            isPremiumWorker: Boolean(profile.isPremiumWorker),
            featured: Boolean(profile.featured),
            ...((profile.avatarUrl || profile.photoURL) ? { avatarUrl: profile.avatarUrl || profile.photoURL } : {}),
            updatedAt: serverTimestamp(),
          }, { merge: true });
        } catch (error) {
          console.warn('Public profile mirror failed (directory still loads)', error);
        }
      }
      try {
        const snap = await getDocs(query(collection(db, 'public_profiles'), limit(100)));
        if (!cancelled) {
          const all = snap.docs.map(d => ({ id: d.id, ...d.data() }));
          setPeople(all.filter((p: any) => p.id !== user.uid));
          setProfilesById(prev => {
            const next = { ...prev };
            all.forEach((p: any) => { next[p.id] = p; });
            return next;
          });
        }
      } catch (error) {
        console.warn('People directory fetch failed', error);
      }
    })();
    return () => { cancelled = true; };
  }, [user?.uid, profile?.username, profile?.fullName, profile?.isWorker, profile?.isWorkerMode, profile?.workerType, profile?.avatarUrl, profile?.photoURL]);

  // Fetch Conversations (Inbox)
  useEffect(() => {
    if (!user?.uid) return;
    const q = query(
      collection(db, 'chats'),
      where('participants', 'array-contains', user.uid),
      orderBy('timestamp', 'desc'),
      limit(100)
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const msgs = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as ChatMessage));
      const rooms: Record<string, any> = {};

      msgs.forEach(m => {
        if (!m.roomId || !Array.isArray(m.participants)) return;
        if (!rooms[m.roomId]) {
          const otherId = m.participants.find(p => p !== user.uid) || user.uid;
          rooms[m.roomId] = {
            roomId: m.roomId,
            lastMessage: m.text,
            timestamp: m.timestamp,
            otherId,
            unreadCount: 0
          };
        }
        if (isUnreadFor(m, user.uid)) rooms[m.roomId].unreadCount += 1;
      });

      setLoadError(null);
      setConversations(Object.values(rooms));
    }, (error) => {
      console.warn("Inbox fetch failed", error);
      setLoadError('Could not load your conversations. Check your connection and try again.');
    });

    return () => unsubscribe();
  }, [user?.uid]);

  // Real unread counts: latest 200 messages addressed to me, counted by
  // readBy. This stays correct even when I sent many recent messages
  // (which would push incoming ones out of the inbox window above).
  // Counts are exact within that 200-message window.
  useEffect(() => {
    if (!user?.uid) return;
    const q = query(
      collection(db, 'chats'),
      where('recipientId', '==', user.uid),
      orderBy('timestamp', 'desc'),
      limit(200)
    );
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const counts: Record<string, number> = {};
      snapshot.docs.forEach(d => {
        const m = d.data() as ChatMessage;
        if (m.roomId && isUnreadFor(m, user.uid)) {
          counts[m.roomId] = (counts[m.roomId] || 0) + 1;
        }
      });
      setUnreadByRoom(counts);
    }, (error) => {
      console.warn('Unread count fetch failed', error);
    });
    return () => unsubscribe();
  }, [user?.uid]);

  // Muted threads do not count towards the badge total (emphasis suppressed
  // for me only; the other person is unaffected).
  const totalUnread = unreadTotalExcludingMuted(unreadByRoom, mutedRooms);
  const profileFor = useCallback((uid?: string | null) => (uid ? profilesById[uid] : undefined), [profilesById]);

  // Fetch public_profiles for conversation partners / the open thread who
  // were not in the first 100 people, so inbox/thread show real names,
  // avatars and role labels instead of UID fragments.
  useEffect(() => {
    if (!user?.uid) return;
    const wanted = new Set<string>();
    conversations.forEach((c: any) => { if (c.otherId && !profilesById[c.otherId]) wanted.add(c.otherId); });
    if (activeRecipient?.id && !activeRecipient.isCommunity && !profilesById[activeRecipient.id]) {
      wanted.add(activeRecipient.id);
    }
    if (wanted.size === 0) return;
    let cancelled = false;
    (async () => {
      const fetched: Record<string, any> = {};
      await Promise.all([...wanted].map(async (uid) => {
        try {
          const snap = await getDoc(doc(db, 'public_profiles', uid));
          // Cache a miss too (empty object) so we do not refetch forever;
          // display falls back to 'KonnectS member'.
          fetched[uid] = snap.exists() ? { id: uid, ...snap.data() } : { id: uid };
        } catch {
          fetched[uid] = { id: uid };
        }
      }));
      if (!cancelled) setProfilesById(prev => ({ ...prev, ...fetched }));
    })();
    return () => { cancelled = true; };
  }, [user?.uid, conversations, activeRecipient?.id, activeRecipient?.isCommunity, profilesById]);

  // Mark incoming messages read when the thread is open. Status-only
  // update (readBy + readAt) enforced by firestore.rules; attempted IDs
  // are remembered so a failure does not loop on every snapshot.
  useEffect(() => {
    if (!user?.uid || view !== 'thread' || !activeRecipient || activeRecipient.isCommunity) return;
    const unread = messages.filter(m => isUnreadFor(m, user.uid) && m.id && !markReadAttemptedRef.current.has(m.id));
    if (unread.length === 0) return;
    unread.forEach(m => markReadAttemptedRef.current.add(m.id));
    (async () => {
      try {
        const batch = writeBatch(db);
        unread.forEach(m => {
          batch.update(doc(db, 'chats', m.id), {
            readBy: [m.senderId, user.uid],
            readAt: serverTimestamp(),
          });
        });
        await batch.commit();
      } catch (error) {
        console.warn('Marking chat as read failed', error);
      }
    })();
  }, [user?.uid, view, activeRecipient?.id, activeRecipient?.isCommunity, messages]);

  // --- Phase 3 effects -------------------------------------------------
  const activeRoomId = !user?.uid || !activeRecipient ? null
    : activeRecipient.isCommunity ? activeRecipient.id
    : directRoomId(user.uid, activeRecipient.id);
  const blockedByMe = Boolean(
    activeRecipient && !activeRecipient.isCommunity && blockedIds.has(activeRecipient.id),
  );

  // Presence for people directory / inbox / thread header (signed-in only,
  // same audience as public_profiles). Stale heartbeat = offline/last seen.
  useEffect(() => {
    if (!user?.uid) return;
    const q = query(collection(db, 'chat_presence'), limit(100));
    return onSnapshot(q, (snapshot) => {
      const map: Record<string, any> = {};
      snapshot.docs.forEach(d => { map[d.id] = d.data(); });
      setPresenceById(map);
    }, () => { /* presence is decoration; chat works without it */ });
  }, [user?.uid]);

  // My muted rooms + my blocked people (rules: only I can read these).
  useEffect(() => {
    if (!user?.uid) return;
    const unsubMutes = onSnapshot(
      query(collection(db, 'chat_mutes'), where('uid', '==', user.uid), limit(200)),
      (snapshot) => setMutedRooms(new Set(
        snapshot.docs.filter(d => d.data().muted).map(d => d.data().roomId),
      )),
      () => {},
    );
    const unsubBlocks = onSnapshot(
      query(collection(db, 'chat_blocks'), where('blockerId', '==', user.uid), limit(200)),
      (snapshot) => setBlockedIds(new Set(snapshot.docs.map(d => d.data().blockedId))),
      () => {},
    );
    return () => { unsubMutes(); unsubBlocks(); };
  }, [user?.uid]);

  // Typing indicator: direct = the other participant's doc only (rules
  // get-only for participants); community = room query. Expired docs are
  // ignored, so a crashed tab stops "typing" within ~5s on its own.
  useEffect(() => {
    setOtherTyping(false);
    setCommunityTypingNames([]);
    if (!user?.uid || view !== 'thread' || !activeRecipient || !activeRoomId) return;
    if (activeRecipient.isCommunity) {
      const q = query(
        collection(db, 'community_typing'),
        where('roomId', '==', activeRecipient.id),
        limit(50),
      );
      return onSnapshot(q, (snapshot) => {
        setCommunityTypingNames(snapshot.docs
          .map(d => d.data())
          .filter(t => isTypingActive(t, user.uid))
          .map(t => t.displayName || 'Someone'));
      }, () => {});
    }
    return onSnapshot(
      doc(db, 'chat_typing', typingDocId(activeRoomId, activeRecipient.id)),
      (snap) => setOtherTyping(snap.exists() && isTypingActive(snap.data(), user.uid)),
      () => setOtherTyping(false),
    );
  }, [user?.uid, view, activeRecipient?.id, activeRecipient?.isCommunity, activeRoomId]);

  // Clear my typing doc when leaving a thread / unmounting.
  useEffect(() => () => {
    const room = typingRoomRef.current;
    if (room && user?.uid) void clearTyping(user.uid, room.roomId, room.isCommunity);
    typingRoomRef.current = null;
  }, [user?.uid, activeRoomId]);

  const handleInputChange = (value: string) => {
    setInput(value);
    if (!user?.uid || !activeRecipient || !activeRoomId || blockedByMe) return;
    if (!value.trim()) {
      void clearTyping(user.uid, activeRoomId, Boolean(activeRecipient.isCommunity));
      typingRoomRef.current = null;
      return;
    }
    const now = Date.now();
    if (now - lastTypingWriteRef.current < TYPING_WRITE_THROTTLE_MS) return;
    lastTypingWriteRef.current = now;
    typingRoomRef.current = { roomId: activeRoomId, isCommunity: Boolean(activeRecipient.isCommunity) };
    void setTyping({
      uid: user.uid,
      roomId: activeRoomId,
      displayName: profile?.fullName || profile?.username || 'KonnectS member',
      ...(activeRecipient.isCommunity
        ? {}
        : { participants: [user.uid, activeRecipient.id] as [string, string] }),
    });
  };

  const toggleMute = async () => {
    if (!user?.uid || !activeRoomId) return;
    const muted = !mutedRooms.has(activeRoomId);
    setShowThreadMenu(false);
    if (await setChatMuted(user.uid, activeRoomId, muted)) {
      setActionMsg(muted ? 'Thread muted. Unread badges for it are toned down for you only.' : 'Thread unmuted.');
    } else setActionMsg('Could not update mute. Please try again.');
  };

  const toggleBlock = async () => {
    if (!user?.uid || !activeRecipient || activeRecipient.isCommunity) return;
    setShowThreadMenu(false);
    const name = chatDisplayName(profileFor(activeRecipient.id));
    if (blockedByMe) {
      if (await unblockUser(user.uid, activeRecipient.id)) {
        setActionMsg(`${name} unblocked. You can both message again.`);
      } else setActionMsg('Could not unblock. Please try again.');
    } else if (await blockUser(user.uid, activeRecipient.id)) {
      setActionMsg(`${name} blocked. Neither of you can send direct messages until you unblock.`);
    } else setActionMsg('Could not block. Please try again.');
  };

  const submitReport = async () => {
    if (!user?.uid || !reportTarget || !activeRoomId) return;
    const ok = await reportUser({
      reporterId: user.uid,
      reportedId: reportTarget.uid,
      roomId: activeRoomId,
      reason: reportReason,
      messageId: reportTarget.messageId,
      details: reportDetails,
    });
    setReportTarget(null);
    setReportDetails('');
    setActionMsg(ok
      ? 'Report sent. KonnectS support can review it; the other person is not told who reported them.'
      : 'Could not send the report. Please try again.');
  };

  const formatTime = useCallback((ts: any) => {
    if (!ts) return '';
    const date = ts.toDate ? ts.toDate() : new Date(ts);
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }, []);

  // Fetch specific thread
  useEffect(() => {
    let active = true;
    if (!user?.uid || !activeRecipient) {
      Promise.resolve().then(() => {
        if (active) setMessages([]);
      });
      return;
    }

    if (activeRecipient.isCommunity) {
      // Listen to community group chats
      const q = query(
        collection(db, 'community_chats'),
        where('roomId', '==', activeRecipient.id),
        orderBy('timestamp', 'desc'),
        limit(communityLimit)
      );

      const unsubscribe = onSnapshot(q, (snapshot) => {
        // Query is newest-first (so the latest messages always load);
        // reverse back to chronological order for display.
        const msgs = snapshot.docs.map(doc => ({
          id: doc.id,
          senderId: doc.data().senderId,
          senderName: doc.data().senderName || 'Neighbor',
          text: doc.data().text,
          timestamp: doc.data().timestamp,
          time: doc.data().timestamp ? formatTime(doc.data().timestamp) : 'Just Now'
        })).reverse();
        setCommunityServerMessages(msgs);
      }, (error) => {
        console.warn("Community chat fetch failed:", error);
        setLoadError('Could not load this community chat. Check your connection and try again.');
      });

      return () => {
        active = false;
        unsubscribe();
      };
    } else {
      const roomId = [user.uid, activeRecipient.id].sort().join('_');

      const q = query(
        collection(db, 'chats'),
        where('roomId', '==', roomId),
        where('participants', 'array-contains', user.uid),
        orderBy('timestamp', 'desc'),
        limit(messageLimit)
      );

      const unsubscribe = onSnapshot(q, (snapshot) => {
        const msgs = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as ChatMessage)).reverse();
        setMessages(msgs);
      }, (error) => {
        console.warn("Chat fetch failed", error);
        setLoadError('Could not load this chat. Check your connection and try again.');
      });

      return () => {
        active = false;
        unsubscribe();
      };
    }
  }, [user?.uid, activeRecipient?.id, activeRecipient?.isCommunity, formatTime, messageLimit, communityLimit]);

  useEffect(() => {
    // Generate suggested quick replies if the last message is from the other person
    let active = true;
    if (messages.length > 0) {
      const lastMsg = messages[messages.length - 1];
      const isFromMe = lastMsg.senderId === user?.uid;
      
      if (!isFromMe && lastMsg.text && quickReplyForRef.current !== lastMsg.id) {
        quickReplyForRef.current = lastMsg.id;
        Promise.resolve().then(() => {
          if (active) setIsRepliesLoading(true);
        });
        getQuickReplies(lastMsg.text)
          .then(replies => {
            if (active) {
              setSuggestedReplies(replies);
              setIsRepliesLoading(false);
            }
          })
          .catch(() => {
            if (active) {
              setSuggestedReplies([]);
              setIsRepliesLoading(false);
            }
          });
      } else {
        Promise.resolve().then(() => {
          if (active) setSuggestedReplies([]);
        });
      }
    } else {
      Promise.resolve().then(() => {
        if (active) setSuggestedReplies([]);
      });
    }
    return () => {
      active = false;
    };
  }, [messages, user?.uid]);

  useEffect(() => {
    if (scrollRef.current && view === 'thread') {
      scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    }
  }, [messages, communityServerMessages, pendingMessages, view]);

  const speakMessageSent = () => {
    const synth = window.speechSynthesis;
    if (synth) {
      const utterance = new SpeechSynthesisUtterance("Message sent");
      utterance.rate = 1.15;
      utterance.pitch = 1.0;
      synth.speak(utterance);
    }
  };

  const makeClientMessageId = () =>
    (typeof crypto !== 'undefined' && 'randomUUID' in crypto)
      ? crypto.randomUUID()
      : `msg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  const deliverPending = async (pending: { id: string; roomKey: string; recipientId: string; isCommunity: boolean; text: string }) => {
    if (!user?.uid) return;
    const isCommunity = pending.isCommunity;
    let success = false;
    try {
      if (isCommunity) {
        // Same instant contact-details policy as direct chat. The AI layer
        // is intentionally not run for community in this P0 (see PR notes).
        const safeText = containsContactDetails(pending.text) ? CONTACT_POLICY_MESSAGE : pending.text;
        const existing = await getDoc(doc(db, 'community_chats', pending.id)).catch(() => null);
        if (existing?.exists() && existing.data()?.senderId === user.uid) {
          success = true;
        } else await setDoc(doc(db, 'community_chats', pending.id), {
          roomId: pending.recipientId,
          senderId: user.uid,
          senderName: profile?.username || 'Neighbor',
          text: safeText,
          timestamp: serverTimestamp()
        });
        success = true;
      } else {
        success = await sendMessageSafely(user.uid, pending.recipientId, pending.text, pending.id);
      }
    } catch (err) {
      console.warn('Chat send failed:', err);
      success = false;
    }

    if (success) {
      haptics.success();
      speakMessageSent();
      setPendingMessages(prev => prev.filter(m => m.id !== pending.id));
    } else {
      // Keep the bubble visible as failed with a retry, instead of
      // pretending it sent (old community fallback) or silently losing it.
      setPendingMessages(prev => prev.map(m => m.id === pending.id ? { ...m, status: 'failed' as const } : m));
      setSendError('Message failed to send. Tap Retry on the message.');
    }
  };

  const handleSend = () => {
    if (!requireAccount()) return;
    const text = input.trim();
    if (!text || !user?.uid || !activeRecipient) return;
    if (blockedByMe) {
      setSendError('You blocked this person, so direct messages are paused. Unblock from the thread menu to message again.');
      return;
    }
    if (text.length > MAX_CHAT_MESSAGE_LENGTH) {
      setSendError(`Message is too long (${text.length}/${MAX_CHAT_MESSAGE_LENGTH} characters). Please shorten it.`);
      return;
    }

    // Instant send: clear the composer and show an optimistic bubble
    // immediately. The input is never blocked while the network/AI check
    // runs, so the user can keep typing or send the next message.
    const pending = {
      id: makeClientMessageId(),
      roomKey: activeRecipient.isCommunity
        ? `community:${activeRecipient.id}`
        : [user.uid, activeRecipient.id].sort().join('_'),
      recipientId: activeRecipient.id,
      isCommunity: Boolean(activeRecipient.isCommunity),
      text,
      status: 'sending' as const
    };
    setSendError(null);
    setInput('');
    // Sending clears my typing indicator immediately.
    if (activeRoomId) void clearTyping(user.uid, activeRoomId, Boolean(activeRecipient.isCommunity));
    typingRoomRef.current = null;
    setPendingMessages(prev => [...prev, pending]);
    void deliverPending(pending);
  };

  const retryPending = (id: string) => {
    const pending = pendingMessages.find(m => m.id === id);
    if (!pending) return;
    setSendError(null);
    setPendingMessages(prev => prev.map(m => m.id === id ? { ...m, status: 'sending' as const } : m));
    void deliverPending(pending);
  };

  const selectConversation = (id: string, name: string, isCommunity = false) => {
    setShowThreadMenu(false);
    setReportTarget(null);
    setActionMsg(null);
    setMessageLimit(50);
    setCommunityLimit(100);
    setSendError(null);
    setLoadError(null);
    setMessages([]);
    setCommunityServerMessages([]);
    setSuggestedReplies([]);
    quickReplyForRef.current = null;
    setActiveRecipient({ id, name, isCommunity });
    setView('thread');
  };

  if (view === 'list') {
    return (
      <div className="fixed inset-0 bg-bg z-[100] flex flex-col max-w-md md:max-w-2xl lg:max-w-3xl mx-auto shadow-2xl">
        <header className="p-6 bg-white border-b border-slate-100 flex items-center justify-between">
           <div>
             <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2">
               Inbox
               {totalUnread > 0 && (
                 <span className="min-w-[22px] h-[22px] px-1.5 inline-flex items-center justify-center bg-[#25D366] text-white text-[11px] font-black rounded-full" aria-label={`${totalUnread} unread messages`}>
                   {formatUnreadBadge(totalUnread)}
                 </span>
               )}
             </h1>
             <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mt-1">Direct & Group Conversations</p>
           </div>
           <button onClick={onBack} className="p-3 bg-slate-50 rounded-2xl border-none cursor-pointer">
             <X size={20} />
           </button>
        </header>

        {/* Tab switcher: Direct vs Community */}
        <div className="px-6 pb-2 pt-1 bg-white border-b border-slate-100 flex space-x-6">
          <button
            onClick={() => { haptics.light(); setListType('direct'); }}
            className={`pb-2.5 text-xs font-black uppercase tracking-wider border-b-2 transition-all cursor-pointer border-none bg-transparent ${listType === 'direct' ? 'text-slate-900 border-slate-900 font-extrabold' : 'text-slate-400 border-transparent font-medium'}`}
          >
            💬 Direct Messages
          </button>
          <button
            onClick={() => { haptics.light(); setListType('community'); }}
            className={`pb-2.5 text-xs font-black uppercase tracking-wider border-b-2 transition-all cursor-pointer border-none bg-transparent ${listType === 'community' ? 'text-slate-900 border-slate-900 font-extrabold' : 'text-slate-400 border-transparent font-medium'}`}
          >
            🏫 Local Channels
          </button>
        </div>

        <div className="flex-1 overflow-y-auto no-scrollbar p-4 space-y-3">
          {loadError && (
            <div className="px-4 py-2 bg-red-50 border border-red-100 rounded-2xl text-[11px] font-bold text-red-700">
              {loadError}
            </div>
          )}
          {listType === 'community' ? (
            COMMUNITY_ROOMS.map((room, i) => (
              <motion.button
                key={room.id}
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: i * 0.05 }}
                onClick={() => selectConversation(room.id, room.name, true)}
                className="w-full p-5 rounded-[40px] border text-left transition-all active:scale-[0.98] flex items-center space-x-4 bg-white border-slate-100 shadow-sm hover:border-slate-200 cursor-pointer"
              >
                <div className="w-14 h-14 rounded-2xl flex items-center justify-center bg-slate-50 text-2xl shrink-0">
                  {room.icon}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex justify-between items-center mb-1">
                    <h4 className="font-black text-sm text-slate-900 line-clamp-1">
                      {room.name}
                    </h4>
                    <span className="text-[8px] font-black uppercase tracking-wider text-indigo-500 bg-indigo-50 px-1.5 py-0.5 rounded-md">1-TAP JOIN</span>
                  </div>
                  <p className="text-xs text-slate-500 font-medium line-clamp-1">
                    {room.desc}
                  </p>
                </div>
              </motion.button>
            ))
          ) : (
            <>
            {people.length > 0 && (
              <div className="space-y-2">
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 px-1">Start a chat</p>
                <div className="flex flex-wrap gap-2">
                  {people.map((person: any) => (
                    <button
                      key={person.id}
                      type="button"
                      onClick={() => selectConversation(person.id, person.fullName || person.username || 'Member')}
                      className="pl-1.5 pr-3 py-1.5 bg-white border border-slate-200 rounded-full text-[11px] font-bold text-slate-700 active:scale-95 transition-all cursor-pointer inline-flex items-center gap-2"
                    >
                      <span className="w-6 h-6 rounded-full bg-slate-100 flex items-center justify-center text-[10px] font-black text-slate-500 overflow-hidden shrink-0">
                        {person.avatarUrl ? <img src={person.avatarUrl} alt="" className="w-full h-full object-cover" /> : chatDisplayName(person).charAt(0).toUpperCase()}
                      </span>
                      <span className={`w-2 h-2 rounded-full shrink-0 ${presenceState(presenceById[person.id]) === 'online' ? 'bg-[#25D366]' : 'bg-slate-300'}`} aria-label={presenceLabel(presenceById[person.id]) || 'Offline'} />
                      <span className="font-black text-slate-900">{chatDisplayName(person)}</span>
                      {chatRoleLabel(person) ? (
                        <span className="px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[9px] font-black uppercase tracking-wide">{chatRoleLabel(person)}</span>
                      ) : null}
                      {chatModeLabel(person) ? (
                        <span className="px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[9px] font-black uppercase tracking-wide">{chatModeLabel(person)}</span>
                      ) : null}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {conversations.length === 0 ? (
            <div className="text-center py-20">
              <div className="w-20 h-20 bg-slate-50 rounded-full flex items-center justify-center mx-auto mb-4 text-slate-200">
                <Send size={32} />
              </div>
              <p className="text-xs font-black text-slate-400 uppercase tracking-widest">No conversations yet</p>
            </div>
          ) : (
            conversations.map((conv, i) => {
              const otherProfile = profileFor(conv.otherId);
              const otherName = chatDisplayName(otherProfile);
              const otherRole = chatRoleLabel(otherProfile);
              const unread = unreadByRoom[conv.roomId] ?? conv.unreadCount ?? 0;
              const muted = mutedRooms.has(conv.roomId);
              const emphasised = unread > 0 && !muted;
              return (
              <motion.button
                key={conv.roomId}
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: i * 0.05 }}
                onClick={() => selectConversation(conv.otherId, otherName)}
                className={`w-full p-5 rounded-[40px] border text-left transition-all active:scale-[0.98] flex items-center space-x-4 cursor-pointer ${
                  activeRecipient?.id === conv.otherId 
                   ? 'bg-slate-900 border-slate-900 shadow-xl shadow-slate-200' 
                   : 'bg-white border-slate-100 shadow-sm'
                }`}
              >
                <div className={`relative w-14 h-14 rounded-full flex items-center justify-center shadow-inner overflow-hidden shrink-0 ${activeRecipient?.id === conv.otherId ? 'bg-white/10' : 'bg-slate-50'}`}>
                   {otherProfile?.avatarUrl ? (
                     <img src={otherProfile.avatarUrl} alt="" className="w-full h-full object-cover" />
                   ) : (
                     <span className={`text-lg font-black ${activeRecipient?.id === conv.otherId ? 'text-white' : 'text-slate-400'}`}>
                       {otherName.charAt(0).toUpperCase()}
                     </span>
                   )}
                   <span className={`absolute bottom-0.5 right-0.5 w-3 h-3 rounded-full border-2 border-white ${presenceState(presenceById[conv.otherId]) === 'online' ? 'bg-[#25D366]' : 'bg-slate-300'}`} aria-label={presenceLabel(presenceById[conv.otherId]) || 'Offline'} />
                </div>
                <div className="flex-1 min-w-0">
                   <div className="flex items-center gap-2 mb-1 min-w-0">
                     <h4 className={`font-black text-[15px] truncate ${activeRecipient?.id === conv.otherId ? 'text-white' : 'text-slate-900'}`}>
                       {otherName}
                     </h4>
                     {otherRole ? (
                       <span className="px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[9px] font-black uppercase tracking-wide shrink-0">{otherRole}</span>
                     ) : null}
                     {muted ? <BellOff size={12} className="text-slate-400 shrink-0" aria-label="Muted" /> : null}
                   </div>
                   <p className={`text-xs line-clamp-1 ${emphasised ? 'font-black text-slate-900' : activeRecipient?.id === conv.otherId ? 'text-white/70' : 'text-slate-500 font-medium'}`}>
                     {conv.lastMessage}
                   </p>
                </div>
                <div className="flex flex-col items-end gap-1.5 shrink-0 self-start pt-0.5">
                  <span className={`text-[10px] ${emphasised ? 'font-black text-[#128C4B]' : activeRecipient?.id === conv.otherId ? 'font-bold text-white/60' : 'font-bold text-slate-400'}`}>
                    {formatTime(conv.timestamp)}
                  </span>
                  {unread > 0 && (
                    <span className={`min-w-[20px] h-5 px-1.5 inline-flex items-center justify-center text-white text-[11px] font-black rounded-full ${muted ? 'bg-slate-300' : 'bg-[#25D366]'}`} aria-label={`${unread} unread${muted ? ' (muted)' : ''}`}>
                      {formatUnreadBadge(unread)}
                    </span>
                  )}
                </div>
              </motion.button>
              );
            })
            )}
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-bg z-[100] flex flex-col max-w-md md:max-w-2xl lg:max-w-3xl mx-auto shadow-2xl">
      {/* Header */}
      <header className="p-4 bg-white border-b border-slate-100 flex items-center space-x-4">
        <button onClick={() => recipientId ? onBack() : setView('list')} className="p-2 hover:bg-slate-50 rounded-xl border-none cursor-pointer bg-transparent text-slate-700">
          <ArrowLeft size={20} />
        </button>
        <div className="flex-1 flex items-center space-x-3">
          <div className="w-10 h-10 bg-slate-50 rounded-full flex items-center justify-center text-xl overflow-hidden shrink-0">
            {activeRecipient?.isCommunity ? (
              <span>{COMMUNITY_ROOMS.find(r => r.id === activeRecipient.id)?.icon || '🏫'}</span>
            ) : profileFor(activeRecipient?.id)?.avatarUrl ? (
              <img src={profileFor(activeRecipient?.id).avatarUrl} alt="" className="w-full h-full object-cover" />
            ) : (
              <span className="text-sm font-black text-slate-400">
                {(profileFor(activeRecipient?.id) ? chatDisplayName(profileFor(activeRecipient?.id)) : (activeRecipient?.name || recipientName || 'K')).charAt(0).toUpperCase()}
              </span>
            )}
          </div>
          <div className="text-left">
            <h4 className="font-extrabold text-sm text-slate-900 leading-tight">
              {activeRecipient?.isCommunity
                ? (activeRecipient?.name || recipientName)
                : (profileFor(activeRecipient?.id)?.fullName || profileFor(activeRecipient?.id)?.username || activeRecipient?.name || recipientName)}
              {!activeRecipient?.isCommunity && chatRoleLabel(profileFor(activeRecipient?.id)) ? (
                <span className="ml-2 px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[9px] font-black uppercase tracking-wide align-middle">{chatRoleLabel(profileFor(activeRecipient?.id))}</span>
              ) : null}
            </h4>
            <div className="flex items-center space-x-1 mt-0.5">
              {activeRecipient?.isCommunity ? (
                <>
                  <Compass size={10} className="text-indigo-600" />
                  <p className="text-[9px] text-indigo-600 font-black uppercase tracking-wider">
                    {communityTypingNames.length > 0
                      ? `${communityTypingNames.slice(0, 2).join(', ')}${communityTypingNames.length > 2 ? ' and others' : ''} typing…`
                      : 'Active Community Forum'}
                  </p>
                </>
              ) : otherTyping ? (
                <p className="text-[9px] text-emerald-600 font-black uppercase tracking-wider" aria-live="polite">typing…</p>
              ) : (
                <>
                  <span className={`w-2 h-2 rounded-full shrink-0 ${presenceState(activeRecipient?.id ? presenceById[activeRecipient.id] : undefined) === 'online' ? 'bg-[#25D366]' : 'bg-slate-300'}`} aria-hidden="true" />
                  <p className="text-[9px] text-slate-400 font-bold uppercase tracking-wider">
                    {presenceLabel(activeRecipient?.id ? presenceById[activeRecipient.id] : undefined) || 'KonnectS chat'}
                  </p>
                </>
              )}
            </div>
          </div>
        </div>
        <div className="relative shrink-0">
          <button
            type="button"
            aria-label="Thread options: mute, report, block"
            onClick={() => setShowThreadMenu(v => !v)}
            className="p-2 hover:bg-slate-50 rounded-xl border-none cursor-pointer bg-transparent text-slate-700"
          >
            <MoreVertical size={20} />
          </button>
          {showThreadMenu && (
            <div className="absolute right-0 top-full mt-1 w-56 bg-white border border-slate-200 rounded-2xl shadow-xl z-[120] p-1.5 text-left">
              <button type="button" onClick={toggleMute} className="w-full px-3 py-2.5 rounded-xl hover:bg-slate-50 border-none bg-transparent cursor-pointer text-xs font-bold text-slate-700 flex items-center gap-2">
                <BellOff size={14} /> {activeRoomId && mutedRooms.has(activeRoomId) ? 'Unmute thread' : 'Mute thread'}
              </button>
              {!activeRecipient?.isCommunity && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setShowThreadMenu(false);
                      setReportTarget({ uid: activeRecipient.id, name: chatDisplayName(profileFor(activeRecipient.id)) });
                    }}
                    className="w-full px-3 py-2.5 rounded-xl hover:bg-slate-50 border-none bg-transparent cursor-pointer text-xs font-bold text-slate-700 flex items-center gap-2"
                  >
                    <Flag size={14} /> Report person
                  </button>
                  <button type="button" onClick={toggleBlock} className="w-full px-3 py-2.5 rounded-xl hover:bg-red-50 border-none bg-transparent cursor-pointer text-xs font-bold text-red-600 flex items-center gap-2">
                    <Ban size={14} /> {blockedByMe ? 'Unblock person' : 'Block person'}
                  </button>
                </>
              )}
              {activeRecipient?.isCommunity && (
                <p className="px-3 py-2 text-[10px] font-semibold text-slate-400">Use Report under a message to report its sender.</p>
              )}
            </div>
          )}
        </div>
      </header>

      {actionMsg && (
        <div className="px-4 py-2 bg-emerald-50 border-b border-emerald-100 text-[11px] font-bold text-emerald-800 flex items-center justify-between gap-2">
          <span>{actionMsg}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setActionMsg(null)} className="border-none bg-transparent cursor-pointer text-emerald-800 p-0"><X size={14} /></button>
        </div>
      )}
      {blockedByMe && (
        <div className="px-4 py-2 bg-red-50 border-b border-red-100 text-[11px] font-bold text-red-700 flex items-center justify-between gap-2">
          <span>You blocked this person. Neither of you can send direct messages.</span>
          <button type="button" onClick={toggleBlock} className="underline border-none bg-transparent cursor-pointer text-red-700 font-black p-0">Unblock</button>
        </div>
      )}
      {reportTarget && (
        <div className="px-4 py-3 bg-white border-b border-slate-200 text-left space-y-2">
          <p className="text-xs font-black text-slate-900">Report {reportTarget.name}</p>
          <div className="flex flex-wrap gap-1.5">
            {REPORT_REASONS.map(reason => (
              <button
                key={reason}
                type="button"
                onClick={() => setReportReason(reason)}
                className={`px-2.5 py-1.5 rounded-full text-[10px] font-black uppercase tracking-wide border cursor-pointer ${reportReason === reason ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'}`}
              >
                {reason.replace('_', ' ')}
              </button>
            ))}
          </div>
          <input
            type="text"
            value={reportDetails}
            onChange={(e) => setReportDetails(e.target.value)}
            maxLength={500}
            placeholder="Details (optional)"
            className="w-full bg-slate-100 rounded-xl px-3 py-2 text-xs focus:outline-none"
          />
          <div className="flex gap-2">
            <button type="button" onClick={submitReport} className="px-3 py-2 bg-red-600 text-white rounded-xl text-[11px] font-black border-none cursor-pointer">Send report</button>
            <button type="button" onClick={() => setReportTarget(null)} className="px-3 py-2 bg-slate-100 text-slate-700 rounded-xl text-[11px] font-black border-none cursor-pointer">Cancel</button>
          </div>
        </div>
      )}

      {/* Safety Notice */}
      <div className="bg-amber-50 p-3 flex items-start space-x-2 border-b border-amber-100 text-left">
        <ShieldCheck size={14} className="text-amber-600 mt-0.5 shrink-0" />
        <p className="text-[10px] text-amber-700 leading-tight">
          <strong>Safety Safeguard:</strong> {activeRecipient?.isCommunity 
            ? "Stay respectful and coordinate tool swaps or mutual aid safely with trusted neighborhood profiles."
            : "Sharing phone numbers or emails is blocked to protect your privacy. Use KonnectS to stay protected."
          }
        </p>
      </div>

      {/* Sparkles bullet summarizer row */}
      {!activeRecipient?.isCommunity && messages.length > 0 && (
        <div className="bg-indigo-50 border-b border-indigo-100 p-2.5 px-4 flex justify-between items-center sm:flex-row flex-col gap-2 select-none">
          <div className="flex items-center space-x-2 animate-pulse">
            <Sparkles size={14} className="text-indigo-600 shrink-0" />
            <span className="text-[10px] text-indigo-950 font-black uppercase tracking-wider">
              Smart AI Helpers
            </span>
          </div>
          <div className="flex items-center space-x-1.5 self-end">
            <button
              type="button"
              onClick={handleGenerateSummary}
              className="px-2.5 py-1.5 bg-indigo-650 hover:bg-indigo-700 text-white rounded-lg text-[9px] font-black uppercase tracking-wider transition-colors active:scale-[0.97] border-none cursor-pointer flex items-center space-x-1"
            >
              <span>Terms Summary</span>
            </button>
            <button
              type="button"
              onClick={() => { haptics.beacon(); setShowDisputeModal(true); }}
              className="px-2.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-[9px] font-black uppercase tracking-wider transition-colors active:scale-[0.97] border-none cursor-pointer flex items-center space-x-1"
            >
              <Scale size={10} />
              <span>AI Dispute Triage</span>
            </button>
          </div>
        </div>
      )}

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-4 no-scrollbar bg-slate-50/30">
        {((activeRecipient?.isCommunity && communityServerMessages.length >= communityLimit) ||
          (!activeRecipient?.isCommunity && messages.length >= messageLimit)) && (
          <div className="text-center">
            <button
              type="button"
              onClick={() => activeRecipient?.isCommunity
                ? setCommunityLimit(limit => limit + 100)
                : setMessageLimit(limit => limit + 50)}
              className="px-3 py-1.5 bg-white border border-slate-200 rounded-full text-[10px] font-black uppercase tracking-wider text-slate-600 cursor-pointer"
            >
              Load older messages
            </button>
          </div>
        )}
        {activeRecipient?.isCommunity ? (
          communityServerMessages.length === 0 ? (
            <div className="text-center py-20">
              <Users size={32} className="mx-auto text-slate-200 mb-2" />
              <p className="text-xs font-black text-slate-400 uppercase tracking-widest">No messages yet — say hello</p>
            </div>
          ) : communityServerMessages.filter((msg: any) => !blockedIds.has(msg.senderId)).map((msg: any, i: number) => {
            const isMe = msg.senderId === user?.uid;
            return (
              <motion.div
                key={msg.id || i}
                initial={{ opacity: 0, scale: 0.95, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
              >
                <div className={`max-w-[75%] p-3 rounded-2xl text-xs ${
                  isMe ? 'bg-slate-900 text-white rounded-tr-none text-left' : 'bg-white text-slate-800 rounded-tl-none border border-slate-100 shadow-sm text-left'
                }`}>
                  {msg.text}
                </div>
                <span className="text-[9px] font-bold text-slate-400 mt-1 uppercase tracking-tighter">
                  {isMe ? 'You' : msg.senderName} • {msg.time || 'Just Now'}
                  {!isMe && (
                    <button
                      type="button"
                      onClick={() => setReportTarget({ uid: msg.senderId, name: msg.senderName || 'this person', messageId: msg.id })}
                      className="ml-2 underline border-none bg-transparent cursor-pointer text-slate-400 p-0 text-[9px] font-black uppercase"
                    >
                      Report
                    </button>
                  )}
                </span>
              </motion.div>
            );
          })
        ) : messages.length === 0 ? (
          <div className="text-center py-20">
            <User size={32} className="mx-auto text-slate-200 mb-2" />
            <p className="text-xs font-black text-slate-400 uppercase tracking-widest">No messages yet</p>
          </div>
        ) : (
          messages.map((msg, i) => {
            const isMe = msg.senderId === user?.uid;
            return (
              <motion.div
                key={msg.id || i}
                initial={{ opacity: 0, scale: 0.95, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
              >
                <div className={`max-w-[75%] p-3 rounded-2xl text-sm ${
                  isMe ? 'bg-slate-900 text-white rounded-tr-none' : 'bg-white text-slate-800 rounded-tl-none border border-slate-100 shadow-sm text-left'
                }`}>
                  {msg.text}
                </div>
                <span className="text-[9px] font-bold text-slate-400 mt-1 uppercase tracking-tighter inline-flex items-center gap-1">
                  {isMe ? (
                    <>
                      <span>You • {formatTime(msg.timestamp)} •</span>
                      {(() => {
                        const tick = chatTickLabel(chatTickState(msg));
                        const seen = chatTickState(msg) === 'seen';
                        return (
                          <span
                            title={tick.label}
                            aria-label={tick.label}
                            className={`normal-case tracking-normal text-[10px] font-black ${seen ? 'text-sky-500' : 'text-slate-400'}`}
                          >
                            {tick.symbol} {tick.label}
                          </span>
                        );
                      })()}
                    </>
                  ) : (
                    <span>{`${chatDisplayName(profileFor(activeRecipient?.id))} • ${formatTime(msg.timestamp)}`}</span>
                  )}
                </span>
              </motion.div>
            );
          })
        )}
        {pendingMessages
          .filter(pending => {
            const roomKey = !activeRecipient || !user?.uid ? '' : activeRecipient.isCommunity
              ? `community:${activeRecipient.id}`
              : [user.uid, activeRecipient.id].sort().join('_');
            if (pending.roomKey !== roomKey) return false;
            // Exact de-duplication: pending ID is the Firestore document ID.
            const serverIds = new Set((activeRecipient?.isCommunity ? communityServerMessages : messages).map((m: any) => m.id));
            return !serverIds.has(pending.id);
          })
          .map(pending => (
            <div key={pending.id} className="flex flex-col items-end">
              <div className={`max-w-[75%] p-3 rounded-2xl text-sm bg-slate-900 text-white rounded-tr-none ${pending.status === 'sending' ? 'opacity-60' : ''}`}>
                {pending.text}
              </div>
              <span className="text-[9px] font-bold text-slate-400 mt-1 uppercase tracking-tighter">
                {pending.status === 'sending'
                  ? <span title="Sending…" aria-label="Sending…">You • ◷ Sending…</span>
                  : <span className="text-red-600" title="Failed" aria-label="Failed">You • ! Failed</span>}
                {pending.status === 'failed' && (
                  <button
                    type="button"
                    onClick={() => retryPending(pending.id)}
                    className="ml-2 text-red-600 underline cursor-pointer bg-transparent border-none p-0 text-[9px] font-black uppercase"
                  >
                    Retry
                  </button>
                )}
              </span>
            </div>
          ))}
      </div>

      {loadError && (
        <div className="px-4 py-2 bg-red-50 border-t border-red-100 text-[11px] font-bold text-red-700">
          {loadError}
        </div>
      )}
      {sendError && (
        <div className="px-4 py-2 bg-red-50 border-t border-red-100 text-[11px] font-bold text-red-700">
          {sendError}
        </div>
      )}

      {/* Quick Replies Carousel */}
      {suggestedReplies.length > 0 && (
        <div className="px-4 py-2 bg-slate-50 border-t border-slate-100 flex items-center space-x-2 overflow-x-auto no-scrollbar">
          <span className="text-[8px] font-black uppercase text-indigo-500 tracking-wider flex items-center shrink-0">
            <Sparkles size={10} className="mr-1 animate-pulse" /> AI Suggests:
          </span>
          {suggestedReplies.map((reply, index) => (
            <button
              key={index}
              onClick={() => {
                haptics.light();
                setInput(reply);
              }}
              className="px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-200/60 rounded-full text-xs font-semibold text-slate-700 whitespace-nowrap active:scale-95 transition-all cursor-pointer shadow-sm"
            >
              {reply}
            </button>
          ))}
        </div>
      )}

      {/* Input */}
      <div className="p-4 bg-white border-t border-slate-100 flex items-center space-x-2">
        <input
          type="text"
          value={input}
          onChange={(e) => handleInputChange(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleSend()}
          maxLength={MAX_CHAT_MESSAGE_LENGTH}
          disabled={blockedByMe}
          placeholder={blockedByMe ? 'Blocked — unblock to message' : 'Type a message...'}
          className="flex-1 bg-slate-100 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand"
        />
        <button
          onClick={handleSend}
          disabled={!input.trim() || blockedByMe}
          className="p-3 bg-slate-900 text-white rounded-xl disabled:opacity-50 transition-all hover:bg-black"
        >
          <Send size={20} />
        </button>
      </div>

      {/* Summary modal */}
      <AnimatePresence>
        {showSummaryModal && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs z-[150] flex items-center justify-center p-4"
          >
            <motion.div 
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white dark:bg-slate-900 w-full max-w-sm rounded-[32px] p-6 shadow-2xl relative text-left border border-slate-100"
            >
              <button 
                onClick={() => { haptics.light(); setShowSummaryModal(false); }}
                className="absolute top-4 right-4 p-2 rounded-full bg-slate-50 hover:bg-slate-100 text-slate-500 cursor-pointer border-none"
              >
                <X size={16} />
              </button>
              
              <div className="flex items-center space-x-2 mb-4">
                <div className="w-8 h-8 rounded-xl bg-indigo-50 flex items-center justify-center">
                  <Sparkles size={16} className="text-indigo-600 animate-pulse" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm text-slate-900">Agreed Terms & Conditions</h3>
                  <p className="text-[9px] uppercase font-black tracking-widest text-slate-400">Gemini AI Synthesis</p>
                </div>
              </div>

              {isSummarizing ? (
                <div className="py-8 flex flex-col items-center justify-center space-y-3">
                  <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin"></div>
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest animate-pulse">Analyzing negotiations...</p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="bg-slate-50 p-4 rounded-2xl max-h-60 overflow-y-auto border border-slate-100 text-slate-700 text-xs font-semibold leading-relaxed">
                    <p className="whitespace-pre-line">
                      {summaryResult}
                    </p>
                  </div>

                  {/* Audio player audio wave feedback button! */}
                  <button
                    onClick={handleToggleAudioSummary}
                    className={`w-full py-3.5 ${isPlayingAudio ? 'bg-indigo-700 animate-pulse' : 'bg-slate-900'} hover:bg-indigo-850 text-white text-[10px] font-black uppercase tracking-widest rounded-2xl transition-all cursor-pointer border-none flex items-center justify-center space-x-2`}
                  >
                    {isPlayingAudio ? (
                      <>
                        <VolumeX size={14} className="animate-bounce" />
                        <span>⏹ Stop Spoken Summary</span>
                      </>
                    ) : (
                      <>
                        <Volume2 size={14} />
                        <span>🔊 Play Spoken Summary (Hands-Free)</span>
                      </>
                    )}
                  </button>

                  <button
                    onClick={() => {
                      haptics.light();
                      navigator.clipboard.writeText(summaryResult || '');
                      alert("Copied terms to clipboard!");
                    }}
                    className="w-full py-3 bg-slate-150 hover:bg-slate-200 text-slate-800 text-[10px] font-black uppercase tracking-widest rounded-xl transition-colors cursor-pointer border-none"
                  >
                    Copy Agreed Terms
                  </button>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* AI Dispute Settlement Panel */}
      <AnimatePresence>
        {showDisputeModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-slate-950/80 backdrop-blur-md z-[150] flex items-center justify-center p-4 overflow-y-auto"
          >
            <motion.div
              initial={{ scale: 0.94, y: 15 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.94, y: 15 }}
              className="bg-white rounded-[32px] w-full max-w-md overflow-hidden border border-slate-100 shadow-2xl relative max-h-[90vh] flex flex-col text-slate-800"
            >
              {/* Header */}
              <div className="p-6 border-b border-slate-100 shrink-0 text-left flex justify-between items-center bg-amber-500/10">
                <div className="flex items-center space-x-2.5">
                  <div className="p-2 bg-amber-500/10 text-amber-700 rounded-xl">
                    <Scale size={18} />
                  </div>
                  <div>
                    <h3 className="font-extrabold text-sm text-slate-900">AI Dispute Arbitrator</h3>
                    <p className="text-[8px] uppercase font-black tracking-wider text-slate-500">Autonomous Mediation Protocol</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => { haptics.light(); setShowDisputeModal(false); }}
                  className="w-8 h-8 rounded-full bg-white border border-slate-200/80 hover:bg-slate-100 text-slate-650 flex items-center justify-center transition-all cursor-pointer font-bold shrink-0"
                >
                  ✕
                </button>
              </div>

              {/* Scrollable content */}
              <div className="flex-1 overflow-y-auto p-6 space-y-4 no-scrollbar text-left text-xs">
                {/* Transaction Card */}
                <div className="p-4 bg-slate-50 rounded-2xl border border-slate-100/80 space-y-2">
                  <span className="text-[8px] font-black text-slate-400 uppercase tracking-widest block">Disputed Transaction</span>
                  {selectedDisputeTx.id ? (
                    <>
                      <div className="flex justify-between items-start">
                        <h4 className="text-xs font-black text-slate-800">{selectedDisputeTx.serviceType}</h4>
                        <span className="text-xs font-mono font-black text-slate-900 bg-white border border-slate-200 px-2.5 py-1 rounded-xl shadow-sm">
                          £{selectedDisputeTx.amount.toFixed(2)}
                        </span>
                      </div>
                      <div className="flex justify-between text-[9px] text-slate-400 font-bold uppercase tracking-wider pt-2 border-t border-slate-200/60 font-mono">
                        <span>ID: {selectedDisputeTx.id}</span>
                        <span>Date: {selectedDisputeTx.date}</span>
                      </div>
                    </>
                  ) : (
                    <p className="text-[10px] text-slate-500 font-semibold">
                      No transaction is linked from this chat. Describe what happened below — support can match it to your booking.
                    </p>
                  )}
                </div>

                <div className="space-y-3.5">
                  {/* Common Issue Templates */}
                  <div>
                    <label className="block text-[8.5px] font-black uppercase text-slate-400 tracking-wider mb-1.5">Select Primary Violation</label>
                    <div className="grid grid-cols-2 gap-2">
                      {[
                        { label: 'Property Damage', issue: 'Property damage' },
                        { label: 'Incomplete Work', issue: 'Incomplete work' },
                        { label: 'Severe Tardiness', issue: 'Severe tardiness' },
                        { label: 'Practitioner No-Show', issue: 'Practitioner no-show' }
                      ].map((item) => (
                        <button
                          key={item.label}
                          type="button"
                          onClick={() => {
                            haptics.light();
                            setDisputeIssue(item.issue);
                            // Statement stays the user's own words; never
                            // pre-fill an invented claim for them.
                          }}
                          className={`p-2.5 rounded-xl text-[10px] font-semibold text-center border transition-all cursor-pointer truncate ${
                            disputeIssue === item.issue
                              ? 'bg-slate-900 border-slate-900 text-white font-extrabold'
                              : 'bg-slate-50 border-slate-200/60 hover:bg-slate-100'
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Manual details custom input */}
                  <div className="space-y-1.5">
                    <label className="block text-[8.5px] font-black uppercase text-slate-400 tracking-wider">Disputed Issue Title</label>
                    <input
                      type="text"
                      value={disputeIssue}
                      onChange={(e) => setDisputeIssue(e.target.value)}
                      className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-amber-500 focus:bg-white"
                      placeholder="e.g. Damage during heater repair"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-[8.5px] font-black uppercase text-slate-400 tracking-wider">Claimant Personal Statement</label>
                    <textarea
                      rows={2}
                      value={claimantMessage}
                      onChange={(e) => setClaimantMessage(e.target.value)}
                      className="w-full p-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-amber-500 focus:bg-white resize-none"
                      placeholder="Describe what occurred. Chat logs are appended automatically."
                    />
                  </div>
                </div>

                {/* Secure Evidence Locker Subsection */}
                <div className="p-5 bg-slate-50 border border-slate-200 rounded-[28px] space-y-3.5 text-left">
                  <div className="flex items-center space-x-2">
                    <div className="p-1.5 bg-[#f59e0b]/10 text-[#f59e0b] rounded-lg">
                      <ShieldCheck size={14} />
                    </div>
                    <div>
                      <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-800">Evidence Locker</h4>
                      <p className="text-[8.5px] font-bold text-slate-400 font-mono">Photo & video proof for your case</p>
                    </div>
                  </div>

                  <p className="text-[10px] text-slate-500 leading-normal">
                     Photo and video evidence upload is coming soon. For now, describe what happened above — support can ask for photos by email if your case needs them.
                  </p>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled
                      className="p-3 bg-slate-100 border border-slate-200 rounded-xl flex flex-col items-center justify-center text-center space-y-1.5 cursor-not-allowed opacity-60"
                    >
                      <Video size={16} className="text-slate-400" />
                      <span className="text-[10px] font-bold text-slate-500">Add Video Log</span>
                      <span className="text-[7.5px] text-slate-400 font-bold uppercase tracking-wide font-mono">Coming soon</span>
                    </button>
                    <button
                      type="button"
                      disabled
                      className="p-3 bg-slate-100 border border-slate-200 rounded-xl flex flex-col items-center justify-center text-center space-y-1.5 cursor-not-allowed opacity-60"
                    >
                      <Image size={16} className="text-slate-400" />
                      <span className="text-[10px] font-bold text-slate-500">Add Photo Proof</span>
                      <span className="text-[7.5px] text-slate-400 font-bold uppercase tracking-wide font-mono">Coming soon</span>
                    </button>
                  </div>

                  {/* Stored Files */}
                  {evidenceFiles.length > 0 && (
                    <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                      {evidenceFiles.map((file) => (
                        <div key={file.id} className="p-3 bg-white border border-slate-100 rounded-xl space-y-2 relative">
                          <button
                            type="button"
                            onClick={() => {
                              haptics.light();
                              setEvidenceFiles(prev => prev.filter(f => f.id !== file.id));
                            }}
                            className="absolute top-2.5 right-2.5 text-slate-400 hover:text-slate-650 text-[10px] border-none bg-transparent cursor-pointer font-extrabold"
                          >
                            ✕
                          </button>
                          
                          <div className="flex items-start space-x-2.5 pr-5">
                            <div className="p-1.5 bg-slate-50 text-slate-500 rounded-lg mt-0.5 shrink-0">
                              {file.type === 'video' ? <Video size={13} /> : <Image size={13} />}
                            </div>
                            <div className="text-left">
                              <p className="text-[9.5px] font-black text-slate-800 truncate max-w-[190px]">{file.name}</p>
                              <span className="text-[8px] text-slate-400 font-mono tracking-wider">{file.size} • {file.timestamp}</span>
                            </div>
                          </div>

                          {/* AI status indicators */}
                          <div className="pt-2 border-t border-slate-55 flex flex-col space-y-1 text-[8.5px]">
                            <div className="flex justify-between items-center mb-1">
                              <span className="text-[7.5px] font-black uppercase text-slate-400 tracking-wider font-mono">Verification Pipeline</span>
                              {file.status === 'analyzing' ? (
                                <span className="text-[7.5px] font-mono font-black text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded uppercase tracking-wider animate-pulse flex items-center gap-1">
                                  <div className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-ping" /> Analyzing...
                                </span>
                              ) : (
                                <span className="text-[7.5px] font-mono font-black text-emerald-600 bg-emerald-55 px-1.5 py-0.5 rounded uppercase tracking-wider flex items-center gap-1">
                                  ✓ SECURE VERIFIED
                                </span>
                              )}
                            </div>
                            
                            {file.metadata.length > 0 ? (
                              <div className="grid grid-cols-2 gap-1 text-[8px] font-semibold text-slate-500 uppercase tracking-wide">
                                {file.metadata.map((meta, idx) => (
                                  <span key={idx} className="block">• {meta}</span>
                                ))}
                              </div>
                            ) : (
                              <p className="text-[8px] text-slate-400 italic">Processing cryptographic stamp matching...</p>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleTriageDispute}
                  disabled={isDisputing}
                  className="w-full py-3.5 bg-slate-900 hover:bg-black text-white rounded-[18px] font-black uppercase tracking-[0.12em] text-[10px] border-none shadow-md transition-all active:scale-95 cursor-pointer text-center flex items-center justify-center space-x-2"
                >
                  {isDisputing ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                      <span>Reviewing your dispute...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles size={12} className="text-amber-400 shrink-0" />
                      <span>Trigger AI Arbitration Engine</span>
                    </>
                  )}
                </button>

                {disputeError && (
                  <div className="p-4 bg-rose-50 border border-rose-200 rounded-[20px] text-left">
                    <p className="text-[11px] font-semibold text-rose-800 leading-relaxed">{disputeError}</p>
                  </div>
                )}

                {/* Dispute Triage Result Display */}
                {disputeResult && (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="p-5 bg-amber-500/5 border border-amber-500/20 rounded-[28px] space-y-4"
                  >
                    <div className="flex justify-between items-center pb-2 border-b border-amber-500/10">
                      <div>
                        <span className="text-[7.5px] font-black font-mono text-amber-600 block uppercase tracking-widest">TICKET REF {disputeResult.ticketId}</span>
                        <span className="text-[10px] font-black text-slate-800">AI Confidence: {Math.round(disputeResult.confidenceScore * 100)}%</span>
                      </div>
                      <span className="text-[9px] font-black uppercase tracking-wider bg-amber-500/10 text-amber-800 px-2 py-0.5 rounded border border-amber-200/50">
                        {disputeResult.suggestedProtocol}
                      </span>
                    </div>

                    {/* Split Bars visualization */}
                    <div className="space-y-2">
                      <p className="text-[8.5px] font-black text-slate-400 uppercase tracking-widest mb-1">Recommended Pay Distribution</p>
                      
                      {/* Dual split track bar */}
                      <div className="h-5 bg-amber-200 rounded-full flex overflow-hidden border border-slate-250 select-none shadow-inner">
                        <div
                          style={{ width: `${disputeResult.recommendedSplit.userRefundPercent}%` }}
                          className="bg-emerald-600 h-full flex items-center justify-center text-[8.5px] text-white font-black font-mono transition-all duration-500"
                        >
                          {disputeResult.recommendedSplit.userRefundPercent > 15 && `Refund ${disputeResult.recommendedSplit.userRefundPercent}%`}
                        </div>
                        <div
                          style={{ width: `${disputeResult.recommendedSplit.providerSharePercent}%` }}
                          className="bg-slate-800 h-full flex items-center justify-center text-[8.5px] text-white font-black font-mono transition-all duration-500"
                        >
                          {disputeResult.recommendedSplit.providerSharePercent > 15 && `Payout ${disputeResult.recommendedSplit.providerSharePercent}%`}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3 text-center text-xs pt-1">
                        <div className="p-2 bg-white rounded-xl border border-slate-100 shadow-sm">
                          <span className="text-[8px] font-black text-slate-400 uppercase tracking-wider block">Customer Refund</span>
                          <span className="text-sm font-black text-emerald-600 font-mono">£{disputeResult.recommendedSplit.userRefundAmount.toFixed(2)}</span>
                        </div>
                        <div className="p-2 bg-white rounded-xl border border-slate-100 shadow-sm">
                          <span className="text-[8px] font-black text-slate-400 uppercase tracking-wider block">Worker's Share</span>
                          <span className="text-sm font-black text-slate-800 font-mono">£{disputeResult.recommendedSplit.providerShareAmount.toFixed(2)}</span>
                        </div>
                      </div>
                    </div>

                    {/* Arbitration rationale text */}
                    <div className="space-y-1 bg-white p-3.5 rounded-2xl border border-slate-100 shadow-sm text-left leading-relaxed text-[11px] text-slate-650">
                      <strong className="text-[8.5px] font-black text-slate-400 uppercase tracking-widest block mb-0.5">Jury Resolution Verdict</strong>
                      <p className="font-semibold text-slate-700">{disputeResult.aiAnalysisRationale}</p>
                    </div>

                    <p className="text-[10px] text-slate-500 text-center font-semibold leading-relaxed">
                      This is a recommendation only — no payment has been made. KonnectS support reviews every dispute before any refund is issued. To open your case, use Report a problem.
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowDisputeModal(false)}
                      className="w-full py-3 bg-slate-900 hover:bg-black text-white rounded-xl text-[10px] font-black uppercase tracking-widest shadow-md transition-all active:scale-[0.98] border-none cursor-pointer"
                    >
                      Close
                    </button>
                  </motion.div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
