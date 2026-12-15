#!/usr/bin/env bash
set -euo pipefail
[[ "$GITHUB_ACTIONS" = true && "$(adb get-serialno)" == emulator-* ]]
test "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1
pkg=com.indexesstore.nasqo_pro_erp
if adb shell pm path "$pkg" | grep -q '^package:'; then
  echo 'Only a clean disposable emulator is permitted.' >&2
  exit 1
fi
test "$(cat candidate/source.sha)" = "$APK_SOURCE"
echo "$APK_SHA  candidate/app-debug.apk" | sha256sum --check -
mkdir -p device-evidence
git rev-parse HEAD >device-evidence/candidate.sha
printf "%s %s\n" "$APK_SOURCE" "$APK_SHA" >device-evidence/debug-host.txt
timeout 90s adb install candidate/app-debug.apk
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
for batch in v77 v76 core; do
  printf 'Starting %s at %s\n' "$batch" "$(date -u +%FT%TZ)"
  if [[ "$batch" != v77 ]]; then
    # Only remove the synthetic fixture this script created on the runner.
    adb shell pm clear "$pkg" | grep -q Success
  fi
  python3 qa/audit06-five/prepare_device.py "$batch"
  status=0
  # Leave time for the runner to preserve incomplete traces on a stalled VM.
  timeout --kill-after=20s 9m node --import tsx .audit06-device.ts || status=$?
  if [[ -d acc001-installed-evidence ]]; then
    mv acc001-installed-evidence "device-evidence/$batch"
  fi
  printf 'Finished %s at %s with status %s\n' "$batch" "$(date -u +%FT%TZ)" "$status"
  test "$status" = 0
done
test "$(wc -l < device-evidence/starts.jsonl)" = 9
test "$(wc -l < device-evidence/bundles.jsonl)" = 9
echo "$APK_SHA  candidate/app-debug.apk" | sha256sum --check -
