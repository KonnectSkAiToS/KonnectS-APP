# Mock data for local testing

`npm run seed:mock` fills the **local emulators** with mock workers, customers
and Showcase portfolios, plus the reviews, bookings and saved workers that link
them. It never touches the live project: it refuses to run without
`MOCK_DATA_EMULATOR=1` and only talks to `127.0.0.1` emulator ports for
`demo-konnects`.

```bash
npm ci                                   # repo root
npm run emulators:start                  # terminal 1
MOCK_DATA_EMULATOR=1 MOCK_DATA_PASSWORD='<choose one, never commit>' \
  npm run seed:mock                      # terminal 2
cd konnects && VITE_USE_FIREBASE_EMULATORS=true npm run dev
```

Every account below uses the password you chose. Running the seed again
overwrites the same records. Restarting the emulators wipes everything, so
seed again afterwards. The data lives in `scripts/mock-data/data.mjs`, so edit
it there to add people or jobs.

## Workers

| Email | Name | Trade, district | What it tests |
|---|---|---|---|
| mock-priya@example.com | Priya Shah | Plumbing, SW11 | Verified, premium, before/after with extra photos |
| mock-tom@example.com | Tom Okafor | Electrical, SW4 | Verified, status Busy |
| mock-megan@example.com | Megan Price | Cleaning, SW9 | Verified, most reviews |
| mock-daniel@example.com | Daniel Kowalski | Carpentry, SE15 | Verification pending, 4-photo item |
| mock-aisha@example.com | Aisha Rahman | Painting, N1 | Featured, 5.0 rating |
| mock-liam@example.com | Liam Byrne | Handyman, E8 | Worker currently in **customer mode**; one item in trade "other"; 3.5 rating |
| mock-sofia@example.com | Sofia Marin | Heating, M14 (Manchester) | Far from London, to test the radius filter; exactly 1 review |
| mock-ravi@example.com | Ravi Patel | Locks & security, SW17 | Verified locksmith |
| mock-hannah@example.com | Hannah Clarke | Plumbing, SW11 | New worker: no portfolio, no reviews (empty states) |

## Customers

| Email | Name | District | What it has |
|---|---|---|---|
| mock-emma@example.com | Emma Wilson | SW11 | Saved Priya, Tom, Megan; a completed booking and an open job |
| mock-james@example.com | James Carter | N1 | Saved Aisha, Daniel; an accepted booking and an open job |
| mock-grace@example.com | Grace Adeyemi | SW9 | Saved Megan; a completed and a cancelled booking |
| mock-mohammed@example.com | Mohammed Ali | SW4 | A booking in negotiation with Tom |
| mock-olivia@example.com | Olivia Brown | M14 | Saved Sofia; an accepted booking |
| mock-noah@example.com | Noah Taylor | SE15 | New customer with nothing yet (empty states) |

## What gets written

- `users/{uid}` and its `public_profiles/{uid}` mirror. Ratings and review
  counts are averaged from the seeded reviews, so they always agree.
- A mobile number on every account (`+447700900100` and up, from Ofcom's
  reserved drama range), so the "Add your mobile number" prompt doesn't block
  sign-in. Real accounts must verify a number by SMS; the seed skips that.
- `login_index` entries for every username.
- 22 `portfolio_items` covering every trade. Their photos are real JPEGs in
  Storage at `portfolio/{uid}/{itemId}/`, drawn as labelled placeholders
  (trade, BEFORE / AFTER / PHOTO n, "MOCK DATA") so they can't pass for real work.
- `reviews`, `bookings` (pending, negotiating, accepted, completed,
  cancelled) and `users/{uid}/saved_workers`.

The seed writes with security rules disabled, like an admin would, because
clients may not set ratings, verified badges or past dates. Each document
still has the shape `firestore.rules` accepts, and the script checks each
portfolio item against the same limits before writing it.
