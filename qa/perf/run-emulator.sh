#!/usr/bin/env bash
set -euo pipefail
[[ "$GITHUB_ACTIONS" == true && "$(adb get-serialno)" == emulator-* ]]
pkg=com.indexesstore.nasqo_pro_erp
[[ "$(cat candidate/source.sha)" == "$APK_SOURCE" ]]
echo "$APK_SHA  candidate/app-debug.apk" | sha256sum -c -
packages=$(adb shell pm list packages)
if grep -Fqx "package:$pkg" <<<"$packages"; then
  echo "Requires an unused disposable emulator." >&2
  exit 1
fi
adb shell settings put secure show_ime_with_hard_keyboard 1
adb install candidate/app-debug.apk
npx tsx scripts/verify-android-home.ts
node qa/perf/android-start.mjs
