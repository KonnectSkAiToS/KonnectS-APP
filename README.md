# KonnectS

UK "super app": marketplace, local services, rides, worker verification, real-time chat and a Gemini-powered assistant.

**Stack:** React 19 + TypeScript + Vite, an Express server (`server.ts`) for Gemini/AI routes, Firebase Authentication and Cloud Firestore for application data.

## Getting started

```bash
npm ci
cp .env.example .env      # add GEMINI_API_KEY
npm run dev               # http://localhost:3000
npm test                  # vitest
npm run lint              # tsc + eslint (includes firestore.rules lint)
npm run test:rules        # Firestore rules tests (needs Java + internet to fetch the emulator; ~45 cases)
```

## Security model (please read before deploying)

- **Firestore rules** (`firestore.rules`) are the real access control; the Firebase web config is public by design.
  Deploy them with `firebase deploy --only firestore:rules`. Trust fields (`rating`, `reviewCount`, `verificationStatus: verified`,
  `isPremiumWorker`, `featured`) can only be set by an admin/server. Grant admin with a custom claim `admin: true`.
- **API server**: every `/api/*` route requires a Firebase ID token (`Authorization: Bearer ...`, attached automatically by
  `src/lib/apiAuth.ts`) and is rate limited. Set `NODE_ENV=production` in deployment.
- **Demo mode**: demo personas and simulated sign-in only auto-provision in dev builds. Set `VITE_ENABLE_DEMO_ACCOUNTS=true`
  to allow demo personas elsewhere, or `VITE_DISABLE_SIMULATED_LOGIN=true` to turn off simulated/guest sign-in.
- `ALLOW_UNAUTHENTICATED_API=true` bypasses API auth for local development only and is ignored when `NODE_ENV=production`.
