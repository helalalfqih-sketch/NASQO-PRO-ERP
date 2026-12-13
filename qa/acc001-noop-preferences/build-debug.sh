#!/usr/bin/env bash
# Keep original Debug build, dependencies and endpoint identity. Retry once
# only for the observed Maven Central HTTP 429, after conservative backoff.
set -euo pipefail
out=${1:?explicit diagnostic path required}
mkdir -p "$out"
attempt() {
  local n=$1 rc
  set +e
  flutter build apk --debug 2>&1 | tee "$out/attempt-$n.log"
  local -a statuses=( "${PIPESTATUS[@]}" )
  set -e
  rc=${statuses[0]}
  printf '%s\n' "$rc" > "$out/attempt-$n.exit"
  if [[ ${statuses[1]} != 0 ]]; then
    echo 'Diagnostic capture failed' >&2
    return 90
  fi
  return "$rc"
}
if attempt 1; then exit 0; else status=$?; fi
if [[ $status == 90 ]]; then exit "$status"; fi
if grep -E 'repo\.maven\.apache\.org.*(429|Too Many Requests)' "$out/attempt-1.log" >/dev/null; then
  printf '%s\n' 'MAVEN_CENTRAL_429: one bounded retry after 90 seconds; same toolchain and repository' | tee "$out/recovery.txt"
  sleep 90
  if attempt 2; then exit 0; else status=$?; fi
fi
exit "$status"
