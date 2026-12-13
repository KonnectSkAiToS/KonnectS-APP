#!/bin/sh
# Fails if the repo drifts back into the problems fixed on 2026-12-13.
# Run by .github/workflows/repo-guards.yml on every pull request, every push to main, and weekly.
set -u
fail=0
err() { echo "::error::$1"; fail=1; }

# 1. One app only. The app lives in konnects/; a second copy at the repo root (or anywhere else)
#    means every fix has to be made twice and the copies drift apart.
for p in src index.html server.ts server vite.config.ts vite.config.mts public; do
  [ -e "$p" ] && err "'$p' exists at the repo root. The app lives in konnects/ only; do not add a second copy (see bin/README.md)."
done
copies=$(git ls-files '*/src/App.tsx' 'src/App.tsx' | grep -v -e '^konnects/src/App.tsx$' -e '^support-portal/src/App.tsx$' -e '^bin/' || true)
[ -n "$copies" ] && err "Another copy of the app was found: $copies. The app lives in konnects/ only."

# 2. No 'init' hook files and no 'node init' in package.json scripts (the malware entry point).
hooks=$(git ls-files | grep -E '(^|/)init$' | grep -v '^bin/' || true)
[ -n "$hooks" ] && err "An 'init' file was added: $hooks. These were used to hide malware; do not add them back."
if git ls-files '*package.json' | grep -v '^bin/' | xargs grep -n 'node init' ; then
  err "A package.json script runs 'node init'. Remove it."
fi

# 3. The login index must never store an email or phone number (that leaked everyone's email).
if git grep -nE "login_index.*(email|mobile)|(email|mobileNumber).*login_index" -- 'konnects/src/*.ts' 'konnects/src/*.tsx' | grep -v '^\s*//' | grep -v -E '^\S+:[0-9]+:\s*(//|\*)'; then
  err "Code near login_index mentions email or mobile. The login index must hold only { uid, username }."
fi

# 4. No source-code dumps in the public folders.
dumps=$(git ls-files | grep -iE 'codebase.*\.pdf$' | grep -v '^bin/' || true)
[ -n "$dumps" ] && err "A codebase PDF was added: $dumps. It exposes the source code; do not commit it."

[ "$fail" = 0 ] && echo "Repo layout checks passed."
exit $fail
