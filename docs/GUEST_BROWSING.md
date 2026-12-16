# Browse first, sign in to act

Visitors never see a login wall. On first load the app starts a **silent guest session**
(Firebase Anonymous Auth) and shows the app. Signing in is asked for only when someone
tries to do something. A "Sign in" button in the top bar is the other entry point; its form
has a "Create account" button.

## One-time setup (Firebase Console)

Enable **Authentication → Sign-in method → Anonymous** on every project the app runs on
(dev and production). If it is off, the app falls back to the old login screen, where the
"Explore as Guest" button shows "Guest browsing is not switched on yet".
The emulators have it on already.

Anonymous users pile up in Authentication. Upgrading to Identity Platform lets you set
automatic clean-up of old anonymous accounts.

## What a guest can and cannot do

| Guest can | Needs an account (opens the sign-in prompt) |
|---|---|
| Browse Home, Showcase, Marketplace, Services, Rides | Book a service, ride or fetch |
| Search, filter, open listings, profiles and reels | Buy, add to cart, make an offer |
| Read community boards | Chat, open the Inbox |
| | Sell, post, offer services (also needs worker mode) |
| | Save items, like, comment, review, vote, RSVP |
| | SOS, report an issue, ask the Gemini assistant |
| | Profile and Workspace tabs |

The rules enforce this, not the UI: anonymous users can read public data (`isSignedIn()`)
and every write needs `isRealUser()`. See `tests/rules/launch-additions.rulestest.ts`
("guest browsing").

## How the gate works

- `requireAccount()`, `requireUserMode()` and `requireWorkerMode()` in
  `konnects/src/contexts/AuthContext.tsx` return `true` for a real account. For a guest they
  open the "Create a free account" prompt and return `false`. Call one before any action.
- Pass an **intent** to be taken back after signing in:
  `requireUserMode('book', { kind: 'book-service', tab: 'services', payload: { ... } })`.
  The intent lives in `sessionStorage` for 30 minutes (so it survives an email-link or
  email-verification round trip) and is dropped if the guest closes the prompt.
- The view that owns the action picks it up with `useResumeIntent(kind, handler)`
  (`features/auth/useResumeIntent.ts`). Resumed today: chat, book a service, marketplace
  offer and cart. After onboarding the app returns to the intent's tab instead of Profile.
- To resume a new action: add its kind to `IntentKind` in `features/auth/pendingIntent.ts`,
  pass the intent at the gate, and add a `useResumeIntent` call in the view.
