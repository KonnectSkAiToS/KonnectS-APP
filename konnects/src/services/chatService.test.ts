import { beforeEach, describe, expect, it, vi } from 'vitest';

const setDoc = vi.fn(async () => undefined);
const addDoc = vi.fn(async () => ({ id: 'auto-id' }));
const getDoc = vi.fn(async () => ({ exists: () => false, data: () => undefined }));
const askAI = vi.fn(async () => 'NO');
const deleteDoc = vi.fn(async () => undefined);

vi.mock('firebase/firestore', () => ({
  addDoc: (...args: unknown[]) => addDoc(...(args as [])),
  collection: (_db: unknown, name: string) => ({ name }),
  doc: (_db: unknown, name: string, id: string) => ({ name, id }),
  getDoc: (...args: unknown[]) => getDoc(...(args as [])),
  serverTimestamp: () => 'server-ts',
  setDoc: (...args: unknown[]) => setDoc(...(args as [])),
  deleteDoc: (...args: unknown[]) => deleteDoc(...(args as [])),
  Timestamp: { fromMillis: (ms: number) => ({ toMillis: () => ms }) },
}));
vi.mock('../lib/firebase', () => ({
  db: {},
  handleFirestoreError: vi.fn(),
  OperationType: { CREATE: 'create' },
}));
vi.mock('./geminiService', () => ({
  askAI: (...args: unknown[]) => askAI(...(args as [])),
}));

import {
  chatDisplayName,
  chatModeLabel,
  chatRoleLabel,
  chatTickLabel,
  chatTickState,
  formatUnreadBadge,
  CONTACT_POLICY_MESSAGE,
  containsContactDetails,
  isReadByRecipient,
  isUnreadFor,
  MAX_CHAT_MESSAGE_LENGTH,
  sendMessageSafely,
  typingDocId,
  blockDocId,
  muteDocId,
  isTypingActive,
  presenceState,
  presenceLabel,
  unreadTotalExcludingMuted,
  setTyping,
  clearTyping,
  heartbeatPresence,
  blockUser,
  unblockUser,
  reportUser,
  setChatMuted,
} from './chatService';

beforeEach(() => {
  vi.clearAllMocks();
  setDoc.mockResolvedValue(undefined);
  deleteDoc.mockResolvedValue(undefined);
  addDoc.mockResolvedValue({ id: 'auto-id' } as never);
  getDoc.mockResolvedValue({ exists: () => false, data: () => undefined } as never);
  askAI.mockResolvedValue('NO');
});

describe('containsContactDetails (all roles, direct + community)', () => {
  it('blocks UK mobile and email every time (no stateful regex misses)', () => {
    for (let i = 0; i < 3; i += 1) {
      expect(containsContactDetails('call me on 07123 456 789')).toBe(true);
      expect(containsContactDetails('call +44 7123 456 789')).toBe(true);
      expect(containsContactDetails('mail test.buyer@example.com')).toBe(true);
    }
  });
  it('allows normal chat, emoji and prices', () => {
    expect(containsContactDetails('Hi, is the ladder still available? 👋')).toBe(false);
    expect(containsContactDetails('I can do £45 on Friday at 9')).toBe(false);
    expect(containsContactDetails('a@b.c|m is not an email')).toBe(false);
  });
});

