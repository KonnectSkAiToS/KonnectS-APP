# Deploying Storage rules

`storage.rules` has no deploy workflow yet (the Firestore one is
`.github/workflows/deploy-firestore.yml`). Until the workflow below exists,
merged Storage rules are **not live** — deploy them manually with:

```sh
npx -y firebase-tools@15 deploy --only storage --project konnects-2f4a5
```

## To automate it

The Muse GitHub App cannot write `.github/workflows/*` (403), so a repo
owner must add this file as `.github/workflows/deploy-storage.yml` (GitHub
web UI: Add file → Create new file). It mirrors the Firestore deploy:
main-only (never on a pull request), lint + emulator rules tests first, then
deploy with the same service account secret
(`FIREBASE_SERVICE_ACCOUNT_KONNECTS_2F4A5`).

IAM needed for that service account: **Firebase Rules Admin** and
**Service Usage Consumer** (both already documented for the Firestore
deploy, which also needs Cloud Datastore Index Admin for indexes). The
project's default Storage bucket must exist.

```yaml
# Deploys Firebase Storage security rules when they change on main, so a
# merged storage.rules change is live without a manual `firebase deploy`.
# The rules are linted and tested in the emulator first; a failure stops the
# deploy. This workflow never runs on a pull request.
#
# Credentials: the same service account as the Hosting and Firestore deploys
# (secret FIREBASE_SERVICE_ACCOUNT_KONNECTS_2F4A5). It needs these roles in
# Google Cloud IAM: Firebase Rules Admin and Service Usage Consumer (the
# Firestore deploy already documents both, plus Cloud Datastore Index Admin
# for indexes). The project also needs its default Storage bucket to exist.
name: Deploy Storage rules
on:
  push:
    branches:
      - main
    paths:
      - storage.rules
      - firebase.json
      - .github/workflows/deploy-storage.yml
  workflow_dispatch:
permissions:
  contents: read
# Never run two deploys at once; a newer push waits for the one in progress.
concurrency:
  group: deploy-storage
  cancel-in-progress: false
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: 22
      - uses: actions/setup-java@v5
        with:
          distribution: temurin
          java-version: 21
      - run: npm ci --no-fund
      - name: Lint firestore.rules and storage.rules
        run: npm run lint
      - name: Firestore and Storage rules tests (emulator)
        run: npm run test:rules
      - name: Deploy Storage rules to konnects-2f4a5
        env:
          FIREBASE_SA: ${{ secrets.FIREBASE_SERVICE_ACCOUNT_KONNECTS_2F4A5 }}
        run: |
          creds="$RUNNER_TEMP/firebase-sa.json"
          printf '%s' "$FIREBASE_SA" > "$creds"
          export GOOGLE_APPLICATION_CREDENTIALS="$creds"
          npx -y firebase-tools@15 deploy --only storage \
            --project konnects-2f4a5 --non-interactive
          rm -f "$creds"
```
