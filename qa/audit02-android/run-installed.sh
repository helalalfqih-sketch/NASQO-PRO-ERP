#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${AUDIT02_SYNTHETIC_DEVICE:-}" == true ]]
[[ "$(adb get-serialno)" == emulator-* ]]
[[ "$(cat candidate/source.sha)" == "$GITHUB_SHA" ]]
(cd candidate && sha256sum -c SHA256SUMS)
pkg=com.indexesstore.nasqo_pro_erp
# Never reuse, uninstall, clear, or overwrite an owner's installed application.
if adb shell pm path "$pkg" | grep -q '^package:'; then
  echo 'Refused: target application already installed; fresh disposable emulator required.' >&2
  exit 2
fi
mkdir -p qa-evidence/audit02-installed
cp candidate/source.sha candidate/SHA256SUMS qa-evidence/audit02-installed/
adb shell settings put secure show_ime_with_hard_keyboard 1
adb install candidate/app-debug.apk | tee qa-evidence/audit02-installed/install.log
adb shell dumpsys package "$pkg" > qa-evidence/audit02-installed/package.txt
# Existing native bridge/SQLite/Home business and persistence assertions unchanged.
set +e
npx tsx scripts/verify-android-home.ts 2>&1 | tee qa-evidence/audit02-installed/existing-home.log
rc=${PIPESTATUS[0]}
set -e
if [[ "$rc" -ne 0 ]]; then
  printf '%s\n' "$rc" > qa-evidence/audit02-installed/home-exit.txt
  adb logcat -d -t 1500 > qa-evidence/audit02-installed/failure-logcat.txt || true
  exit "$rc"
fi
npx tsx qa/audit02-android/verify-installed-presentation.ts 2>&1 | tee qa-evidence/audit02-installed/presentation.log
