#!/usr/bin/env bash
set -euo pipefail
root="$PWD"
out="$root/results"
mkdir -p "$out"
cd target
test "$(git rev-parse HEAD)" = "$REF"
printf '%s\n' "$REF" > "$out/source-sha.txt"
node --version > "$out/node-version.txt"
git ls-files 'tests/*.test.ts' 'tests/*.test.mjs' | sort > "$out/test-files.txt"
mapfile -t specs < "$out/test-files.txt"
reporter="$root/qa/pr15-final/reporter.mjs"
capture() {
  local label="$1"; shift
  local rc=0
  node "$@" --test --test-concurrency=3 --test-reporter="$reporter" "${specs[@]}" > "$out/$label.jsonl" 2> "$out/$label.stderr" || rc=$?
  echo "$rc" > "$out/$label.exit"
  tail -n 1 "$out/$label.jsonl"
}
npm ci --no-audit --no-fund
npm run build > "$out/build-web.log" 2>&1
npm run build:hybrid > "$out/build-hybrid.log" 2>&1
sha256sum dist/client/index.html dist/hybrid/index.html > "$out/generated-entrypoints.sha256"
capture project-all-built --import tsx
capture native-built-installed --experimental-strip-types
# A fresh artifact checkout can contain generated assets without the development dependencies.
snapshot="$RUNNER_TEMP/pr15-artifact"
mkdir -p "$snapshot"
git archive HEAD | tar -x -C "$snapshot"
cp -a dist "$snapshot/dist"
cd "$snapshot"
test ! -e node_modules
capture native-artifact --experimental-strip-types
