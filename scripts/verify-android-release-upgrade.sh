#!/usr/bin/env bash
set -euo pipefail
# Isolated CI emulator only. Never clears app data or touches a user's device.
test "${GITHUB_ACTIONS:-}" = "true"
adb get-serialno | grep -q '^emulator-'
PKG=com.indexesstore.nasqo_pro_erp
# A signed matrix job must never degrade to an empty-workspace smoke test.
# The separate existing-artifact smoke path supplies no baseline tag.
if [[ -n "${PREVIOUS_RELEASE_TAG:-}" || "${NASQO_ANDROID_UPGRADE_DATA_CHECK:-false}" == true ||
      "${NASQO_ANDROID_MIGRATED_PURCHASE:-false}" == true ]]; then
  test "${NASQO_ANDROID_UPGRADE_DATA_CHECK:-false}" = true
  test "${NASQO_ANDROID_MIGRATED_PURCHASE:-false}" = true
  test -n "${PREVIOUS_RELEASE_TAG:-}"
fi

# A missing/empty report, malformed JSON, or a negative result prevents any
# downstream write even if a verifier mistakenly exits zero.
require_pass_result() {
  python3 - "$1" <<'PY'
import json, sys
from pathlib import Path
report = Path(sys.argv[1])
if json.loads(report.read_text(encoding="utf-8")).get("result") != "PASS":
    raise SystemExit(f"Acceptance check failed: {report}")
PY
}

mkdir -p upgrade-evidence
adb install previous-release/NASQO-PRO-ERP.apk > upgrade-evidence/install-previous.txt
adb shell am start -W -n "$PKG/.MainActivity" > upgrade-evidence/start-previous.txt
sleep 12
adb shell pidof "$PKG" > upgrade-evidence/previous-pid.txt
adb shell dumpsys package "$PKG" > upgrade-evidence/previous-package.txt
adb exec-out screencap -p > upgrade-evidence/previous.png
if [[ "${NASQO_ANDROID_UPGRADE_DATA_CHECK:-false}" == true ]]; then
  adb shell am force-stop "$PKG"
  adb root >/dev/null
  adb wait-for-device
  UID_VAL=$(python3 -c "import pathlib; from scripts.release_gates import extract_package_uid; print(extract_package_uid(pathlib.Path('upgrade-evidence/previous-package.txt').read_text()))")
  DB_PATH="/data/user/0/$PKG/databases/nasqo_pro_erp.db"
  rm -f upgrade-evidence/pre-upgrade.db*
  adb shell test -f "$DB_PATH"
  adb pull "$DB_PATH" upgrade-evidence/pre-upgrade.db >/dev/null
  for suffix in -wal -shm; do
    if adb shell test -f "${DB_PATH}${suffix}"; then
      adb pull "${DB_PATH}${suffix}" "upgrade-evidence/pre-upgrade.db${suffix}" >/dev/null
    fi
  done
  python3 scripts/verify-android-upgrade-data.py seed upgrade-evidence/pre-upgrade.db upgrade-evidence/pre-upgrade-manifest.json
  python3 scripts/verify-android-upgrade-data.py verify-pre upgrade-evidence/pre-upgrade.db upgrade-evidence/pre-upgrade-manifest.json > upgrade-evidence/pre-upgrade-data-result.json
  require_pass_result upgrade-evidence/pre-upgrade-data-result.json
  adb shell mkdir -p "/data/user/0/$PKG/databases"
  adb push upgrade-evidence/pre-upgrade.db /data/local/tmp/nasqo-pre-upgrade.db >/dev/null
  adb shell cp /data/local/tmp/nasqo-pre-upgrade.db "$DB_PATH"
  adb shell rm -f "${DB_PATH}-wal" "${DB_PATH}-shm" "${DB_PATH}-journal"
  adb shell chown "${UID_VAL}:${UID_VAL}" "$DB_PATH"
  adb shell chmod 600 "$DB_PATH"
  adb shell restorecon "$DB_PATH" || true
  # Bind purchase evidence to the existing database file across install -r.
  adb shell stat -c '%d:%i:%u' "$DB_PATH" > upgrade-evidence/upgrade-database-identity.txt
fi
adb logcat -c
# Capture the updated icon and cold-start animation on this synthetic device.
adb install -r release-output/NASQO-PRO-ERP.apk > upgrade-evidence/install-update.txt
adb shell input keyevent 3
adb shell input swipe 540 2100 540 350 500
sleep 2
# Arabic labels sort near the end in an English launcher. Locate the visible
# native label before taking its evidence screenshot; do not assume row 3.
adb shell input swipe 540 1900 540 700 400
sleep 1
LABEL_VISIBLE=0
for attempt in 1 2 3 4 5; do
  if timeout 15s adb shell uiautomator dump /sdcard/nasqo-launcher.xml >> upgrade-evidence/launcher-dump-status.txt 2>&1 &&
     adb pull /sdcard/nasqo-launcher.xml upgrade-evidence/launcher-ui.xml >/dev/null 2>&1; then
    if grep -Fq 'نسقو برو' upgrade-evidence/launcher-ui.xml; then LABEL_VISIBLE=1; break; fi
    # The fresh Pixel launcher can show search onboarding over the app drawer.
    # Dismiss only its observed native button, then reopen the drawer.
    python3 - <<'PY'
