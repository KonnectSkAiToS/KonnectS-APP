/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { addDoc, collection, deleteDoc, doc, getDoc, serverTimestamp, setDoc, Timestamp } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { askAI } from './geminiService';

// NOTE: no /g flag here. A global regex is stateful: RegExp.test() advances
// lastIndex, so repeated checks with the same regex can intermittently miss
// a phone number/email that is really there.
const PII_REGEX = {
  phone: /(\+44\s?7\d{3}|\b07\d{3})\s?\d{3}\s?\d{3}/,
  email: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/
};

export const CONTACT_POLICY_MESSAGE =
  '[Communication Policy: Personal contact details are not allowed for safety. Please use the app chat.]';
/** Firestore rules cap chat text at 1000 chars; enforce the same in the UI. */
export const MAX_CHAT_MESSAGE_LENGTH = 1000;

/** True when `uid` received this message and has not marked it read yet. */
export function isUnreadFor(
  message: { recipientId?: string; readBy?: string[] },
  uid: string,
): boolean {
  return message.recipientId === uid && !(message.readBy || []).includes(uid);
}

/** True when the recipient has read a message sent by `senderId`. */
export function isReadByRecipient(
  message: { senderId?: string; recipientId?: string; readBy?: string[] },
): boolean {
  return Boolean(message.recipientId && (message.readBy || []).includes(message.recipientId));
}

/**
 * Role label from a public_profiles doc. KonnectS has no role enum:
 * Driver = workerType cab_owner, Cleaner = cleaner, Seller = other worker,
 * Buyer = non-worker. Returns '' when the profile gives no signal.
 */
export function chatRoleLabel(profile: any): string {
  if (!profile) return '';
  switch (profile.workerType) {
    case 'cab_owner':
    case 'driver':
      return 'Driver';
    case 'cleaner':
      return 'Cleaner';
    case 'seller':
    case 'other':
      return 'Seller';
    default:
      if (profile.isWorker === true || profile.isWorkerMode === true) return 'Worker';
      if (profile.isWorker === false || profile.isWorkerMode === false) return 'Buyer';
      return '';
  }
}

/**
 * Current mode label from a public_profiles doc. One KonnectS account is
 * both user and worker; isWorkerMode is only which hat they are wearing
 * right now. It must never gate chat: Worker-Worker, User-User and
 * Worker-User direct + community chat all work in either mode.
 */
export function chatModeLabel(profile: any): string {
  if (!profile || typeof profile.isWorkerMode !== 'boolean') return '';
  return profile.isWorkerMode ? 'Worker' : 'User';
}

export type ChatTickState = 'sending' | 'failed' | 'not-seen' | 'seen';

/**
 * WhatsApp-style tick state for an own direct message, as Kamal asked:
 * a SINGLE tick in both states — grey = Not seen, blue = Seen.
 * No double ticks anywhere.
 * Honest meaning: 'not-seen' = stored in Firestore, recipient has not
 * read it yet (not in readBy); 'seen' = recipient opened/read it.
 * This does not prove delivery to the recipient's device.
 */
export function chatTickState(
  message: { senderId?: string; recipientId?: string; readBy?: string[] },
  pendingStatus?: 'sending' | 'failed',
): ChatTickState {
  if (pendingStatus) return pendingStatus;
  return isReadByRecipient(message) ? 'seen' : 'not-seen';
}

export function chatTickLabel(state: ChatTickState): { symbol: string; label: string } {
  switch (state) {
    case 'sending': return { symbol: '◷', label: 'Sending…' };
    case 'failed': return { symbol: '!', label: 'Failed' };
    case 'seen': return { symbol: '✓', label: 'Seen' };
    default: return { symbol: '✓', label: 'Not seen' };
  }
}

/** WhatsApp-style unread badge text: '' when none, capped at 99+. */
export function formatUnreadBadge(count: number): string {
  if (!count || count <= 0) return '';
  return count > 99 ? '99+' : String(count);
}

/** Real display name from public_profiles; never a UID fragment. */
export function chatDisplayName(profile: any): string {
  return profile?.fullName || profile?.username || 'KonnectS member';
}

export const AI_BLOCKED_MESSAGE =
  '[Message blocked for safety. Please avoid sharing personal details.]';

/** Instant, deterministic check for obvious UK phone numbers / emails. */
export function containsContactDetails(text: string): boolean {
  return PII_REGEX.phone.test(text) || PII_REGEX.email.test(text);
}

/**
 * How long the AI safety check may delay a send, at most.
 *
 * Trade-off (deliberate, review in PR): obvious contact details are always
 * blocked instantly by the regex above. The AI check for *subtle* sharing is
 * time-boxed so chat never waits on Gemini; if it does not answer in time
 * (or errors), the message is sent (fail-open for the AI layer only).
 * A server-side moderation pass that can redact/flag after send is the
 * proper long-term fix, because Firestore rules currently allow no update
 * to a chat message, so a purely after-send client check could not remove
 * a message that had already been delivered.
 */
export const AI_SAFETY_TIMEOUT_MS = 800;