describe('sendMessageSafely', () => {
  it('sends with client id as document id, exact participants and room', async () => {
    await expect(
      sendMessageSafely('test-buyer', 'test-seller', 'Is this available?', 'msg-1'),
    ).resolves.toBe(true);
    expect(setDoc).toHaveBeenCalledTimes(1);
    const [ref, data] = setDoc.mock.calls[0] as unknown as [unknown, Record<string, unknown>];
    expect(ref).toEqual({ name: 'chats', id: 'msg-1' });
    expect(data).toMatchObject({
      roomId: 'test-buyer_test-seller',
      senderId: 'test-buyer',
      recipientId: 'test-seller',
      participants: ['test-buyer', 'test-seller'],
      text: 'Is this available?',
      readBy: ['test-buyer'],
    });
  });

  it('replaces contact details with the policy message, without waiting for AI', async () => {
    await sendMessageSafely('test-driver', 'test-cleaner', 'ring 07123 456 789', 'msg-2');
    expect(askAI).not.toHaveBeenCalled();
    const data = (setDoc.mock.calls[0] as unknown as [unknown, Record<string, unknown>])[1];
    expect(data.text).toBe(CONTACT_POLICY_MESSAGE);
  });

  it('rejects empty and over-long messages before any write', async () => {
    await expect(sendMessageSafely('test-buyer', 'test-driver', '   ', 'msg-3')).resolves.toBe(false);
    await expect(
      sendMessageSafely('test-buyer', 'test-driver', 'x'.repeat(MAX_CHAT_MESSAGE_LENGTH + 1), 'msg-4'),
    ).resolves.toBe(false);
    expect(setDoc).not.toHaveBeenCalled();
    expect(addDoc).not.toHaveBeenCalled();
  });

  it('retry after delivery is success, not Failed (create-only rules)', async () => {
    getDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({ senderId: 'test-seller' }),
    } as never);
    await expect(
      sendMessageSafely('test-seller', 'test-buyer', 'already sent', 'msg-5'),
    ).resolves.toBe(true);
    expect(setDoc).not.toHaveBeenCalled();
  });

  it('ambiguous write failure that actually landed is success', async () => {
    getDoc
      .mockResolvedValueOnce({ exists: () => false, data: () => undefined } as never)
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ senderId: 'test-cleaner' }),
      } as never);
    setDoc.mockRejectedValueOnce(new Error('connection dropped'));
    await expect(
      sendMessageSafely('test-cleaner', 'test-driver', 'on my way', 'msg-6'),
    ).resolves.toBe(true);
  });

  it('real failure reports false so the UI can show Retry', async () => {
    setDoc.mockRejectedValueOnce(new Error('permission-denied'));
    await expect(
      sendMessageSafely('test-buyer', 'test-cleaner', 'hello', 'msg-7'),
    ).resolves.toBe(false);
  });
});

