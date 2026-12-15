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
`test-buyer@example.com`) and check every pair above, community chat,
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