async function aiFlagsContactSharing(text: string): Promise<boolean> {
  const check = askAI(
    `Does this message attempt to share personal contact info, private address, or move the conversation off-app? Answer only 'YES' or 'NO'. Message: "${text}"`
  ).then((reply) => /^YES\b/.test(String(reply ?? '').trim().toUpperCase()));

  const timeout = new Promise<boolean>((resolve) => {
    setTimeout(() => resolve(false), AI_SAFETY_TIMEOUT_MS);
  });

  try {
    return await Promise.race([check, timeout]);
  } catch {
    return false;
  }
}

export async function sendMessageSafely(
  senderId: string,
  recipientId: string,
  text: string,
  clientMessageId?: string
) {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > MAX_CHAT_MESSAGE_LENGTH) return false;
  text = trimmed;
  try {
    // Retry safety: rules allow create only, so re-setting the same client
    // ID would be an update and fail even though the first send delivered.
    // If the document is already there, this send already succeeded.
    if (clientMessageId) {
      // Reading a not-yet-created doc is denied by rules (resource is null),
      // so a permission error here simply means "not sent yet" — proceed.
      const existing = await getDoc(doc(db, 'chats', clientMessageId)).catch(() => null);
      if (existing?.exists() && existing.data()?.senderId === senderId) return true;
    }
    // 1. Instant regex check for standard UK patterns (no network wait).
    let filteredText = text;
    if (containsContactDetails(text)) {
      filteredText = CONTACT_POLICY_MESSAGE;
    } else if (await aiFlagsContactSharing(text)) {
      // 2. Time-boxed AI check for subtle PII sharing (see trade-off above).
      filteredText = AI_BLOCKED_MESSAGE;
    }

    const roomId = [senderId, recipientId].sort().join('_');

    const docData = {
      roomId,
      senderId,
      recipientId,
      participants: [senderId, recipientId],
      text: filteredText,
      timestamp: serverTimestamp(),
      // Sender has obviously read their own message; the recipient adds
      // themselves when they open the thread (status-only rules update).
      readBy: [senderId]
    };

    // A client-generated ID makes the optimistic bubble and the Firestore
    // document the same message (exact de-duplication in the UI) and makes
    // a retry after an ambiguous failure idempotent instead of duplicating.
    if (clientMessageId) {
      await setDoc(doc(db, 'chats', clientMessageId), docData);
    } else {
      await addDoc(collection(db, 'chats'), docData);
    }
    return true;
  } catch (error) {
    // Ambiguous failure (e.g. connection dropped after the write landed):
    // if our document exists, the message was delivered, not failed.
    if (clientMessageId) {
      try {
        const existing = await getDoc(doc(db, 'chats', clientMessageId));
        if (existing.exists() && existing.data()?.senderId === senderId) return true;
      } catch { /* fall through to failure */ }
    }
    handleFirestoreError(error, OperationType.CREATE, 'chats');
    return false;
  }
}

// ---------------------------------------------------------------------------
// Phase 3: typing, presence, block / report / mute (chat only).
//
// Data model (all additive collections; firestore.rules enforces every rule
// below, the client is never trusted):
//   chat_typing/{roomId}__{uid}   direct typing: ephemeral, expiresAt ~5s out,
//                                 own-write only, get-only for the two
//                                 participants (never listable).
//   community_typing/{roomId}__{uid}
//                                 community typing: signed-in may read/list,
//                                 same audience as community_chats. Separate
//                                 collection so listing can never leak direct
//                                 typing.
//   chat_presence/{uid}           heartbeat ~30s, expiresAt ~75s out; stale
//                                 (expired) = offline / last seen. Readable by
//                                 signed-in users only, same audience as the
//                                 public_profiles people directory.
//   chat_blocks/{blocker}__{blocked}
//                                 blocker-only read/delete. Direct chat is
//                                 SYMMETRICALLY blocked: if A blocks B, rules
//                                 reject B->A and A->B until A unblocks.
//                                 Community chat is not block-gated (the
//                                 client hides blocked senders there instead).
//   chat_reports/{autoId}         reporter creates/reads own; admins may read
//                                 (moderation queue); nobody can forge the
//                                 reporter or edit/delete a report.
//   chat_mutes/{uid}__{roomId}    per-user only; suppresses unread badge
//                                 emphasis for that thread for that user only.
// ---------------------------------------------------------------------------

export const TYPING_TTL_MS = 5000;
/** Client throttle: at most one typing write per room per this interval. */
export const TYPING_WRITE_THROTTLE_MS = 3000;
export const PRESENCE_HEARTBEAT_MS = 30000;
export const PRESENCE_TTL_MS = 75000;

export const REPORT_REASONS = ['spam', 'harassment', 'contact_details', 'scam', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export function typingDocId(roomId: string, uid: string): string {
  return `${roomId}__${uid}`;
}
export function blockDocId(blockerId: string, blockedId: string): string {
  return `${blockerId}__${blockedId}`;
}
export function muteDocId(uid: string, roomId: string): string {
  return `${uid}__${roomId}`;
}
export function directRoomId(a: string, b: string): string {
  return [a, b].sort().join('_');
}

function expiryMillis(value: any): number {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value.seconds === 'number') return value.seconds * 1000;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? 0 : t;
}

