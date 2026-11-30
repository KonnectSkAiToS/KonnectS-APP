# bin/ — unused code moved here, not deleted

On 2026-11-30 the unused files and folders in this repo were moved here (with
`git mv`, so full history is preserved) instead of being deleted. Nothing in
`bin/` is imported, built, or deployed: the live support portal is
`support-portal/`, and `tsconfig.json` excludes `bin/` from type-checking.
Note: the live main app is currently built by Vercel from `konnects/` (the
Vercel project's Root Directory is set to `konnects`) — see "Restored" below.
The repo-root app (`src/`, `package.json`, `vite.config.ts`) is the intended
future live source, once the diverged files are merged and the Vercel Root
Directory is switched to the repo root.

To restore anything: `git mv bin/<path> <original-path>` (paths below), then
re-add any import that was removed with it. To delete it for good: `git rm -r
bin/<path>` — but only after confirming the live app still builds without it.

## What was deliberately NOT moved, and why

- `konnects/` — RESTORED the same day it was moved here: the Vercel project's
  Root Directory is `konnects`, so the live site at konnects.vercel.app is
  built from this folder, not from the repo root. It stays live until the
  diverged files are merged into root `src/` and the Vercel Root Directory is
  switched to the repo root. Do not move it to `bin/` again before then.
- `init` (root, `support-portal/`, and the copies now in `bin/`) — the build
  scripts run `node init`, so the root and `support-portal/` copies are live.
  The copy under `bin/konnects-support-portal/` moved with its folder and is
  dead.
- `support-portal/` — the live support portal (Firebase Hosting serves
  `support-portal/dist`).
- `.github/`, `firebase.json`, `firestore.rules`, `firestore.support.rules`,
  `firebase-applet-config.json`, `package.json`, `vite.config.ts`,
  `tsconfig.json`, root `index.html`, `server/` + `server.ts`, `supabase/`,
  `tests/`, `docs/`, `public/assets/`, `src/vite-env.d.ts` (Vite client
  types — global, never imported by name) — all live.
- Test files for live code (`src/features/admin/adminLogic.test.ts`,
  `src/features/profile/validation.test.ts`, `src/tests/*.test.ts`) — tests are
  not imported by name, but they belong to the live test suite and still run.

## Moved items

### 1. `konnects/` → `bin/konnects/` — RESTORED 2026-11-30, no longer in `bin/`
This folder (125 files, 18 MB, a full copy of the main app) was moved here
and then moved straight back the same day: the Vercel project's Root
Directory is `konnects`, so the live site is built from this folder — it is
not unused after all. Its useful code (admin panel, onboarding, profile,
reels) was already moved into root `src/` by PR #23 and merged 2026-11-30,
and 59 of its `src/` paths also exist under root `src/` (31 byte-identical,
28 diverged), but the Vercel build still runs from `konnects/` until the
diverged files are merged into root and the Root Directory is switched.
Do not move it here again before then.

### 2. `konnects-support-portal/` → `bin/konnects-support-portal/` (14 files)
A near-exact copy of `support-portal/` (only `src/lib.ts` differs — this copy
lacks the 2026-11-29 Firebase config fallback fix, so building from it would
bring back the blank white page). Evidence: zero references to
`konnects-support-portal` anywhere outside the folder itself; the live portal
is `support-portal/`. Restore with: `git mv bin/konnects-support-portal
konnects-support-portal`.

### 3. `fix.ts` → `bin/fix.ts`
One-off script (34 lines) that patched `src/components/ProfileView.tsx` by
string replacement. Evidence: referenced nowhere — no `package.json` script,
no workflow, no import. Restore with: `git mv bin/fix.ts fix.ts`.

### 4. `fix_v4.ts` → `bin/fix_v4.ts`
One-off script (26 lines) that patched the feedback modal in
`src/components/ProfileView.tsx`. Evidence: same as `fix.ts` — referenced
nowhere. Restore with: `git mv bin/fix_v4.ts fix_v4.ts`.

### 5. `public/index.html` → `bin/public-index.html`
The old Firebase Hosting default welcome page ("Welcome to Firebase Hosting"),
left over from when hosting pointed at `public/`. Evidence: referenced
nowhere; root `firebase.json` now serves `support-portal/dist`, and a fresh
`vite build` was verified to still output the real app (`dist/index.html`,
title "KonnectS | UK's All-In-One Super App…"), so removing it from `public/`
changes nothing. Restore with: `git mv bin/public-index.html
public/index.html`.

### 6. `src/utils/usernameUtils.ts` → `bin/src/utils/usernameUtils.ts`
`isUsernameTaken` plus a reserved-username list. Evidence: zero imports —
nothing in `src/` imports `usernameUtils` or `isUsernameTaken`. Restore with:
`git mv bin/src/utils/usernameUtils.ts src/utils/usernameUtils.ts`.

### 7. `src/components/MobileNumberGate.tsx` → `bin/src/components/MobileNumberGate.tsx`
Phone-number gate copied into the root app by PR #23 but never wired into
`App.tsx`. Evidence: zero imports in root code; and it could not be wired
as-is — root `firestore.rules` only lets a user write a `mobileNumber` equal
to their verified `phone_number` token claim, so the gate's free-typed number
would be rejected. The live phone flow is `PhoneVerification` /
`confirmPhoneCode`. Restore with: `git mv
bin/src/components/MobileNumberGate.tsx src/components/MobileNumberGate.tsx`.

### 8. `src/features/profile/ProfileOverview.tsx` → `bin/src/features/profile/ProfileOverview.tsx`
Profile overview screen from the `konnects/` copy. Evidence: zero imports in
root code and not exported from `src/features/profile/index.ts`. It was copied
for a ProfileView rewrite that has not happened. Restore with: `git mv
bin/src/features/profile/ProfileOverview.tsx
src/features/profile/ProfileOverview.tsx`.

### 9. `src/features/profile/EditProfileForm.tsx` → `bin/src/features/profile/EditProfileForm.tsx`
Profile edit form from the `konnects/` copy. Evidence: zero imports outside
`src/features/profile/`; it was only referenced by `ProfileOverview` (also
moved) and re-exported from the profile barrel (that export was removed with
the move). Restore with: `git mv
bin/src/features/profile/EditProfileForm.tsx
src/features/profile/EditProfileForm.tsx` and re-add its export to
`src/features/profile/index.ts`.

### 10. `src/features/profile/AvatarUploader.tsx` → `bin/src/features/profile/AvatarUploader.tsx`
Avatar upload component from the `konnects/` copy. Evidence: zero imports
outside `src/features/profile/`; it was only referenced by `ProfileOverview`
and `EditProfileForm` (both also moved) and re-exported from the profile
barrel (that export was removed with the move). Restore with: `git mv
bin/src/features/profile/AvatarUploader.tsx
src/features/profile/AvatarUploader.tsx` and re-add its export to
`src/features/profile/index.ts`.

### 11. `src/utils/tourState.ts` → `bin/src/utils/tourState.ts`, `src/utils/tourState.test.ts` → `bin/src/utils/tourState.test.ts`
Guided-tour completion helpers (`tourKey`, `isTourCompleted`) and their test.
Evidence: zero imports in root code — the root tour still uses its existing
localStorage logic. The test moves with the util so they stay together.
Restore with: `git mv bin/src/utils/tourState.ts src/utils/tourState.ts` and
`git mv bin/src/utils/tourState.test.ts src/utils/tourState.test.ts`.

### 12. `src/features/services/hooks/useThread.ts` → `bin/src/features/services/hooks/useThread.ts`
Chat-thread hook (Firestore thread query + `sendMessageSafely`).
Evidence: zero imports in root code — no component, hook or barrel references
`useThread`. Restore with: `git mv
bin/src/features/services/hooks/useThread.ts
src/features/services/hooks/useThread.ts`.

### 13. `src/hooks/useWorkerFormValidation.ts` → `bin/src/hooks/useWorkerFormValidation.ts`
Worker-form validation hook. Evidence: zero imports in root code — nothing in
`src/` references it. Restore with: `git mv
bin/src/hooks/useWorkerFormValidation.ts
src/hooks/useWorkerFormValidation.ts`.

### 14. `src/components/UserAvatar.tsx` → `bin/src/components/UserAvatar.tsx`
Avatar component copied into the root app by PR #23 but never wired in.
Evidence: zero imports in root code — nothing in `src/` references
`UserAvatar`. It is used in the live `konnects/` copy (`Header`,
`ProfileView`, `SettingsEditor`, `AvatarUploader`), which keeps its own
copy. Found by the 2026-11-30 double-check (two independent passes); moved
the same day. Restore with: `git mv bin/src/components/UserAvatar.tsx
src/components/UserAvatar.tsx`.

### 15. `src/features/profile/profilePhoto.ts` → `bin/src/features/profile/profilePhoto.ts`
Profile-photo upload helpers (`uploadProfilePhoto`, `savePhotoURL`) copied
into the root app by PR #23 but never wired in. Evidence: zero imports in
root code — its only importer was `AvatarUploader` (item 10, also in `bin/`).
It is used in the live `konnects/` copy, which keeps its own copy. Moving it
here also makes the archived `AvatarUploader.tsx`'s imports resolve inside
`bin/` again (its `UserAvatar` import resolves via item 14). Found by the
2026-11-30 double-check (two independent passes); moved the same day.
Restore with: `git mv bin/src/features/profile/profilePhoto.ts
src/features/profile/profilePhoto.ts`.

## Code changes made in the same pass (live code, not in bin/)

- `src/lib/loginIndex.ts` is now the single source of truth for
  `normalizeUsername` / `usernameKey`: trim, strip a leading `@`, lowercase.
  Previously `loginIndex` (trim + lowercase) and
  `src/features/profile/validation.ts` (trim + strip `@`, no lowercase) disagreed,
  so `@Alex` keyed as `u_alex` from the profile/registry path but `u_%40alex`
  from the login path. `src/features/profile/usernameRegistry.ts` no longer
  defines its own `usernameKey`; it imports both helpers from `loginIndex`,
  and `src/features/admin/adminService.ts` does the same. `validation.ts`
  keeps its own `normalizeUsername` for form validation only
  (`validateUsername` and its test).
- `VerificationStatus` is now one type in `src/types/index.ts`:
  `'unverified' | 'pending' | 'verified' | 'rejected' | 'in_progress'`.
  It previously excluded `'unverified'` even though real profiles carry it
  (`AdminDashboard` defaults to it). `src/features/admin/adminLogic.ts` now
  re-exports the shared type instead of defining its own narrower union.
  Widening is additive: every use is an `=== '…'` comparison or a
  `|| 'Unverified'` fallback, with no exhaustive switch.
- `docs/ADMIN_GUIDE.md` no longer says the admin panel "is built into the
  `konnects/` app" — it lives in the root app (`src/features/admin/`), and the
  rules section now points at the root `firestore.rules` only.
- `SECURITY_FIXES.md` was updated during the move and then reverted when
  `konnects/` was restored; it again says the stale copy lives in `konnects/`.
- `tsconfig.json` now excludes `bin/` (plus `node_modules`, `dist`) from
  type-checking, so archived code — whose relative imports point at
  `src/` paths that no longer sit next to it — is not checked as live code.
