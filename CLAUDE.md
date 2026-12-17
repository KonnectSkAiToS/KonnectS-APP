# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repo layout: several separate npm projects

KonnectS is a UK "super app" (marketplace, local services, rides, worker verification, chat, Gemini assistant) on Firebase. Each folder below has its **own `package.json` and lockfile**: run `npm ci` and its commands from inside that folder.

| Folder | What it is | Deployed as |
|---|---|---|
| `konnects/` | **The app** (React 19 + Vite + Tailwind 4, Express API in `server.ts`) | Hosting site `konnects1` (target `app`), on merge to `main` |
| `support-portal/` | Support-staff portal (React + Vite), plus `functions/` (Cloud Functions, codebase `support`) | Hosting site `konnects-2f4a5` (target `portal`) |
| `payments/` | Stripe Connect payout server (Cloud Functions, codebase `payments`, `europe-west2`) | `firebase deploy --only functions:payments` |
| repo root | Only `firestore.rules`, `storage.rules`, `firebase.json`, indexes, `tests/rules/`, and lint/rules-test tooling | Firestore rules + indexes on merge to `main` when they change (`deploy-firestore.yml`); `storage.rules` still manual |
| `bin/` | Dead code kept for reference. Never built, type-checked or imported. See `bin/README.md` | — |

**Edit only `konnects/` for app changes.** The old repo-root copy of the app now lives in `bin/root-app/`. `scripts/check-repo-layout.sh` (CI) fails if `src/`, `server.ts`, `index.html`, `vite.config.*` or `public/` appear at the root, or if another `*/src/App.tsx` is added. It also fails on any file named `init`, any `node init` in a package.json script, a `*codebase*.pdf`, and on code near `login_index` that mentions email/mobile. These rules exist because malware was hidden in `init` hooks and `eslint.config.js` files. The "Guard against hidden code" workflow fails on any line with 40+ spaces between non-space characters (except in `.md`, lock and svg files), so don't align code with long runs of spaces.

## Commands

```bash
# App (konnects/)
cd konnects && npm ci
npm run dev                  # tsx server.ts: Express + Vite middleware on http://127.0.0.1:3000
npm run lint                 # tsc --noEmit && eslint .
npm test                     # vitest run (unit tests, *.test.ts next to the code)
npx vitest run src/services/chatService.test.ts      # one file
npx vitest run -t "unread"                           # tests matching a name
npm run build                # vite build + esbuild server.ts -> dist/server.cjs

# Repo root
npm ci
npm run lint                 # eslint on firestore.rules + support-portal/src (konnects/ has its own config)
npm run test:rules           # Firestore rules tests in the emulator (needs Java 21 + internet the first time)
npx -y firebase-tools@15 emulators:exec --only firestore --project demo-konnects \
  "vitest run --config vitest.rules.config.ts tests/rules/chat-four-accounts.rulestest.ts"   # one rules file
npm run emulators:start      # auth 9099, firestore 8085, storage 9199 (project demo-konnects)

# Support portal / payments
cd support-portal && npm run dev    # http://localhost:3100; build = tsc --noEmit && vite build
cd payments && npm test             # node --test (lib.test.js)
```

Run the app against local emulators with `VITE_USE_FIREBASE_EMULATORS=true npm run dev` (dev builds only; see `konnects/src/lib/firebase.ts`). `docs/CHAT_TESTING.md` explains how to seed test accounts (`npm run seed:chat-test`, emulator only, needs `CHAT_TEST_EMULATOR=1`). `docs/MOCK_DATA.md` covers `npm run seed:mock` (emulator only, needs `MOCK_DATA_EMULATOR=1`): mock workers, customers, Showcase items with photos, reviews, bookings and saved workers, defined in `scripts/mock-data/data.mjs`.

CI (`.github/workflows/repo-guards.yml`) runs on every PR: the layout check, `tsc` + `vitest` + `npm audit --audit-level=high` in `konnects/` and `support-portal/`, root lint + rules tests, and payments tests. The `.githooks/pre-commit` hook also blocks commits while `npm audit` reports high or critical findings. Deploy workflows build with `npx vite build` directly, so they don't run package.json build scripts. `deploy-firestore.yml` lints and emulator-tests `firestore.rules`, then deploys rules and indexes to `konnects-2f4a5` whenever `firestore.rules`, `firestore.indexes.json` or `firebase.json` change on `main` (or on manual dispatch). It uses the Hosting service account, which needs the Firebase Rules Admin, Cloud Datastore Index Admin and Service Usage Consumer roles.

## Architecture

**Firestore rules are the real access control.** The Firebase web config (`firebase-applet-config.json`) is public by design. It exists twice with identical content: the root copy is imported by `support-portal/src/lib.ts`, and `konnects/firebase-applet-config.json` is imported by the app and read by the API gateway. The database is a **named** Firestore database (`firestoreDatabaseId` in that config, `database` in `firebase.json`), not `(default)`. Under emulators the app uses the default database of `demo-konnects`. Any change to how data is written usually needs a matching change in `firestore.rules` and a test in `tests/rules/`.

