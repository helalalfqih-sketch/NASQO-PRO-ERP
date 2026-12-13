#!/bin/sh
# This wrapper reuses PR70's immutable runner and the existing product assertions.
# All device commands run in ONE shell process to preserve failure propagation.
set -eu
test "${GITHUB_ACTIONS:-}" = true
case "$(adb get-serialno)" in
    emulator-*) ;;
    *) echo 'An isolated CI emulator is required' >&2; exit 3 ;;
esac
test "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1
pkg=com.indexesstore.nasqo_pro_erp
if adb shell pm list packages "$pkg" | grep -q "package:$pkg"; then
    echo 'Expected a new emulator without an existing application or workspace' >&2
    exit 3
fi
mkdir -p home-android-evidence upgrade-evidence
phase=original_home
finish() {
    rc=$?
    trap - 0
    set +e
    if [ "$rc" -eq 0 ] && [ "$phase" != complete ]; then rc=1; fi
    printf '%s\n' "$phase" > home-android-evidence/combined-phase.txt || { [ "$rc" -ne 0 ] || rc=1; }
    printf '%s\n' "$rc" > home-android-evidence/combined-exit.txt || { [ "$rc" -ne 0 ] || rc=1; }
    adb logcat -d -t 3000 > home-android-evidence/combined-logcat.txt || :
    if [ -f upgrade-evidence/navigation.log ]; then tail -80 upgrade-evidence/navigation.log || :; fi
    exit "$rc"
}
trap finish 0
trap 'exit 130' INT
trap 'exit 143' TERM
sh qa/audit05-v55/pr70/run-installed.sh
phase=original_native_navigation
python3 scripts/verify-android-navigation.py > upgrade-evidence/navigation.log 2>&1
phase=complete
