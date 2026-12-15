/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { addDoc, collection, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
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
