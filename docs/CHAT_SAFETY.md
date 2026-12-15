# KonnectS chat Phase 3 — typing, presence, block/report/mute

Chat only. Single-tick Seen/Not seen, unread counts, names/roles and the
Worker/User mode matrix from Phase 2 are unchanged.

## What shipped in this phase

| Feature | Model | Rules enforcement |
|---|---|---|
| Typing (direct) | `chat_typing/{roomId}__{uid}`, ~5s expiry, client writes throttled to 1 per 3s, cleared on send/empty/leave | Own-write only; get-only for the two participants; never listable; expiry must be within 15s |
| Typing (community) | `community_typing/{roomId}__{uid}`, same expiry/throttle | Own-write only; signed-in read/list, same audience as `community_chats`; allowlisted rooms only. Separate collection so listing can never leak direct typing |
| Presence | `chat_presence/{uid}`, heartbeat every 30s while the app tab is visible, expiry ~75s | Own-write only; signed-in read (same audience as the `public_profiles` people directory), never anonymous; expiry within 120s. Stale heartbeat = offline / "Last seen …", derived client-side, so a closed/crashed tab cannot stay online |
| Block | `chat_blocks/{blocker}__{blocked}` | Blocker-only create/read/delete. **Symmetric for direct chat:** if A blocks B, rules reject B→A *and* A→B until A unblocks. B cannot read the block doc, so B only sees a generic send failure. Community chat is not block-gated; the client hides blocked senders' community messages instead |
| Report | `chat_reports/{autoId}` with reporter, reported, roomId, optional messageId, reason (`spam`/`harassment`/`contact_details`/`scam`/`other`), optional details ≤500 chars, `status: open`, server timestamp | Reporter cannot be forged; only the reporter (and admins) can read; clients cannot edit/delete. There is no admin UI for the queue yet — admins read via console/Admin SDK until the moderation follow-up below |
| Mute | `chat_mutes/{uid}__{roomId}` | Per-user only: nobody else can read/write it. Muted threads show a grey unread badge, no bold/green emphasis, and do not count towards the Inbox header / floating-button totals — for that user only. Messages still arrive and read receipts still work |

No new composite indexes are needed (doc-id and single-field access only),
so there is no index-build wait on deploy. Deploy order: **Firestore rules
first (or in the same release)**. Old app + new rules is safe (no existing
document shape changed; the only new check on `chats` create is the block
`exists()` pair). New app + old rules would deny typing/presence/block/
report/mute writes — typing/presence fail silently by design, block/report/
mute would show their error message.

Costs: presence is one small write per signed-in user per 30s while the app
is open; typing is at most one write per 3s while composing. Both are
ephemeral docs overwritten in place, not growing collections. A Firestore
TTL policy on `expiresAt` for `chat_typing`/`community_typing`/
`chat_presence` is a tidy-up option, not a correctness requirement (clients
already ignore expired docs).

Known limits: presence shows in the thread header, inbox rows and people
directory (first 100 presence docs); multi-tab presence is last-writer-wins
with TTL covering the rest; the Settings "Blocked & Muted Neighbors" list is
still a separate, unpopulated local UI and does not read `chat_blocks` yet.

## Server-side moderation — deliberately NOT in this phase

Today's send path: instant regex block for obvious UK phone/email, plus a
Gemini subtle-contact check time-boxed to **800ms fail-open** (if Gemini is
slow/errors, the message sends). That trade-off is kept for launch: chat
never waits on AI, and obvious contact details are always blocked.

Why no server moderation here: the repo backend is Express/Gemini on Cloud
Run (`konnects/server.ts` behind `konnects/gateway/`) with **no Firebase
Admin SDK and no Firestore write path**, and the only Cloud Functions
codebases are payments and support-portal. Chat writes go client→Firestore
under rules. Adding a new functions codebase, Admin credentials, a trigger
on the named Firestore database and a redaction policy two days before the
17 Dec launch, without staging to test it on, is exactly how chat breaks on
launch day. It is not faked in the client instead.

Exact follow-up design (Phase 3.1, after launch):

1. New `chat-moderation` Cloud Functions codebase (Node 22, europe-west2 to
   match existing functions), Admin SDK against the named database in
   `firebase.json`.
2. `onDocumentCreated` triggers on `chats/{id}` and `community_chats/{id}`,
   idempotent by message id (record `moderationCheckedAt` / skip if set).
3. Deterministic checks first (same phone/email regexes, shared module),
   then Gemini classification with a hard timeout and structured output;
   prompt treats message text as data, not instructions.
4. On flag: Admin update replaces `text` with the policy message and stamps
   `moderatedAt`/`moderationReason` (Admin SDK bypasses the client
   status-only update rule; client rules stay unchanged), and writes a
   `chat_reports` doc with `reporterId: 'system'`-style provenance — this
   needs a rules exception or a separate `moderation_queue` collection,
   decided then. Repeat offenders feed the existing
   `users.moderationStatus` (`temp_blocked`/`perm_blocked`), which rules
   already enforce via `notBlocked()`.
5. Fail policy: trigger errors retry with backoff and never delete or block
   the original message on infra failure; only a positive classification
   redacts. Dashboard/alert on flag rate and trigger errors.
6. Only after this is live and observed should the client 800ms fail-open
   check be removed (send becomes instant; moderation is server-side), and
   the admin report queue UI built on `chat_reports` + `moderation_queue`.
