#!/usr/bin/env bash
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
test "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1
case "$(adb get-serialno)" in emulator-*) ;; *) exit 2;; esac
pkg=com.indexesstore.nasqo_pro_erp
if adb shell pm path "$pkg" | grep -q '^package:'; then
  echo 'Refused: requires fresh disposable emulator' >&2
  exit 2
fi
adb install acc001-apk/app-debug.apk
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
npx tsx qa/acc001-installed/verify_android_rejections.ts
