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
mkdir -p qa/acc001-installed
cp ../evidence-harness/qa/acc001-installed/verify_android_rejections.ts qa/acc001-installed/
test "$(git hash-object qa/acc001-installed/verify_android_rejections.ts)" = 3105aafd69aeeed1e78d509dcebc2d5201980daf
test "$(cat acc001-apk/product.sha)" = 39cc0abd982e1989b3ef867725f21fdd3533f09e
test "$(cat acc001-apk/source.blob)" = a54364cdfbe2c71484a726cbbd347f8da534e102
test "$(cat acc001-apk/build-type.txt)" = COMMITTED_OWNER_SOURCE_DEBUG_ONLY
(cd acc001-apk && sha256sum -c SHA256SUMS)
test "$(sha256sum acc001-apk/app-debug.apk | cut -d' ' -f1)" = 714f7ea9fe73f07062f8ea1efcbee8840528782e816d78c8b44494ad82f6fbb9
generated=qa/acc001-installed/.v76-supplemental.ts
trap 'rm -f "$generated"' EXIT
python3 - <<'PY'
from pathlib import Path
root=Path('qa/acc001-installed')
original=(root/'verify_android_rejections.ts').read_text()
start='  const baseline=projection(positive);'
end="\n} catch(error) {\n  fs.writeFileSync(out+'/failure.txt'"
assert original.count(start)==1 and original.count(end)==1
prefix=original.split(start,1)[0]
tail=end+original.split(end,1)[1]
extra=Path('../evidence-harness/qa/acc001-installed/v76-extra-ingress.inc.txt').read_text()
(root/'.v76-supplemental.ts').write_text(prefix+extra+tail)
PY
adb install acc001-apk/app-debug.apk
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
npx tsx "$generated"
