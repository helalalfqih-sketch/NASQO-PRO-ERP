#!/usr/bin/env bash
set -euo pipefail
SOURCE=c3ff7bc71eadd335ff47048745d1e2c2b4549046
mkdir -p audit04-evidence
node --version > audit04-evidence/node-version.txt
git rev-parse HEAD > audit04-evidence/workflow-head.sha
printf '%s\n' "$SOURCE" > audit04-evidence/baseline.sha
git merge-base --is-ancestor "$SOURCE" HEAD
git diff --name-only "$SOURCE" HEAD > audit04-evidence/changed-files.txt
while IFS= read -r file; do
  case "$file" in
    server/sqliteApi.ts|server/restoreInput.ts|tests/audit04-restore-input.test.ts|tests/audit04-restore-http.test.ts|qa/audit04-remediation/*|.github/workflows/audit04-remediation.yml) ;;
    *) echo "Unowned path: $file" >&2; exit 2 ;;
  esac
done < audit04-evidence/changed-files.txt
npm ci --ignore-scripts --no-audit --no-fund 2>&1 | tee audit04-evidence/npm-ci.log

# Preserve current file while proving both root causes on the immutable old code.
cp server/sqliteApi.ts /tmp/audit04-current-api.ts
trap 'cp /tmp/audit04-current-api.ts server/sqliteApi.ts' EXIT
git show "$SOURCE:server/sqliteApi.ts" > server/sqliteApi.ts
set +e
node --test --test-reporter=tap qa/audit04-remediation/baseline-boundary.test.mjs > audit04-evidence/failing-before-decoder.log 2>&1
decode_rc=$?
node --import tsx --test --test-reporter=tap --test-name-pattern='HTTP lease expiry' tests/audit04-restore-http.test.ts > audit04-evidence/failing-before-expiry.log 2>&1
expiry_rc=$?
set -e
cat audit04-evidence/failing-before-decoder.log
cat audit04-evidence/failing-before-expiry.log
test "$decode_rc" = 1
grep -q '# pass 1' audit04-evidence/failing-before-decoder.log
grep -q '# fail 1' audit04-evidence/failing-before-decoder.log
grep -q 'Missing expected exception' audit04-evidence/failing-before-decoder.log
test "$expiry_rc" = 1
grep -q '# fail 2' audit04-evidence/failing-before-expiry.log
grep -q 'expired lease must be unusable' audit04-evidence/failing-before-expiry.log
cp /tmp/audit04-current-api.ts server/sqliteApi.ts
trap - EXIT

python3 qa/audit04-remediation/apply_owned_patch.py | tee audit04-evidence/implementation.log
test "$(git hash-object server/sqliteApi.ts)" = 9504d7d0fb7205e5c53d51270d800ae593bc9fdc
git diff "$SOURCE" -- server/sqliteApi.ts server/restoreInput.ts > audit04-evidence/owned-implementation.patch
node --import tsx --test --test-reporter=tap tests/audit04-restore-input.test.ts tests/audit04-restore-http.test.ts 2>&1 | tee audit04-evidence/passing-after.log
npm run check:runtime 2>&1 | tee audit04-evidence/runtime.log
npm run lint 2>&1 | tee audit04-evidence/typescript.log
npx tsc --project qa/audit04-remediation/tsconfig.helper.json 2>&1 | tee audit04-evidence/helper-typescript.log
node --import tsx --test --test-reporter=tap \
  tests/import-restore-safety.test.ts tests/backupFormat.test.ts \
  tests/tabular-import.test.ts tests/sqlite-production-access.test.mjs \
  tests/fiscal-restore-boundaries.test.mjs tests/public-backup-guard.test.mjs \
  tests/sqlite-local-production.test.mjs \
  2>&1 | tee audit04-evidence/original-regressions.log
npm run build 2>&1 | tee audit04-evidence/web-build.log
npm run test:sites 2>&1 | tee audit04-evidence/sites.log
printf 'Focused verification completed; not all-platform acceptance or registry closure.\n' > audit04-evidence/RESULT.txt
