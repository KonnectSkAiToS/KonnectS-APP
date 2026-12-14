/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { addDoc, collection, doc, serverTimestamp, setDoc } from 'firebase/firestore';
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
  ).then((reply) => Boolean(reply?.toUpperCase().includes('YES')));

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
  try {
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
      timestamp: serverTimestamp()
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
    handleFirestoreError(error, OperationType.CREATE, 'chats');
    return false;
  }
}
