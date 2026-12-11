#!/usr/bin/env bash
set -euo pipefail
root="$PWD"
out="$root/results"
mkdir -p "$out"
cd target
test "$(git rev-parse HEAD)" = "$REF"
printf '%s\n' "$REF" > "$out/source-sha.txt"
node --version > "$out/node-version.txt"
python3 --version > "$out/python-version.txt"
git ls-files 'tests/*.test.ts' 'tests/*.test.mjs' | sort > "$out/test-files.txt"
mapfile -t specs < "$out/test-files.txt"
reporter="$root/qa/pr15-final/reporter.mjs"
broad(){
 local label="$1"; shift
 local rc=0
 "$@" --test --test-concurrency=3 --test-reporter="$reporter" "${specs[@]}" > "$out/$label.jsonl" 2> "$out/$label.stderr" || rc=$?
 echo "$rc" > "$out/$label.exit"
 tail -n 1 "$out/$label.jsonl"
}
record(){
 local label="$1"; shift
 local rc=0
 "$@" > "$out/$label.log" 2>&1 || rc=$?
 echo "$rc" > "$out/$label.exit"; tail -n 4 "$out/$label.log"
}
# Report unprovisioned, raw-node and project-loader behavior separately. Never skip failing tests.
broad bare-no-deps node --experimental-strip-types
npm ci --no-audit --no-fund
broad bare-installed node --experimental-strip-types
broad project-clean node --import tsx
record runtime npm run check:runtime
record typescript npm run lint
record typescript-server npx --no-install tsc -p tsconfig.server.json --noEmit
record python python3 -m unittest discover -v -s tests -p 'test_*.py'
record build npm run build
test "$(cat "$out/build.exit")" = 0
broad project-built node --import tsx