describe('Phase 2 unread / read ticks / names / roles', () => {
  it('unread only for the recipient until they are in readBy', () => {
    const msg = { senderId: 'test-seller', recipientId: 'test-buyer', readBy: ['test-seller'] };
    expect(isUnreadFor(msg, 'test-buyer')).toBe(true);
    expect(isUnreadFor(msg, 'test-seller')).toBe(false);
    expect(isUnreadFor(msg, 'test-driver')).toBe(false);
    expect(isReadByRecipient(msg)).toBe(false);
    const read = { ...msg, readBy: ['test-seller', 'test-buyer'] };
    expect(isUnreadFor(read, 'test-buyer')).toBe(false);
    expect(isReadByRecipient(read)).toBe(true);
    // Legacy message with no readBy counts as unread for the recipient.
    expect(isUnreadFor({ recipientId: 'test-cleaner' }, 'test-cleaner')).toBe(true);
  });

  it('role labels for Driver, Cleaner, Seller, Buyer; name never a UID', () => {
    expect(chatRoleLabel({ workerType: 'cab_owner', isWorker: true })).toBe('Driver');
    expect(chatRoleLabel({ workerType: 'cleaner', isWorker: true })).toBe('Cleaner');
    expect(chatRoleLabel({ workerType: 'other', isWorker: true })).toBe('Seller');
    expect(chatRoleLabel({ isWorker: false })).toBe('Buyer');
    expect(chatRoleLabel(undefined)).toBe('');
    expect(chatDisplayName({ fullName: 'Test Driver', username: 'test-driver' })).toBe('Test Driver');
    expect(chatDisplayName({ username: 'test-buyer' })).toBe('test-buyer');
    expect(chatDisplayName(undefined)).toBe('KonnectS member');
  });

  it('mode labels: Worker/User are hats on one account, never a chat gate', () => {
    // Worker mode, user mode, and a worker currently in user mode
    // (isWorker stays true after toggling) all label by current mode.
    expect(chatModeLabel({ isWorker: true, isWorkerMode: true })).toBe('Worker');
    expect(chatModeLabel({ isWorker: false, isWorkerMode: false })).toBe('User');
    expect(chatModeLabel({ isWorker: true, isWorkerMode: false, workerType: 'cleaner' })).toBe('User');
    expect(chatModeLabel({ isWorker: true })).toBe('');
    expect(chatModeLabel(undefined)).toBe('');
    // Role label still works from mode alone when isWorker is absent.
    expect(chatRoleLabel({ isWorkerMode: true })).toBe('Worker');
    expect(chatRoleLabel({ isWorkerMode: false })).toBe('Buyer');
    // A cleaner in user mode is still a Cleaner who can chat everyone.
    expect(chatRoleLabel({ workerType: 'cleaner', isWorker: true, isWorkerMode: false })).toBe('Cleaner');
  });

  it('single tick only: grey Not seen, blue Seen, no double ticks', () => {
    const sent = { senderId: 'test-buyer', recipientId: 'test-seller', readBy: ['test-buyer'] };
    expect(chatTickState(sent)).toBe('not-seen');
    expect(chatTickLabel('not-seen')).toEqual({ symbol: '✓', label: 'Not seen' });
    const seen = { ...sent, readBy: ['test-buyer', 'test-seller'] };
    expect(chatTickState(seen)).toBe('seen');
    expect(chatTickLabel('seen')).toEqual({ symbol: '✓', label: 'Seen' });
    expect(chatTickState(sent, 'sending')).toBe('sending');
    expect(chatTickLabel('sending').label).toBe('Sending…');
    expect(chatTickState(sent, 'failed')).toBe('failed');
    expect(chatTickLabel('failed').label).toBe('Failed');
    for (const state of ['sending', 'failed', 'not-seen', 'seen'] as const) {
      expect(chatTickLabel(state).symbol).not.toContain('✓✓');
    }
  });

  it('unread badge caps at 99+ and hides at zero', () => {
    expect(formatUnreadBadge(0)).toBe('');
    expect(formatUnreadBadge(1)).toBe('1');
    expect(formatUnreadBadge(99)).toBe('99');
    expect(formatUnreadBadge(100)).toBe('99+');
    expect(formatUnreadBadge(250)).toBe('99+');
  });
});

describe('Phase 3 typing / presence helpers', () => {
  const now = 1_700_000_000_000;
  const ts = (ms: number) => ({ toMillis: () => ms });

  it('typing is live only before expiry and never for self', () => {
    const live = { uid: 'test-seller', typing: true, expiresAt: ts(now + 4000) };
    expect(isTypingActive(live, 'test-buyer', now)).toBe(true);
    expect(isTypingActive(live, 'test-seller', now)).toBe(false);
    expect(isTypingActive({ ...live, expiresAt: ts(now - 1) }, 'test-buyer', now)).toBe(false);
    expect(isTypingActive({ ...live, typing: false }, 'test-buyer', now)).toBe(false);
    expect(isTypingActive(undefined, 'test-buyer', now)).toBe(false);
  });

  it('presence: fresh heartbeat online, stale = offline / last seen', () => {
    const online = { state: 'online', lastSeenAt: ts(now), expiresAt: ts(now + 60000) };
    expect(presenceState(online, now)).toBe('online');
    expect(presenceLabel(online, now)).toBe('Online');
    const stale = { state: 'online', lastSeenAt: ts(now - 5 * 60000), expiresAt: ts(now - 1000) };
    expect(presenceState(stale, now)).toBe('offline');
    expect(presenceLabel(stale, now)).toBe('Last seen 5m ago');
    expect(presenceLabel({ state: 'offline', lastSeenAt: ts(now - 2 * 3600000), expiresAt: ts(now + 1000) }, now))
      .toBe('Last seen 2h ago');
    expect(presenceLabel(undefined, now)).toBe('');
  });

  it('muted rooms are excluded from the unread badge total', () => {
    const unread = { 'test-buyer_test-seller': 3, 'test-buyer_test-driver': 2 };
    expect(unreadTotalExcludingMuted(unread, new Set())).toBe(5);
    expect(unreadTotalExcludingMuted(unread, new Set(['test-buyer_test-seller']))).toBe(2);
    expect(unreadTotalExcludingMuted(unread, ['test-buyer_test-seller', 'test-buyer_test-driver'])).toBe(0);
  });

  it('doc ids are deterministic per room/user pair', () => {
    expect(typingDocId('a_b', 'a')).toBe('a_b__a');
    expect(blockDocId('a', 'b')).toBe('a__b');
    expect(muteDocId('a', 'a_b')).toBe('a__a_b');
  });
});

