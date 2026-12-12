#!/usr/bin/env bash
set -euo pipefail
cd candidate
package=com.indexesstore.nasqo_pro_erp
out=home-android-evidence
[[ "$GITHUB_ACTIONS" = "true" && "$(adb get-serialno)" == emulator-* ]]
[[ "$1" =~ ^(fiscal|currency|admin|trading|dimensions)$ ]]
adb shell getprop ro.build.fingerprint > "$out/build-fingerprint.txt"
rc=0
npx --no-install tsx "scripts/pr15-$1-device.ts" || rc=$?
printf '%s\n' "$rc" > "$out/driver.exit"
adb shell dumpsys gfxinfo "$package" framestats > "$out/gfxinfo.txt" || echo 'Frame counters unavailable'
adb shell dumpsys meminfo "$package" > "$out/meminfo.txt" || echo 'Memory counters unavailable'
grep -Ei 'total frames rendered|janky frames|percentile:|TOTAL PSS|TOTAL RSS' "$out"/{gfxinfo,meminfo}.txt || true
exit "$rc"
