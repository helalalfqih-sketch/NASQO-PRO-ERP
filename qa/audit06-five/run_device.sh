#!/usr/bin/env bash
set -euo pipefail
[[ "$GITHUB_ACTIONS" = true && "$(adb get-serialno)" == emulator-* ]]
test "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1
pkg=com.indexesstore.nasqo_pro_erp
if adb shell pm path "$pkg" | grep -q '^package:'; then
  echo 'Only a clean disposable emulator is permitted.' >&2
  exit 1
fi

python3 qa/audit06-five/verify_candidate_apk.py --verify-existing candidate
mkdir -p device-evidence
git rev-parse HEAD >device-evidence/candidate.sha
cp candidate/SHA256SUMS device-evidence/candidate-apk.sha256
cp candidate/apk-manifest-verification.json device-evidence/apk-manifest-verification.json

timeout 90s adb install candidate/app-debug.apk
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard

# 1. Run full installed-candidate journey (Home, Arabic/RTL, offline bridge, multi-currency, force-stop persistence, SAF backup/restore, historical_unposted isolation)
printf 'Starting journey at %s\n' "$(date -u +%FT%TZ)"
status=0
timeout --kill-after=20s 10m node --import tsx qa/audit06-five/verify_candidate_journey.ts || status=$?
if [[ -d acc001-installed-evidence ]]; then
  mv acc001-installed-evidence device-evidence/journey
fi
printf 'Finished journey with status %s\n' "$status"
test "$status" = 0

# Clean synthetic files from /sdcard/Download between isolated batches
adb shell "rm -f /sdcard/Download/*.back /sdcard/Documents/*.back 2>/dev/null || true"

# 2. Run installed ACC-001/INV-001/JOURNAL-001/SQLite-oracle ingress batches on the same immutable APK
for batch in v77 v76 core; do
  printf 'Starting %s at %s\n' "$batch" "$(date -u +%FT%TZ)"
  adb shell pm clear "$pkg" | grep -q Success
  python3 qa/audit06-five/prepare_device.py "$batch"
  status=0
  timeout --kill-after=20s 9m node --import tsx .audit06-device.ts || status=$?
  if [[ -d acc001-installed-evidence ]]; then
    mv acc001-installed-evidence "device-evidence/$batch"
  fi
  printf 'Finished %s at %s with status %s\n' "$batch" "$(date -u +%FT%TZ)" "$status"
  test "$status" = 0
done

# Every WebView launch/connect must have verified the exact candidate HTML+JS+manifest SHA-256 from the installed APK
test "$(wc -l < device-evidence/starts.jsonl)" -ge 11
test "$(wc -l < device-evidence/bundles.jsonl)" -ge 11
python3 qa/audit06-five/verify_candidate_apk.py --verify-existing candidate
