#!/usr/bin/env bash
# Real Android host-to-React acceptance on an exact SHA-verified Debug APK.
# Run all commands in ONE shell: the emulator action otherwise splits variables.
set -euo pipefail
API="$1"
case "$API" in 30|36) ;; *) echo "Unsupported test API $API" >&2; exit 2;; esac
OUT="qa/hybrid-e2e/results/api$API"
mkdir -p "$OUT"
APK="$(find qa/hybrid-e2e/source-artifact -name app-debug.apk -type f -print -quit)"
test -n "$APK" && test -s "$APK"
actual="$(sha256sum "$APK" | cut -d' ' -f1)"
saved="$(find qa/hybrid-e2e/source-artifact -name debug-apk.sha256 -type f -print -quit)"
test -s "$saved"
expected="$(cut -d' ' -f1 "$saved")"
test "$actual" = "$expected" || { echo "APK_SHA256_MISMATCH" >&2; exit 1; }
printf '%s\n' "$actual" > "$OUT/debug-apk-sha256.txt"
trap 'result=$?; adb logcat -d -s NASQO_LIFECYCLE:I NASQO_HYBRID:E "*:S" > "$OUT/sanitized-native-lifecycle.log" 2>/dev/null || true; adb exec-out screencap -p > "$OUT/synthetic-emulator-screen.png" 2>/dev/null || true; find "$OUT" -maxdepth 1 -type f ! -name QA-SHA256SUMS -print0 | sort -z | xargs -0 -r sha256sum > "$OUT/QA-SHA256SUMS"; exit "$result"' EXIT
adb install -r "$APK"
adb shell am start -n com.indexesstore.nasqo_pro_erp/.MainActivity
sleep 15
ready=0
for attempt in $(seq 1 35); do
  PID="$(adb shell pidof com.indexesstore.nasqo_pro_erp 2>/dev/null | tr -d '\r' | awk '{print $1}' || true)"
  if [ -n "$PID" ]; then
    adb forward tcp:9222 "localabstract:webview_devtools_remote_$PID" 2>/dev/null || true
    if curl -fsS --max-time 4 http://127.0.0.1:9222/json > "$OUT/devtools-targets.json" 2>/dev/null &&
       grep -q 'appassets.androidplatform.net' "$OUT/devtools-targets.json"; then
      ready=1
      break
    fi
  fi
  sleep 2
done
if [ "$ready" != 1 ]; then
  echo "REAL_WEBVIEW_DEBUG_TARGET_MISSING" >&2
  exit 1
fi
echo "ACTUAL_KOTLIN_WEBVIEW_DEBUG_TARGET_DISCOVERED"
python3 qa/hybrid-e2e/cdp_native_react.py --api "$API" --output "$OUT/real-native-react-results.json"
python3 - "$OUT/real-native-react-results.json" <<'PY'
import json,sys
r=json.load(open(sys.argv[1],encoding="utf-8"))
print("REAL_ANDROID_API",r.get("api"),"RESULT",r.get("status"))
if r.get("status")=="PARTIAL_REAL_E2E_PASS":
  n=r["tests"]["nativeDartBridgeAndIntegrity"]
  print("NATIVE_SNAPSHOT_EVIDENCE",{k:n.get(k) for k in ("fullSnapshotBytes","chunks","maxNativeChunkBytes","maxObservedReplyJsonChars","structuralAndFinancialParity","totalRealNativeResponses")})
  print("NEGATIVE_SCENARIOS",n.get("failureScenarios"))
  print("BOOTSTRAP",r["tests"]["realReactBootstrap"])
  print("SYNTHETIC_NATIVE_SEED",r["tests"].get("syntheticAccountFixtureSeed"))
  print("MULTICHUNK_REACT_BOOT",r["tests"].get("realReactMultichunkBootstrap"))
  print("ACTUAL_REACT_SETTINGS_REFRESH",r["tests"].get("realReactSettingsRefresh"))
  print("TAMPER",r["tests"]["realReactCorruptedHashFailsClosed"])
PY