import re, subprocess, xml.etree.ElementTree as ET
root=ET.parse('upgrade-evidence/launcher-ui.xml')
for n in root.iter('node'):
    if n.get('package')=='com.google.android.apps.nexuslauncher' and n.get('text')=='Got it':
        b=list(map(int,re.findall(r'\d+',n.get('bounds',''))))
        if len(b)==4:
            subprocess.run(['adb','shell','input','tap',str((b[0]+b[2])//2),str((b[1]+b[3])//2)],check=True)
            subprocess.run(['adb','shell','input','keyevent','KEYCODE_HOME'],check=True)
            subprocess.run(['adb','shell','input','swipe','540','2100','540','350','500'],check=True)
        break
PY
  fi
  adb shell input swipe 540 1900 540 700 400
  sleep 1
done
test "$LABEL_VISIBLE" = 1
adb exec-out screencap -p > upgrade-evidence/launcher.png
adb shell am force-stop "$PKG"
adb shell screenrecord --time-limit 12 /sdcard/nasqo-brand-start.mp4 >/dev/null 2>&1 &
RECORD_PID=$!
adb shell am start -W -n "$PKG/.MainActivity" > upgrade-evidence/start-update.txt
adb shell pidof "$PKG" > upgrade-evidence/launch-pid.txt
sleep 15
wait "$RECORD_PID" || true
adb pull /sdcard/nasqo-brand-start.mp4 upgrade-evidence/startup.mp4
adb shell pidof "$PKG" > upgrade-evidence/update-pid.txt
adb shell dumpsys package "$PKG" > upgrade-evidence/update-package.txt
adb exec-out screencap -p > upgrade-evidence/update.png
# A cold emulator can still be rendering after install. Wait for WebView load,
# and retry the observed transient null-root capture failure without clearing data.
UI_READY=0
for attempt in $(seq 1 15); do
  adb logcat -d -s NASQO_LIFECYCLE:I AndroidRuntime:E flutter:E > upgrade-evidence/update-log.txt
  if grep -Fq 'event=page-finished' upgrade-evidence/update-log.txt; then
    if timeout 15s adb shell uiautomator dump /sdcard/nasqo-upgrade-ui.xml >> upgrade-evidence/ui-dump-status.txt 2>&1 &&
       adb pull /sdcard/nasqo-upgrade-ui.xml upgrade-evidence/update-ui.xml >/dev/null 2>&1 &&
       grep -Fq '<hierarchy' upgrade-evidence/update-ui.xml; then
      if [[ "${NASQO_ANDROID_UPGRADE_DATA_CHECK:-false}" != true ]] ||
         python3 -m scripts.android_runtime_acceptance upgrade-evidence/update-ui.xml --manifest upgrade-evidence/pre-upgrade-manifest.json > upgrade-evidence/runtime-ui-result.json; then
        UI_READY=1; break
      fi
    fi
  fi
  sleep 2
done
if [[ "${NASQO_ANDROID_UPGRADE_DATA_CHECK:-false}" != true ]]; then test "$UI_READY" = 1; fi
adb shell pidof "$PKG" > upgrade-evidence/update-pid.txt
adb exec-out screencap -p > upgrade-evidence/update.png
adb logcat -d -s NASQO_LIFECYCLE:I AndroidRuntime:E flutter:E > upgrade-evidence/update-log.txt
NASQO_UPGRADE_UI_READY="$UI_READY" python3 - <<'PY'
import hashlib, os, pathlib, re, json
from scripts.release_gates import validate_installed_upgrade_state, validate_baseline_apk_sha256
from scripts.release_gate_contract import baseline_version_code
p = pathlib.Path('upgrade-evidence')
gate = validate_installed_upgrade_state(
    (p/'previous-package.txt').read_text(),
    (p/'update-package.txt').read_text(),
    (p/'install-update.txt').read_text(),
)
cand_sha = hashlib.sha256(pathlib.Path('release-output/NASQO-PRO-ERP.apk').read_bytes()).hexdigest()
base_sha = hashlib.sha256(pathlib.Path('previous-release/NASQO-PRO-ERP.apk').read_bytes()).hexdigest()
if os.environ.get('NASQO_ANDROID_UPGRADE_DATA_CHECK') == 'true':
    validate_baseline_apk_sha256(base_sha, os.environ.get('PREVIOUS_APK_SHA256', ''))
    expected_code = baseline_version_code(os.environ['PREVIOUS_RELEASE_TAG'])
    if gate['oldCode'] != expected_code:
        raise AssertionError(f"Installed baseline versionCode mismatch: {gate['oldCode']} != {expected_code}")
log = (p/'update-log.txt').read_text()
launch_pid = (p/'launch-pid.txt').read_text().strip()
assert launch_pid and launch_pid == (p/'update-pid.txt').read_text().strip(), 'App process restarted during cold start'
# Android 16's external uiautomator may crash while dumping a live WebView.
# Retain its log, but attribute crashes to the app process rather than every
# AndroidRuntime tag on the device. The app PID and successful UI dump are
# checked independently; app restarts and app/child-process crashes still fail.
app_lines = [line for line in log.splitlines() if re.search(r'\s' + re.escape(launch_pid) + r'\s+\d+\s+[A-Z]\s', line)]
assert not any('FATAL EXCEPTION' in line for line in app_lines), 'App runtime crash'
assert not re.search(r'Process: com\.indexesstore\.nasqo_pro_erp(?=[:,\s])', log), 'App or child-process crash'
(p/'result.json').write_text(json.dumps({
    'result': 'PASS' if os.environ.get('NASQO_UPGRADE_UI_READY') == '1' else 'FAIL',
    'operationalUiReady': os.environ.get('NASQO_ANDROID_UPGRADE_DATA_CHECK') == 'true' and os.environ.get('NASQO_UPGRADE_UI_READY') == '1',
    'package': gate['package'],
    'baselineTag': os.environ.get('PREVIOUS_RELEASE_TAG', ''),
    'baselineSha256': base_sha,
    'oldCode': gate['oldCode'],
    'newCode': gate['newCode'],
    'candidateSha256': cand_sha,
    'headSha': os.environ.get('GITHUB_SHA', ''),
    'uidRetained': True,
    'method': 'adb install -r; no uninstall or clear',
    'scope': 'Synthetic pre-existing SQLite accounting records + in-place upgrade verification.' if os.environ.get('NASQO_ANDROID_UPGRADE_DATA_CHECK') == 'true' else 'Fresh synthetic empty workspace. Install/launch smoke only.'
}, indent=2))
PY
CHECKS_FAILED=0
if [[ "${NASQO_ANDROID_UPGRADE_DATA_CHECK:-false}" == true ]]; then
  adb shell am force-stop "$PKG"
  DB_PATH="/data/user/0/$PKG/databases/nasqo_pro_erp.db"
  adb pull "$DB_PATH" upgrade-evidence/post-upgrade.db >/dev/null
  for suffix in -wal -shm; do
    if adb shell test -f "${DB_PATH}${suffix}"; then
      adb pull "${DB_PATH}${suffix}" "upgrade-evidence/post-upgrade.db${suffix}" >/dev/null
    fi
  done
  # Stop on failed preservation or Home before attempting any financial write.
  python3 scripts/verify-android-upgrade-data.py verify-upgrade upgrade-evidence/post-upgrade.db upgrade-evidence/pre-upgrade-manifest.json > upgrade-evidence/upgrade-data-result.json
  require_pass_result upgrade-evidence/upgrade-data-result.json
  test "$UI_READY" = 1
  adb shell am start -W -n "$PKG/.MainActivity" >/dev/null
  # First write on the installed database. Never place this after isolated CRUD,
  # the 3,000-row import, or the separate pending-cost fixture below.
  python3 scripts/verify-android-pending-purchase.py --migrated
  require_pass_result upgrade-evidence/migrated-purchase-result.json
  if [[ "${NASQO_ANDROID_NAV_SMOKE:-false}" == true ]]; then
    adb shell am force-stop "$PKG"
    adb shell am start -W -n "$PKG/.MainActivity" >/dev/null
  fi
fi
if [[ "${NASQO_ANDROID_NAV_SMOKE:-false}" == true ]]; then
  if [[ "${NASQO_ANDROID_FOCUSED_CRUD_PURCHASE:-false}" != true ]]; then
    python3 scripts/verify-android-navigation.py || CHECKS_FAILED=1
    adb shell am force-stop "$PKG"
    adb shell am start -W -n "$PKG/.MainActivity" >/dev/null
    if [[ "${NASQO_ANDROID_UPGRADE_DATA_CHECK:-false}" == true ]]; then
      python3 scripts/android_upgrade_scenarios.py || CHECKS_FAILED=1
    else
      python3 scripts/verify-android-catalog.py || CHECKS_FAILED=1
    fi
    python3 scripts/verify-android-large-import.py || CHECKS_FAILED=1
  fi
  if [[ "${NASQO_ANDROID_UPGRADE_DATA_CHECK:-false}" != true ||
        "${NASQO_ANDROID_FOCUSED_CRUD_PURCHASE:-false}" == true ]]; then
    python3 scripts/verify-android-crud.py || CHECKS_FAILED=1
  fi
fi
if [[ "${NASQO_ANDROID_PENDING_PURCHASE:-false}" == true ]]; then
  python3 scripts/verify-android-pending-purchase.py || CHECKS_FAILED=1
fi
adb logcat -d -t 1000 -s NASQO_LIFECYCLE:I AndroidRuntime:E flutter:E > upgrade-evidence/final-log.txt
exit "$CHECKS_FAILED"
