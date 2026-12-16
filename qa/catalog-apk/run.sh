#!/usr/bin/env bash
# Run inside a fresh Actions emulator. This script has no signing or key-management role.
set -euo pipefail
unset PYTHONOPTIMIZE
[[ "$GITHUB_ACTIONS" = true && "$(adb get-serialno)" == emulator-* ]]
test "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1
[[ "$API" = 30 || "$API" = 36 ]]
test "$(adb shell getprop ro.build.version.sdk | tr -d '\r')" = "$API"
pkg=com.indexesstore.nasqo_pro_erp
installed=$(adb shell pm list packages "$pkg" | tr -d '\r')
[[ -z "$installed" ]]
test "$(git rev-parse HEAD)" = "$AUDIT06_TARGET"
test "$APK_SOURCE" = "$AUDIT06_TARGET"
[[ "$APK_SHA" =~ ^[0-9a-f]{64}$ && "$MANIFEST_SHA" =~ ^[0-9a-f]{64}$ ]]
echo "$APK_SHA  candidate/app-debug.apk" | sha256sum --check -
[[ "$TEST_CERT_SHA256" =~ ^[0-9a-f]{64}$ ]]
tools=$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -n1)
mkdir device-evidence
"$tools/apksigner" verify --print-certs candidate/app-debug.apk > device-evidence/test-signer.txt
python3 - <<'VERIFY'
from pathlib import Path
from scripts.release_gates import extract_cert_sha256
import os
actual = extract_cert_sha256(Path('device-evidence/test-signer.txt').read_text())
assert actual == os.environ['TEST_CERT_SHA256'], "Unexpected test signer"
VERIFY
"$tools/aapt" dump badging candidate/app-debug.apk > device-evidence/test-version.txt
grep -F "package: name='$pkg' versionCode='1304' versionName='1.0.304-qa'" device-evidence/test-version.txt
grep -Fx 'application-debuggable' device-evidence/test-version.txt
timeout 90s adb install candidate/app-debug.apk | grep -F 'Success'
path=$(adb shell pm path "$pkg" | tr -d '\r')
[[ "$path" = package:/data/app/*/base.apk && "$path" != *$'\n'* ]]
test "$(adb shell sha256sum "${path#package:}" | cut -d' ' -f1)" = "$APK_SHA"
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
timeout --kill-after=15s 17m node --import tsx .catalog-device.ts
python3 - <<'PY'
import json, os
from pathlib import Path
e = Path('device-evidence')
entries = [json.loads(x) for x in (e/'bundles.jsonl').read_text().splitlines()]
assert len(entries) == len({x['pid'] for x in entries}) == 3
assert len({x['sha256'] for x in entries}) == 1
assert all(x['sdk'] == os.environ['API'] and x['apk'] == os.environ['APK_SHA'] for x in entries)
result = json.loads((e/'result.json').read_text())
assert result['sha'] == result['ui'] == os.environ['AUDIT06_TARGET']
assert result['restored'] and not result['errors']
assert json.loads((e/'source.json').read_text()) == json.loads((e/'restored.json').read_text())
PY