/** True when a typing doc is live (not expired) and not our own. */
export function isTypingActive(typing: any, selfUid: string, nowMs: number = Date.now()): boolean {
  return Boolean(
    typing && typing.typing === true && typing.uid && typing.uid !== selfUid &&
    expiryMillis(typing.expiresAt) > nowMs,
  );
}

/** 'online' only while the heartbeat is fresh; stale presence is offline. */
export function presenceState(presence: any, nowMs: number = Date.now()): 'online' | 'offline' {
  return presence?.state === 'online' && expiryMillis(presence.expiresAt) > nowMs
    ? 'online'
    : 'offline';
}

/** Header label: 'Online', 'Last seen 5m ago', or '' when never seen. */
export function presenceLabel(presence: any, nowMs: number = Date.now()): string {
  if (!presence) return '';
  if (presenceState(presence, nowMs) === 'online') return 'Online';
  const seen = expiryMillis(presence.lastSeenAt);
  if (!seen) return '';
  const mins = Math.max(1, Math.round((nowMs - seen) / 60000));
  if (mins < 60) return `Last seen ${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `Last seen ${hours}h ago`;
  return `Last seen ${Math.round(hours / 24)}d ago`;
}

/** Unread total with muted rooms excluded (badge emphasis suppression). */
export function unreadTotalExcludingMuted(
  unreadByRoom: Record<string, number>,
  mutedRooms: ReadonlySet<string> | readonly string[],
): number {
  const muted = mutedRooms instanceof Set ? mutedRooms : new Set(mutedRooms);
  return Object.entries(unreadByRoom).reduce(
    (sum, [roomId, n]) => (muted.has(roomId) ? sum : sum + n), 0,
  );
}

/**
 * Write/refresh my typing doc for a room. Callers throttle (see
 * TYPING_WRITE_THROTTLE_MS); failures are silent by design — typing is
 * decoration and must never break sending.
 */
export async function setTyping(args: {
  uid: string;
  roomId: string;
  displayName: string;
  participants?: [string, string];
}): Promise<void> {
  try {
    await setDoc(doc(db, args.participants ? 'chat_typing' : 'community_typing', typingDocId(args.roomId, args.uid)), {
      uid: args.uid,
      roomId: args.roomId,
      displayName: (args.displayName || 'KonnectS member').slice(0, 128),
      ...(args.participants ? { participants: args.participants } : {}),
      typing: true,
      updatedAt: serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + TYPING_TTL_MS),
    });
  } catch { /* ephemeral: expiry cleans up even if this write failed */ }
}

/** Clear my typing doc (on send / empty input / leaving the thread). */
export async function clearTyping(uid: string, roomId: string, isCommunity = false): Promise<void> {
  try {
    await deleteDoc(doc(db, isCommunity ? 'community_typing' : 'chat_typing', typingDocId(roomId, uid)));
  } catch { /* expires on its own within ~5s */ }
}

/** Presence heartbeat. Callers throttle to PRESENCE_HEARTBEAT_MS. */
export async function heartbeatPresence(uid: string, online: boolean): Promise<void> {
  try {
    await setDoc(doc(db, 'chat_presence', uid), {
      uid,
      state: online ? 'online' : 'offline',
      lastSeenAt: serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + PRESENCE_TTL_MS),
    });
  } catch { /* stale expiry marks us offline; never block the app */ }
}

export async function blockUser(blockerId: string, blockedId: string): Promise<boolean> {
  try {
    await setDoc(doc(db, 'chat_blocks', blockDocId(blockerId, blockedId)), {
      blockerId,
      blockedId,
      createdAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'chat_blocks');
    return false;
  }
}

export async function unblockUser(blockerId: string, blockedId: string): Promise<boolean> {
  try {
    await deleteDoc(doc(db, 'chat_blocks', blockDocId(blockerId, blockedId)));
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'chat_blocks');
    return false;
  }
}

export async function reportUser(args: {
  reporterId: string;
  reportedId: string;
  roomId: string;
  reason: ReportReason;
  messageId?: string;
  details?: string;
}): Promise<boolean> {
  try {
    await addDoc(collection(db, 'chat_reports'), {
      reporterId: args.reporterId,
      reportedId: args.reportedId,
      roomId: args.roomId.slice(0, 256),
      reason: args.reason,
      ...(args.messageId ? { messageId: args.messageId.slice(0, 128) } : {}),
      ...(args.details?.trim() ? { details: args.details.trim().slice(0, 500) } : {}),
      status: 'open',
      createdAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'chat_reports');
    return false;
  }
}

export async function setChatMuted(uid: string, roomId: string, muted: boolean): Promise<boolean> {
  try {
    await setDoc(doc(db, 'chat_mutes', muteDocId(uid, roomId)), {
      uid,
      roomId,
      muted,
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'chat_mutes');
    return false;
  }
}
