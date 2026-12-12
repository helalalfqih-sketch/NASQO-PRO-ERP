#!/usr/bin/env bash
# QA only. No previous APK, release credentials, signing, or release acceptance.
# A fresh debug install gets a synthetic v10 SQLite file before its first launch.
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
test "${GITHUB_EVENT_NAME:-}" = push
test "${GITHUB_REF:-}" = refs/heads/evidence/master-acceptance-20261212
test "$(git -C candidate rev-parse HEAD)" = "$APP_SHA"
sha256sum -c candidate/upgrade-evidence/apk.sha256
test "$(sha256sum verified/app-debug.apk | cut -d ' ' -f 1)" = "$APK_SHA"
adb get-serialno | grep -Eq '^emulator-[0-9]+$'
test "$(adb shell getprop ro.build.version.sdk)" = 36
PKG=com.indexesstore.nasqo_pro_erp
DB_PATH="/data/user/0/$PKG/databases/nasqo_pro_erp.db"
INSTALLED=$(adb shell pm list packages "$PKG")
test -z "$INSTALLED"
adb install verified/app-debug.apk > candidate/upgrade-evidence/install-debug.txt
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
cd candidate
export PYTHONDONTWRITEBYTECODE=1
export NASQO_ANDROID_UPGRADE_DATA_CHECK=true NASQO_ANDROID_MIGRATED_PURCHASE=true
# Deliberately invalid as a real baseline tag. GITHUB_SHA remains the QA ref.
export PREVIOUS_RELEASE_TAG=synthetic-v10-debug-no-baseline-apk
OUT=upgrade-evidence
on_exit() {
  local status=$?
  trap - EXIT
  if [[ $status != 0 ]]; then
    printf 'Debug schema simulation stopped with exit code %s\n' "$status" > "$OUT/simulation-failure.txt"
    adb exec-out screencap -p > "$OUT/simulation-failure.png" || true
    timeout 15s adb shell uiautomator dump /sdcard/qa-v10-failure.xml >/dev/null &&
      adb pull /sdcard/qa-v10-failure.xml "$OUT/simulation-failure.xml" >/dev/null || true
  fi
  adb logcat -d -t 1000 -s NASQO_LIFECYCLE:I AndroidRuntime:E flutter:E > "$OUT/simulation-log.txt" || true
  exit "$status"
}
trap on_exit EXIT
# run-as must succeed on the debug app. Never erase or replace an existing DB.
adb shell dumpsys package "$PKG" > "$OUT/package.txt"
APP_UID=$(adb shell run-as "$PKG" id -u)
[[ "$APP_UID" =~ ^[1-9][0-9]+$ ]]
test "$APP_UID" = "$(python3 -c "from pathlib import Path; from scripts.release_gates import extract_package_uid; print(extract_package_uid(Path('upgrade-evidence/package.txt').read_text()))")"
adb shell run-as "$PKG" mkdir -p databases
adb root >/dev/null
adb wait-for-device
test "$(adb shell id -u)" = 0
adb shell test -d "/data/user/0/$PKG/databases"
for suffix in '' -wal -shm -journal; do
  adb shell test ! -e "$DB_PATH$suffix"
