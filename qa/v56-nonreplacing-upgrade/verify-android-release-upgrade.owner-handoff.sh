#!/usr/bin/env bash
set -euo pipefail
# Owner handoff only. Not wired into the release workflow. Never run without
# separate signed authorization, reviewed prepared fixture and exact common APK.
test "${GITHUB_ACTIONS:-}" = true
test "${NASQO_SIGNED_UPGRADE_AUTHORIZED:-}" = true
test "${NASQO_ANDROID_UPGRADE_DATA_CHECK:-false}" = true
test "${NASQO_ANDROID_MIGRATED_PURCHASE:-false}" = true
# Existing optional scenario scripts replace the database. Fail closed, do not
# waive their acceptance or silently run them on the preserved database.
test "${NASQO_ANDROID_NAV_SMOKE:-false}" = false
test "${NASQO_ANDROID_PENDING_PURCHASE:-false}" = false
: "${PREVIOUS_RELEASE_TAG:?}" "${PREVIOUS_APK_SHA256:?}" "${ANDROID_SERIAL:?}"
: "${NASQO_APPROVED_CANDIDATE_SHA256:?}" "${NASQO_APPROVED_CANDIDATE_HEAD:?}"
: "${NASQO_FIXTURE_WORK:?}" "${NASQO_APPROVED_FIXTURE_REVIEW:?}" "${NASQO_APPROVED_FIXTURE_REVIEW_SHA256:?}"
test "${GITHUB_SHA:-}" = "$NASQO_APPROVED_CANDIDATE_HEAD"
test "$(git rev-parse HEAD)" = "$NASQO_APPROVED_CANDIDATE_HEAD"
[[ "$ANDROID_SERIAL" =~ ^emulator-[0-9]+$ ]]
test "${NASQO_EXPECTED_CERT_SHA256:-}" = 649b56061f950867ad562402367787e18a76fa5a5961ad45285f384ebcc79197
export ANDROID_SERIAL
PKG=com.indexesstore.nasqo_pro_erp
QA=qa/v56-nonreplacing-upgrade
BASE=previous-release/NASQO-PRO-ERP.apk
CANDIDATE=release-output/NASQO-PRO-ERP.apk
test "$(sha256sum "$BASE" | cut -d' ' -f1)" = "$PREVIOUS_APK_SHA256"
test "$(sha256sum "$CANDIDATE" | cut -d' ' -f1)" = "$NASQO_APPROVED_CANDIDATE_SHA256"
test "$(adb get-serialno)" = "$ANDROID_SERIAL"
test "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1
mkdir -p upgrade-evidence
# Verify current actual bytes with existing authoritative certificate gate.
SIGNER=$(find "$ANDROID_HOME/build-tools" -name apksigner -type f | sort -V | tail -n1)
AAPT=$(find "$ANDROID_HOME/build-tools" -name aapt -type f | sort -V | tail -n1)
test -x "$SIGNER" && test -x "$AAPT"
"$SIGNER" verify --print-certs "$BASE" > upgrade-evidence/previous-certificate.txt
"$SIGNER" verify --print-certs "$CANDIDATE" > upgrade-evidence/candidate-certificate.txt
"$AAPT" dump badging "$BASE" > upgrade-evidence/previous-badging.txt
"$AAPT" dump badging "$CANDIDATE" > upgrade-evidence/badging.txt
python3 - <<'PY'
import os,pathlib
from scripts.release_gates import validate_apk_candidate_gate
from scripts.release_gate_contract import baseline_version_code
p=pathlib.Path('upgrade-evidence')
gate=validate_apk_candidate_gate((p/'previous-certificate.txt').read_text(),
  (p/'candidate-certificate.txt').read_text(),(p/'previous-badging.txt').read_text(),
  (p/'badging.txt').read_text(),apk_sha256_verified=True,
  expected_cert_sha256=os.environ['NASQO_EXPECTED_CERT_SHA256'])
if gate['prevCode']!=baseline_version_code(os.environ['PREVIOUS_RELEASE_TAG']):
    raise SystemExit('Wrong baseline version')
