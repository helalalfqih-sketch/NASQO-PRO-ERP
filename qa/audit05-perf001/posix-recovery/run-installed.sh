#!/bin/sh
# Run as ONE process; android-emulator-runner may start a new sh for each line.
set -eu
out=home-android-evidence
apk=exact-apk/flutter_app/build/app/outputs/flutter-apk/app-debug.apk
pkg=com.indexesstore.nasqo_pro_erp
mkdir -p "$out"
phase=install
finish() {
    rc=$?
    trap - 0
    set +e
    # A completed install alone is not application acceptance.
    if [ "$rc" -eq 0 ] && [ "$phase" != complete ]; then rc=1; fi
    printf '%s\n' "$phase" > "$out/phase.txt" || { [ "$rc" -ne 0 ] || rc=1; }
    # Diagnostics are best-effort; do not replace the original assertion failure.
    adb logcat -d -t 3000 > "$out/logcat-final.txt" || :
    adb shell dumpsys meminfo "$pkg" > "$out/meminfo-debug.txt" || :
    adb shell dumpsys gfxinfo "$pkg" framestats > "$out/gfxinfo-debug.txt" || :
    if [ -f "$out/acceptance.log" ]; then tail -80 "$out/acceptance.log" || :; fi
    printf '%s\n' "$rc" > "$out/exit.txt" || { [ "$rc" -ne 0 ] || rc=1; }
    exit "$rc"
}
trap finish 0
trap 'exit 130' INT
trap 'exit 143' TERM
adb install "$apk"
phase=device_metadata
adb shell getprop > "$out/device-properties.txt"
adb shell dumpsys package "$pkg" > "$out/package.txt"
phase=home_acceptance
npx tsx scripts/verify-android-home.ts > "$out/acceptance.log" 2>&1
phase=complete