done
python3 - <<'PY'
from pathlib import Path
import runpy
helpers = runpy.run_path('scripts/verify-android-upgrade-data.py')
db = Path('upgrade-evidence/pre-upgrade.db')
assert not db.exists()
helpers['seed_db'](db, db.with_name('pre-upgrade-manifest.json'), allow_create=True)
PY
python3 scripts/verify-android-upgrade-data.py verify-pre "$OUT/pre-upgrade.db" "$OUT/pre-upgrade-manifest.json" > "$OUT/pre-upgrade-data-result.json"
jq -e '.result == "PASS" and .userVersion == 10 and .fixtureScenario == "operational"' "$OUT/pre-upgrade-data-result.json"
adb push "$OUT/pre-upgrade.db" "$DB_PATH" >/dev/null
adb shell chown "$APP_UID:$APP_UID" "$DB_PATH"
adb shell chmod 600 "$DB_PATH"
adb shell restorecon "$DB_PATH"
adb shell stat -c '%d:%i:%u' "$DB_PATH" > "$OUT/upgrade-database-identity.txt"
adb shell sha256sum "$DB_PATH" > "$OUT/installed-fixture.sha256"
test "$(cut -d ' ' -f1 "$OUT/installed-fixture.sha256")" = "$(sha256sum "$OUT/pre-upgrade.db" | cut -d ' ' -f1)"
adb shell am start -W -n "$PKG/.MainActivity" > "$OUT/start-debug.txt"
ready=0
for attempt in $(seq 1 18); do
  path="/sdcard/qa-v10-home-$attempt.xml"
  if timeout 15s adb shell uiautomator dump "$path" >> "$OUT/ui-dump-status.txt" 2>&1 &&
     adb pull "$path" "$OUT/update-ui.xml" >/dev/null 2>&1 &&
     python3 -m scripts.android_runtime_acceptance "$OUT/update-ui.xml" --manifest "$OUT/pre-upgrade-manifest.json" > "$OUT/runtime-ui-result.json"; then
    ready=1
    break
  fi
  sleep 2
done
adb exec-out screencap -p > "$OUT/migrated-home.png"
adb shell am force-stop "$PKG"
test "$(adb shell stat -c '%d:%i:%u' "$DB_PATH")" = "$(cat "$OUT/upgrade-database-identity.txt")"
adb pull "$DB_PATH" "$OUT/post-upgrade.db" >/dev/null
for suffix in -wal -shm -journal; do
  exists=$(adb shell "if test -f $DB_PATH$suffix; then echo present; else echo absent; fi")
  case "$exists" in
    present) adb pull "$DB_PATH$suffix" "$OUT/post-upgrade.db$suffix" >/dev/null ;;
    absent) ;;
    *) exit 1 ;;
  esac
done
python3 scripts/verify-android-upgrade-data.py verify-upgrade "$OUT/post-upgrade.db" "$OUT/pre-upgrade-manifest.json" > "$OUT/upgrade-data-result.json"
test "$ready" = 1
jq -e '.result == "PASS" and .userVersion == 11 and .schemaVerified and .backupRoundtrip.restoredVerified' "$OUT/upgrade-data-result.json"
adb shell am start -W -n "$PKG/.MainActivity" >/dev/null
python3 scripts/verify-android-pending-purchase.py --migrated
python3 - <<'PY'
import json, os, runpy
from pathlib import Path
p = Path('upgrade-evidence')
report = json.loads((p / 'migrated-purchase-result.json').read_text())
helpers = runpy.run_path('scripts/verify-android-upgrade-data.py')
observed = helpers['verify_migrated_purchase'](p/'migrated-before.db', p/'migrated-after.db', p/'pre-upgrade-manifest.json')
assert all(report[k] == v for k, v in observed.items())
assert report['result'] == 'PASS' and report['sdk'] == 36
assert report['databaseBefore'] == report['databaseAfter'] == (p/'upgrade-database-identity.txt').read_text().strip()
assert report['canonicalSha256'] == json.loads((p/'pre-upgrade-data-result.json').read_text())['canonicalSha256']
assert report['headSha'] == os.environ['GITHUB_SHA'] and report['baselineTag'] == os.environ['PREVIOUS_RELEASE_TAG']
summary = {
    'scope': 'QA simulation only. One fresh Debug APK, synthetic SQLite v10 input, no historical APK upgrade.',
    'signedUpgradeAcceptance': False, 'applicationSha': os.environ['APP_SHA'],
    'evidenceSha': os.environ['GITHUB_SHA'], 'debugApkSha256': os.environ['APK_SHA'],
    'debugBuildRun': os.environ['SOURCE_RUN'], 'api': 36, 'initialUserVersion': 10,
    'syntheticDatabaseSimulation': observed
}
(p/'qa-debug-schema-report.json').write_text(json.dumps(summary, indent=2) + '\n')
PY