PY
# Baseline is ALREADY installed and prepared through the supported app.
# No seeding, replacing, reinstalling or privilege escalation occurs here.
adb shell am start -W -n "$PKG/.MainActivity" > upgrade-evidence/start-previous.txt
adb shell pidof "$PKG" > upgrade-evidence/previous-pid.txt
adb shell dumpsys package "$PKG" > upgrade-evidence/previous-package.txt
adb exec-out screencap -p > upgrade-evidence/previous.png
python3 "$QA/nonreplacing_gate.py" before-install \
  --serial "$ANDROID_SERIAL" --baseline-tag "$PREVIOUS_RELEASE_TAG" --apk "$BASE" \
  --work "$NASQO_FIXTURE_WORK" --output upgrade-evidence/pre-install-recapture \
  --review "$NASQO_APPROVED_FIXTURE_REVIEW" --review-sha "$NASQO_APPROVED_FIXTURE_REVIEW_SHA256" \
  --candidate-sha "$NASQO_APPROVED_CANDIDATE_SHA256" --source-sha "$NASQO_APPROVED_CANDIDATE_HEAD" \
  > upgrade-evidence/nonreplacing-preinstall-result.json
require_pass_result() {
  python3 - "$1" <<'PY'
import json,sys
from pathlib import Path
if json.loads(Path(sys.argv[1]).read_text()).get('result')!='PASS':
    raise SystemExit('Acceptance check failed: '+sys.argv[1])
PY
}
require_pass_result upgrade-evidence/nonreplacing-preinstall-result.json
for f in pre-upgrade-manifest.json pre-upgrade-data-result.json upgrade-database-identity.txt preparation-result.json; do
  test ! -e "upgrade-evidence/$f"
  cp "$NASQO_FIXTURE_WORK/prepared/$f" "upgrade-evidence/$f"
done
for suffix in '' -wal -shm; do
  if [[ -f "$NASQO_FIXTURE_WORK/prepared/pre-upgrade.db$suffix" ]]; then
    test ! -e "upgrade-evidence/pre-upgrade.db$suffix"
    cp "$NASQO_FIXTURE_WORK/prepared/pre-upgrade.db$suffix" "upgrade-evidence/pre-upgrade.db$suffix"
  fi
done
require_pass_result upgrade-evidence/pre-upgrade-data-result.json
require_pass_result upgrade-evidence/preparation-result.json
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
python3 "$QA/nonreplacing_gate.py" post --serial "$ANDROID_SERIAL" \
  --baseline-tag "$PREVIOUS_RELEASE_TAG" --apk "$BASE" --work "$NASQO_FIXTURE_WORK" \
  --output upgrade-evidence/post-upgrade-capture > upgrade-evidence/upgrade-data-result.json
require_pass_result upgrade-evidence/upgrade-data-result.json
test "$UI_READY" = 1
for suffix in '' -wal -shm; do
  if [[ -f "upgrade-evidence/post-upgrade-capture/installed.db$suffix" ]]; then
    test ! -e "upgrade-evidence/post-upgrade.db$suffix"
    cp "upgrade-evidence/post-upgrade-capture/installed.db$suffix" "upgrade-evidence/post-upgrade.db$suffix"
  fi
done
adb shell am start -W -n "$PKG/.MainActivity" >/dev/null
PYTHONPATH="$PWD/scripts${PYTHONPATH:+:$PYTHONPATH}" python3 "$QA/verify-android-pending-purchase.owner-handoff.py" --migrated
require_pass_result upgrade-evidence/migrated-purchase-result.json
# Original purchase runner already restarts; capture again through strict collector.
python3 "$QA/nonreplacing_gate.py" restart --serial "$ANDROID_SERIAL" \
  --baseline-tag "$PREVIOUS_RELEASE_TAG" --apk "$BASE" --work "$NASQO_FIXTURE_WORK" \
  --before-db upgrade-evidence/migrated-before.db --after-db upgrade-evidence/migrated-after.db \
  --output upgrade-evidence/restart-capture > upgrade-evidence/nonreplacing-transaction-result.json
require_pass_result upgrade-evidence/nonreplacing-transaction-result.json
adb logcat -d -t 1000 -s NASQO_LIFECYCLE:I AndroidRuntime:E flutter:E > upgrade-evidence/final-log.txt
exit "$CHECKS_FAILED"
