#!/usr/bin/env bash
set -euo pipefail
bash .install-host.sh
timeout --kill-after=15s 17m node --import tsx .catalog-device.ts
test "$(wc -l < device-evidence/starts.jsonl)" = 3
test "$(wc -l < device-evidence/bundles.jsonl)" = 3
test -s device-evidence/result.json
echo "$APK_SHA  candidate/app-debug.apk" | sha256sum --check -