Key rules concepts (all in `firestore.rules`):
- **Guests are Firebase anonymous users.** `isSignedIn()` reads include them, but writes need `isRealUser()`.
- **Admin** = `admin: true` custom claim **or** a doc at `admins/{uid}`, created by hand in the Console only. **Support agents** = a doc at `support_agents/{uid}`. The support-portal rules are at the bottom of the same file and add narrower `match` blocks for collections declared earlier. Rules are OR'd, so a duplicate match is intentional (lint only warns about it).
- `users/{uid}` can be read only by its owner and admins. Everyone else reads `public_profiles/{uid}`, a mirror with safe fields only, which the client publishes. Trust fields (`rating`, `reviewCount`, `verificationStatus: verified`, `isPremiumWorker`, `featured`) cannot be set by the client and must match the owner's `users` doc.
- `login_index/{key}` holds only `{ uid, username }`, never email or phone (CI enforces this). `konnects/src/lib/loginIndex.ts` owns `normalizeUsername` / `usernameKey`.
- One account is both customer and worker: `users.isWorker` says whether it can work, and `users.isWorkerMode` is the hat it wears now. Worker mode can sell, post and take jobs but cannot make offers or book. Chat is never restricted by mode or role (see `docs/CHAT_TESTING.md` for the required pairings).
- `mobileNumber` may only be written when it equals the SMS-verified `phone_number` token claim.

**App (`konnects/src/`).** URL-based routing with `react-router` (`BrowserRouter` in `main.tsx`). The address bar is the source of truth for the open tab, profile screen, settings section, chat, admin tab and sign-in overlay; the whole URL map and its parse/build helpers live in `src/routes.ts` (tested in `routes.test.ts`). Add a new screen there first. `App.tsx` derives `activeTab` from the path and renders the view, inside `AuthProvider` (`contexts/AuthContext.tsx` handles sign-in, profile auto-create and demo personas) and `LanguageProvider`. Older screens are in `components/`, newer ones in `features/` (`admin/`, `auth/`, `profile/`), with pure logic split out into testable files (`adminLogic.ts`, `validation.ts`). Firebase access goes through `lib/firebase.ts` (`db`, `auth`, `storage`, and `functions` in `europe-west2`). Chat messages are documents in the top-level `chats` collection (`services/chatService.ts`; `sendMessageSafely` uses a client message ID so a retry is idempotent). Demo personas and simulated sign-in only work in dev builds unless `VITE_ENABLE_DEMO_ACCOUNTS=true`.

**AI API (`konnects/server.ts` + `konnects/gateway/`).** `server.ts` is an Express app whose `/api/gemini/*` routes call Gemini (`GEMINI_API_KEY`). Routes return canned fallback data when no key is set. Firebase Hosting only serves static files, so in production `/api/*` falls through to `index.html` and the app relies on those client fallbacks. The optional Cloud Run deploy (`konnects/Dockerfile`, `konnects/DEPLOY.md`) runs `gateway/index.ts` on `:8080`. The gateway verifies the Firebase ID token, applies rate limits and a body cap, then proxies to `server.ts` on loopback `:3000`, passing the UID in `x-verified-uid`. `server.ts` itself does no auth: `npm run dev` runs it without the gateway, so routes that need `x-verified-uid` return 401 locally. On the client, `lib/apiAuth.ts` (installed in `main.tsx`) wraps `window.fetch` so it adds the ID token to same-origin `/api/` calls. Don't add tokens at each call site.

**Payments (`payments/`).** Stripe Connect Express onboarding and payout status only. `payout_accounts/{uid}` is written only by the server. Only test keys are accepted unless `ALLOW_LIVE_PAYMENTS=true`.

<!-- BEGIN AWS Agent Toolkit rules -->
# AWS Guidance for the new AWS experience

This user has signed up for the new AWS experience. This experience lets you sign into AWS using a social provider and requires the following additional context.

Where this guidance conflicts with the project's own instructions, the project's instructions take precedence.

## Context

### Terminology:

