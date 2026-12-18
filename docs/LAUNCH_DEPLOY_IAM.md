# Launch deploy: IAM roles, checking Actions, and smoke test

KonnectS deploys from GitHub Actions on every merge to `main`. Merged is not
live: a feature is live only when its deploy workflow below is green **and**
the smoke test at the end passes.

| What | Workflow (Actions tab) | Trigger |
| --- | --- | --- |
| App + Support Portal hosting | **Deploy to Firebase Hosting on merge** | every push to `main` |
| Firestore rules + indexes (+ Storage rules) | **Deploy Firestore rules and indexes** | push to `main` touching `firestore.rules`, `firestore.indexes.json`, `storage.rules`, `firebase.json`, or the workflow itself; also runnable by hand (Run workflow) |
| CI guards (layout, app, portal, rules, payments, support-functions) | **Repo guards** | every pull request and every push to `main` |

Firestore target is the **named** database
`ai-studio-konnects-87071890-8411-47d0-a7f8-ca5231d684c3` (set in
`firebase.json`), never `(default)`. Project: `konnects-2f4a5`. Hosting sites:
app = `konnects1`, portal = `konnects-2f4a5` (`.firebaserc` targets).

## 1. IAM roles Kamal must grant (one-time)

Both deploy workflows use the same service account, stored in the GitHub
secret `FIREBASE_SERVICE_ACCOUNT_KONNECTS_2F4A5`. Never paste that secret's
value into chat, code, or issues.

Grant that service account these roles in Google Cloud IAM:

| Role (console name) | Role ID | Why |
| --- | --- | --- |
| Firebase Rules Admin | `roles/firebaserules.admin` | Publish Firestore **and** Storage security rules |
| Cloud Datastore Index Admin | `roles/datastore.indexAdmin` | Create/update Firestore indexes on the named database |
| Service Usage Consumer | `roles/serviceusage.serviceUsageConsumer` | Lets the Firebase CLI check/enable the APIs it calls |
| Firebase Hosting Admin | `roles/firebasehosting.admin` | Hosting deploy — check it is already there; do not remove it |

If a Storage-rules deploy ever fails naming a storage permission, also add
**Firebase Storage Admin** (`roles/firebasestorage.admin`) and re-run; do not
grant Owner/Editor instead.

### Console steps

1. Firebase console → project **konnects-2f4a5** → Project settings →
   Service accounts: note the service account email used for the GitHub
   secret (the `client_email` inside that secret's JSON — read the email
   only, never share the private key).
2. Google Cloud console → same project → **IAM & Admin → IAM**.
3. Find that service account in the principals list → pencil (Edit
   principal) → **Add another role** for each role in the table above →
   Save. (If it is not listed: **Grant access**, paste the email, add the
   roles, Save.)
4. Wait a few minutes for IAM to propagate.
5. Also confirm these APIs are enabled (APIs & Services → Enabled APIs):
   Firebase Rules API, Cloud Firestore API, Service Usage API, Firebase
   Hosting API. Enable any that are missing.
6. Re-run the failed deploy: GitHub → Actions → **Deploy Firestore rules
   and indexes** → Run workflow → branch `main`. Do not merge anything new
   just to retrigger it.

## 2. How to check Actions are green

1. GitHub → **KonnectSkAiToS/KonnectS-APP → Actions**.
2. For the latest commit on `main`, open each run and confirm a green tick
   on **every** job, not just the run title:
   - **Repo guards**: layout, app, portal, rules, payments,
     support-functions all green. (The `notify` job only runs on failure.)
   - **Deploy to Firebase Hosting on merge**: `build_and_deploy` green.
   - **Deploy Firestore rules and indexes**: `deploy` green. Its log's
     deploy step must show the named database
     `ai-studio-konnects-87071890-8411-47d0-a7f8-ca5231d684c3`; if it ever
     says `(default)`, stop and fix `firebase.json` before trusting it.
3. A red job: open it, read the first failing step (type check, unit tests,
   audit, lint, rules tests, or deploy), and fix that on a branch — never
   merge over a red `app` or `rules` job again.
4. PR preview deploys (**Deploy to Firebase Hosting on PR**) are previews
   only; they never prove the live site changed.
5. New Firestore indexes can take minutes to build after a green deploy;
   a query needing one may error until the index shows **Enabled** in
   Firebase console → Firestore → Indexes (named database).

## 3. Smoke test after both deploys are green

Use a real phone/browser, not just the Actions ticks:

1. Open https://konnects.uk and https://konnects1.web.app — both load the
   current app over HTTPS, no blank page, no old version.
2. Browse as a guest, then sign up with a fresh test email; profile is
   created and you land in the app.
3. Switch User ↔ Worker mode; open chat and send a message between two
   test accounts — grey single tick = not seen, blue single tick = seen.
4. Worker → earnings/tax area: seller withdrawal checklist renders;
   admin account → Admin → Seller payouts tab loads without a permission
   error (proves the compliance rules + collection-group index are live).
5. Upload a harmless test document/photo where the app allows it
   (proves Storage rules deployed; never use a real ID for a smoke test).
6. Book a test ride/service between the two test accounts and cancel it;
   no permission errors in the UI.
7. Support Portal site loads and an admin/support login works.

Only when 1–7 pass is the merge live. If any step fails with a permission
error, treat the rules/index deploy as not live and check section 2 again.


## 4. If the workflow change is not in the merged PR (exact workflow change for Kamal)

The GitHub App used by Mad may not be allowed to edit workflow files. If
`.github/workflows/deploy-firestore.yml` does not already contain these three
changes after merge, Kamal (repo owner) must add them in the GitHub web editor
before Storage rules will ever deploy automatically:

1. In the `push.paths` list add one line after `- firestore.indexes.json`:

   ```yaml
         - storage.rules
   ```

2. In the deploy step change the deploy command from
   `--only firestore:rules,firestore:indexes` to
   `--only firestore:rules,firestore:indexes,storage`.

3. (Cosmetic) Header comment / step name mention Storage rules.

Until that is done, deploy Storage rules by hand:
`firebase deploy --only storage --project konnects-2f4a5` from a checkout of
`main`, or run the workflow manually only after change 2 is in.
