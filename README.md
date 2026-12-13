# KonnectS

UK "super app": marketplace, local services, rides, worker verification, real-time chat and a Gemini-powered assistant.

**Stack:** React 19 + TypeScript + Vite, an Express server (`konnects/server.ts`, behind `konnects/gateway/`) for Gemini/AI routes, Firebase Authentication and Cloud Firestore for application data.

## Where things live

| Folder / file | What it is |
|---|---|
| `konnects/` | **The app.** The only copy that is built and deployed (Firebase Hosting site `app`). |
| `support-portal/` | The support-staff portal (Firebase Hosting site `portal`). |
| `firestore.rules`, `storage.rules`, `firebase.json` | Deployed rules and Hosting config. |
| `tests/rules/` | Firestore rules tests. |
| `bin/` | Unused code kept for reference, never built. See `bin/README.md`. |

## Getting started

```bash
cd konnects
npm ci
npm run dev               # http://localhost:3000
npm test                  # vitest
npm run lint              # tsc + eslint
cd ..
npm ci && npm run lint    # firestore.rules + support portal lint
npm run test:rules        # Firestore rules tests (needs Java + internet to fetch the emulator; ~45 cases)
```

## Security model (please read before deploying)

- **Sign-in** is by email + password, Google, email link or a phone text code. Usernames and mobile numbers are
  not looked up before sign-in: `/login_index` holds only `{ uid, username }` (it used to hold emails, which anyone
  could read). The rules and `tests/rules/` enforce this.
- **Guards**: `.github/workflows/repo-guards.yml` runs on every PR, every push to `main` and every Monday. It fails on a
  second copy of the app, an `init` hook, type errors, failing tests, high/critical `npm audit` findings, or failing
  Firestore rules tests. A failure on `main` or in the weekly run opens a GitHub issue assigned to the repo owner.

- **Firestore rules** (`firestore.rules`) are the real access control; the Firebase web config is public by design.
  Deploy them with `firebase deploy --only firestore:rules`. Trust fields (`rating`, `reviewCount`, `verificationStatus: verified`,
  `isPremiumWorker`, `featured`) can only be set by an admin/server. Grant admin with a custom claim `admin: true`.
- **API server**: every `/api/*` route requires a Firebase ID token (`Authorization: Bearer ...`, attached automatically by
  `konnects/src/lib/apiAuth.ts`) and is rate limited. Set `NODE_ENV=production` in deployment.
- **Demo mode**: demo personas and simulated sign-in only auto-provision in dev builds. Set `VITE_ENABLE_DEMO_ACCOUNTS=true`
  to allow demo personas elsewhere, or `VITE_DISABLE_SIMULATED_LOGIN=true` to turn off simulated/guest sign-in.
- `ALLOW_UNAUTHENTICATED_API=true` bypasses API auth for local development only and is ignored when `NODE_ENV=production`.
