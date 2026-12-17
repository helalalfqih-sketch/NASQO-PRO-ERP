#!/usr/bin/env bash
# Run after flutter create and setup-android-hybrid.mjs on the generated build tree.
set -euo pipefail
cd "$(dirname "$0")/../.."
python3 - <<'PY'
import re
import shutil
from pathlib import Path

app = Path("flutter_app/android/app")
gradle = app / "build.gradle.kts"
package = "com.indexesstore.nasqo_pro_erp.printing"
runner = f'testInstrumentationRunner = "{package}.PrintRunner"'
sources = [Path("qa/print360/device") / f"{name}.java" for name in (
    "PrintRunner", "LocalDevicesTest", "NetworkPrintersTest", "ReceiptTest", "RasterProtocolsTest", "QueueTest")]
if not gradle.is_file() or not all(f.is_file() for f in sources):
    raise SystemExit("Generated Android project or instrumentation sources missing")
text = gradle.read_text()
configured = re.findall(r'(?m)^\s*testInstrumentationRunner\s*=.*$', text)
if configured:
    if len(configured) != 1 or configured[0].strip() != runner:
        raise SystemExit("A different instrumentation runner is configured")
else:
    text, count = re.subn(r'(?m)^( *defaultConfig\s*\{) *$', lambda m: m[1] + "\n        " + runner, text)
    if count != 1:
        raise SystemExit("Expected one Android defaultConfig block")
    gradle.write_text(text)
target = app / "src/androidTest/java" / package.replace(".", "/")
target.mkdir(parents=True, exist_ok=True)
for source in sources:
    shutil.copyfile(source, target / source.name)
print("Prepared print instrumentation in androidTest")
PY
