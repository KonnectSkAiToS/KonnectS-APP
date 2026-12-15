# KonnectS chat testing — four role accounts

Everyone must be able to talk to everyone, based on their role. The four
test accounts are **Test Driver, Test Cleaner, Test Seller, Test Buyer**,
and all 6 direct pairs must work both ways, plus all four in community chat:

Driver↔Cleaner · Driver↔Seller · Driver↔Buyer · Cleaner↔Seller ·
Cleaner↔Buyer · Seller↔Buyer · all four in community

Role mapping in profile fields (there is no driver/seller/buyer enum):
Driver = worker, `workerType: cab_owner`; Cleaner = worker,
`workerType: cleaner`; Seller = worker mode, `workerType: other`
(listing needs worker mode); Buyer = user mode. Chat itself has no
role/mode gate — only a real (non-anonymous) account.

Mode matrix (one account is both user and worker; `isWorkerMode` is only
the current hat): **Worker↔Worker, User↔User, Worker↔User and
User↔Worker must all chat both ways**, direct and community, with
unread/Seen working and nobody needing to switch mode to talk. The
people directory lists worker-mode and user-mode people alike, and a
failed profile mirror must never block the directory. The rules test
covers this with explicit worker-mode and user-mode accounts (including
a worker currently in user mode); the seed script also creates
**Test User Two** so User↔User can be checked manually (Driver↔Cleaner
covers Worker↔Worker).

## Automated tests (CI, emulator only — no production accounts)

```bash
npm run test:rules   # tests/rules/chat-four-accounts.rulestest.ts + existing rules tests
npm test             # konnects unit tests incl. chatService + geminiService
```

The rules test seeds the four labelled accounts in the Firestore emulator
(project `demo-konnects`, fake `@example.com` emails, no passwords) and
checks: all 6 pairs both ways, third-party cannot read a private thread,
inbox query per role, community post/read for all four, anonymous blocked,
empty/over-long/forged/mis-addressed messages rejected, retry with the
same client message ID cannot overwrite, latest-first pagination
(60 direct / 110 community, load older), and realtime delivery.

## Manual test with real sign-in (local emulators only)

Never create these accounts on the live site/project. Local only:

```bash
npm ci
npm run emulators:start          # terminal 1: Auth 9099, Firestore 8085, Storage 9199
CHAT_TEST_EMULATOR=1 CHAT_TEST_PASSWORD='<choose one, never commit>' \
  npm run seed:chat-test         # terminal 2: creates the 4 accounts
cd konnects && VITE_USE_FIREBASE_EMULATORS=true npm run dev
```

Sign in as each test account (`test-driver@example.com`,
`test-cleaner@example.com`, `test-seller@example.com`,
`test-buyer@example.com`, `test-user-two@example.com`) and check every
pair above plus Worker↔Worker (Driver↔Cleaner) and User↔User
(Buyer↔User Two) without switching mode, community chat,
AI quick replies, phone/email blocking, a >50-message thread
(latest + Load older), failed-send Retry with no duplicates, and
emoji/long messages (1000-char cap), WhatsApp-style green unread badges
(right of inbox row under the time, Inbox header, top-right of the
floating Inbox button, capped 99+) clearing when a thread is opened,
single-tick seen state on your own messages (grey ✓ Not seen = stored,
recipient hasn't read; blue ✓ Seen = recipient read; no double ticks),
and real names + role chips (Driver/Cleaner/Seller/Buyer) in the inbox,
people directory and thread header.

Phase 2 model: each direct message carries `readBy` (sender only at
create); the recipient marks read with a status-only update
(`readBy` + `readAt`) that firestore.rules restricts to exactly the two
participants — text/participants cannot be edited that way, and nobody
can forge a read for someone else. Unread counts are derived from
`readBy` over the latest 200 messages addressed to you, so there is no
separate conversation document to diverge from the messages. Legacy
messages without `readBy` count as unread until the thread is opened.

## Phase 3 (typing / presence / block / report / mute)

Rules tests (`Phase 3 typing, presence, block, report, mute` in
`tests/rules/chat-four-accounts.rulestest.ts`) cover: direct typing readable
only by the counterpart (third party cannot get or list it), typing/presence
forgery and far-future/past expiry rejected, community typing for all four
roles, presence self-only with signed-in read, symmetric block (blocked →
blocker and blocker → blocked both rejected, other pairs unaffected, block
doc private, unblock restores both ways), report forgery/third-party read/
edit rejected, and mute isolation (other participant cannot read/change it
and has no mute of their own). Unit tests cover typing/presence expiry
helpers, muted-unread totals and the exact write shapes.

Manual check (emulators, two accounts): type in a direct thread and see
"typing…" appear/disappear within ~5s; community typing shows names; green
dot + Online/Last seen in header, inbox and people chips; thread menu
(⋮) mute greys the unread badge and drops it from totals; report sends with
a reason; block pauses direct messages both ways until unblock. Design,
privacy and the server-moderation follow-up: `docs/CHAT_SAFETY.md`.