describe('Phase 3 service writes (shapes rules accept)', () => {
  it('direct typing writes chat_typing with participants; community writes community_typing', async () => {
    await setTyping({ uid: 'test-buyer', roomId: 'test-buyer_test-seller', displayName: 'Test Buyer', participants: ['test-buyer', 'test-seller'] });
    let [ref, data] = setDoc.mock.calls[0] as unknown as [{ name: string; id: string }, Record<string, unknown>];
    expect(ref).toEqual({ name: 'chat_typing', id: 'test-buyer_test-seller__test-buyer' });
    expect(data).toMatchObject({ uid: 'test-buyer', typing: true, participants: ['test-buyer', 'test-seller'] });
    await setTyping({ uid: 'test-buyer', roomId: 'comm-1', displayName: 'Test Buyer' });
    [ref, data] = setDoc.mock.calls[1] as unknown as [{ name: string; id: string }, Record<string, unknown>];
    expect(ref).toEqual({ name: 'community_typing', id: 'comm-1__test-buyer' });
    expect(data.participants).toBeUndefined();
    await clearTyping('test-buyer', 'test-buyer_test-seller');
    expect(deleteDoc).toHaveBeenCalledWith({ name: 'chat_typing', id: 'test-buyer_test-seller__test-buyer' });
  });

  it('presence heartbeat writes own doc with state + expiry', async () => {
    await heartbeatPresence('test-driver', true);
    const [ref, data] = setDoc.mock.calls[0] as unknown as [{ name: string; id: string }, Record<string, unknown>];
    expect(ref).toEqual({ name: 'chat_presence', id: 'test-driver' });
    expect(data).toMatchObject({ uid: 'test-driver', state: 'online' });
    expect(data.expiresAt).toBeTruthy();
  });

  it('block/unblock, report and mute write the exact rule shapes', async () => {
    await expect(blockUser('test-buyer', 'test-seller')).resolves.toBe(true);
    const blockCall = setDoc.mock.calls[0] as unknown as [unknown, Record<string, unknown>];
    expect(blockCall[0]).toEqual({ name: 'chat_blocks', id: 'test-buyer__test-seller' });
    expect(blockCall[1]).toMatchObject({ blockerId: 'test-buyer', blockedId: 'test-seller' });
    await expect(unblockUser('test-buyer', 'test-seller')).resolves.toBe(true);
    expect(deleteDoc).toHaveBeenCalledWith({ name: 'chat_blocks', id: 'test-buyer__test-seller' });

    await expect(reportUser({
      reporterId: 'test-buyer', reportedId: 'test-seller',
      roomId: 'test-buyer_test-seller', reason: 'spam', messageId: 'm1', details: '  junk  ',
    })).resolves.toBe(true);
    const reportCall = addDoc.mock.calls[0] as unknown as [unknown, Record<string, unknown>];
    expect(reportCall[0]).toEqual({ name: 'chat_reports' });
    expect(reportCall[1]).toMatchObject({
      reporterId: 'test-buyer', reportedId: 'test-seller', reason: 'spam',
      messageId: 'm1', details: 'junk', status: 'open',
    });

    await expect(setChatMuted('test-buyer', 'test-buyer_test-seller', true)).resolves.toBe(true);
    const last = setDoc.mock.calls[setDoc.mock.calls.length - 1] as unknown as [unknown, Record<string, unknown>];
    expect(last[0]).toEqual({ name: 'chat_mutes', id: 'test-buyer__test-buyer_test-seller' });
    expect(last[1]).toMatchObject({ uid: 'test-buyer', muted: true });
  });
});
