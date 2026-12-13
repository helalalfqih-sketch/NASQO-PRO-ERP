#!/bin/sh
# One POSIX process retains the original Home or diagnostic failure status.
set -eu
# Explicit runtime binding; the original Home prerequisite remains unmodified.
export NASQO_COUNTERFACTUAL_ONLY=EMPTY_WRAPPER_POINTER_EVENTS_ONLY
node qa/audit05-v55/account-freeze/counterfactual-generate.mjs --verify
test "${GITHUB_ACTIONS:-}" = true
case "$(adb get-serialno)" in
    emulator-*) ;;
    *) echo 'A fresh isolated CI emulator is required' >&2; exit 3 ;;
esac
test "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1
pkg=com.indexesstore.nasqo_pro_erp
if adb shell pm list packages "$pkg" | grep -q "package:$pkg"; then
    echo 'Existing app/workspace rejected; create a fresh CI emulator' >&2
    exit 3
fi
mkdir -p home-android-evidence account-freeze-evidence
phase=original_home
finish() {
    rc=$?
    trap - 0
    set +e
    if [ "$rc" -eq 0 ] && [ "$phase" != complete ]; then rc=1; fi
    printf '%s\n' "$phase" > account-freeze-evidence/combined-phase.txt || { [ "$rc" -ne 0 ] || rc=1; }
    printf '%s\n' "$rc" > account-freeze-evidence/combined-exit.txt || { [ "$rc" -ne 0 ] || rc=1; }
    adb logcat -d -t 5000 > account-freeze-evidence/logcat-final.txt || :
    adb shell dumpsys meminfo "$pkg" > account-freeze-evidence/meminfo-final.txt || :
    adb shell dumpsys gfxinfo "$pkg" framestats > account-freeze-evidence/gfxinfo-final.txt || :
    adb exec-out screencap -p > account-freeze-evidence/device-final.png || :
    if [ -f account-freeze-evidence/diagnostic.log ]; then tail -100 account-freeze-evidence/diagnostic.log || :; fi
    exit "$rc"
}
trap finish 0
trap 'exit 130' INT
trap 'exit 143' TERM
sh qa/audit05-v55/pr70/run-installed.sh
phase=account_freeze_diagnostic
npx tsx qa/audit05-v55/account-freeze/counterfactual.generated.ts > account-freeze-evidence/diagnostic.log 2>&1
phase=complete