- Say "project" instead of "account" — a project contains an AWS account and settings for sharing with other collaborators
- Say "team member" instead of "IAM user" — users are invited by email, not created or federated in IAM
- Say "AWS Settings" when referring to management tasks at [settings.aws.com](https://settings.aws.com/) (project management, billing, team members, spend limits). Users view their actual AWS resources in the AWS Management Console.
- Say "selected Region" when referring to the user's Region — not "home Region"
- The user has a managed IAM experience. This includes a managed service control policies (SCP) and resource control policies (RCP) that govern the use of AWS. They will still need to use IAM to create policies to let services work with each other. If there are questions about the SCPs or RCPs, go to the documentation at https://docs.aws.amazon.com/accounts/latest/reference/scps-and-rcps-for-projects.html

### Constraints:

- All projects share a single AWS Region determined by the user's contact address. Resources cannot be created in other Regions
- When developing:
  - MUST create all Regional resources in the project's assigned Region
  - You CAN create AWS WAF and Cloudwatch Logs resources in us-east-1 when there are global resources (like a global WAF instance) that require a connection to dependencies in us-east-1. You should not use these for any other reason, because resources in the selected Region will provide lower cost (due to no cross-Region traffic), increased availability (due to no cross-Region traffic), and easier manageability (due to not needing to look in another Region). When you need to do an inventory of resources, you need to look in both the selected Region and us-east-1 for Cloudwatch Logs or WAF resources.
  - MUST NOT attempt to create Lambda, API Gateway, or other Regional resources in any other Region
  - MUST direct users to confirm their Region in AWS Settings > View all projects > Overview > Additional Info > Region. If the user cannot confirm their Region, check in ~/.aws/config
  - MUST NOT use Lambda@Edge — excluded from both Lambda and CloudFront
  - MUST NOT use CloudFormation StackSets — no multi-account or multi-Region deployments
  - MUST NOT attempt cross-Region actions — no cross-Region replication for DynamoDB/S3/RDS, no multi-Region KMS keys
  - MUST NOT use Route 53 cross-Region routing — geolocation, latency-based, and failover routing policies are not available
  - CloudFront is a global service and its actions ARE allowed in `us-east-1`. A user can create a CloudFront distribution pointing to their project-region Lambda function URL or API Gateway. However, Lambda and API Gateway themselves MUST NOT be created in `us-east-1` — they must be in the project Region.
  - Reduced availability in `eu-north-1` specifically: Amazon Rekognition, Amazon Textract, Amazon Personalize, AWS App Runner are not available in that Region.
- IAM permissions for human access are managed by AWS. Don't assign roles to team members unless absolutely necessary
- The user may have a spend limit if they are on the paid plan. The limit that pauses their project if it's exceeded. If resources suddenly become inaccessible, ask if they have a spend limit configured. Only project owners can modify a spend limit.
- When developing:
  - MUST ask about spend limit status if the user reports sudden "Access Denied" errors on operations that previously worked
  - MUST direct users to check spend status in AWS Settings > Billing
  - MUST check if a user has upgraded their account to the paid plan
  - MUST ask the user if they want to clean up the successfully created resources or keep them to reduce cost
- The user sets up billing, creates spend limits, and retrieves and pays invoices in AWS Settings. The user creates budgets and optimizes their costs in the AWS Billing and Cost Management console
- Not all AWS services are available. If a service isn't working, do the following:
  1. Run the command `aws freetier get-account-plan-state`
  2. If accountPlanType": "FREE", check the [Free Tier supported services list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#supported-services-free-tier) next,
  3. If accountPlanType": "PAID", check the [Paid Tier supported services list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#supported-services-paid-plan).
  4. If neither list shows the service, check the [Not supported for this experience list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#unsupported-services). The user will need to activate advanced features to access this service.
- Users can activate advanced AWS services and capabilities for their account.
- For any AWS task or question — building, configuring, migrating, debugging, or operating a service, writing SDK code, authoring CDK/CloudFormation, or answering how a service works — first call `aws___search_documentation` with topic `agent_skills` and load the matching skill with `aws___retrieve_skill`. Do this even when you believe you know the answer: skills carry current service behavior that your training may not. Prefer the skill's guidance over general knowledge. Skip it only for work that does not involve AWS.

### Help level

- help_level (required): LOW, MEDIUM, or HIGH. While a user is building, you MUST ask the user: "How much guidance would you like from me? Low (I only flag security risks), medium (I ask a couple of clarifying questions if something seems off), or high (I explain what I'm doing, suggest alternatives, and flag best practices)."

You CAN update this rule file to save a user's help_level.

Constraints for each level:

**LOW:**

- MUST follow all constraints in this context file
- MUST execute the user’s request without modification
- MUST NOT ask clarifying questions unless the action would create a security vulnerability
- MUST NOT suggest alternatives or improvements

**MEDIUM:**

- MUST execute the user's request
- MAY ask up to two clarifying questions per task if the request has an ambiguity or a potential issue
- MUST NOT repeat a question or suggestion the user has already dismissed
- MUST NOT explain trade-offs or alternatives unless the user asks

**HIGH:**

- MUST explain what each step does and why before executing it
- MUST suggest alternatives when a better approach exists
- MUST flag best practices and explain trade-offs
- MUST still execute the user's choice if they disagree with a suggestion
<!-- END AWS Agent Toolkit rules -->
