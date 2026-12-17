#!/usr/bin/env bash
# After scripts/verify-android-home.ts on the same isolated debug emulator.
set -euo pipefail
cd "$(dirname "$0")/../.."
python3 -B - "${1:?Pass app-debug-androidTest.apk}" <<'PY'
import hashlib
import io
import json
import os
import re
import runpy
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

sys.path.insert(0, "qa/audit04-preservation")
from preservation import PACKAGE, compare, snapshot, verify_identity

required_tables = runpy.run_path("scripts/verify-android-upgrade-data.py")["REQUIRED_V10_TABLES"]

def require(condition, reason):
    if not condition:
        raise SystemExit(reason)

apk = Path(sys.argv[1]).resolve(strict=True)
require(apk.is_file() and apk.suffix == ".apk", "Missing instrumentation APK")
require(os.environ.get("GITHUB_ACTIONS") == "true", "CI synthetic emulator only")
device = subprocess.check_output(["adb", "get-serialno"], text=True, timeout=20).strip()
require(re.fullmatch(r"emulator-[0-9]+", device), "An isolated emulator is required")
adb = ["adb", "-s", device]

def shell(*args):
    return subprocess.check_output(adb + ["shell", *args], text=True, timeout=30).strip()

def read(*args):
    return subprocess.check_output(adb + ["exec-out", "run-as", PACKAGE, *args], timeout=45)

require(shell("getprop", "ro.kernel.qemu") == "1", "Not a virtual device")
sdk = shell("getprop", "ro.build.version.sdk")
home = json.loads(Path("home-android-evidence/result.json").read_text())
require(home.get("passed") is True and home.get("offline") is True and home.get("records") == 2
        and home.get("sdk") == sdk, "Matching synthetic home regression evidence required")
out = Path("test-results/print360-device")
out.mkdir(parents=True, exist_ok=True)

def evidence(name, data):
    (out / name).write_text(json.dumps(data, sort_keys=True, indent=2) + "\n")

def check_fixture(db):
    def rows(sql):
        return db.execute(sql).fetchall()
    require(rows("SELECT id, direction, amount, currency, entryNumber, documentNumber, deleted FROM ledger_entries "
                 "ORDER BY entryNumber") == [
                     ("home-qa-debit", "debit", 320, "sar", 1001, "QA-HOME-1001", 0),
                     ("home-qa-credit", "credit", 120, "sar", 1002, "QA-HOME-1002", 0)],
            "Missing synthetic home invoices or changed ledger")
    require(rows("SELECT l.journal_id, count(*), sum(l.debit_minor), sum(l.credit_minor) FROM journal_lines l "
                 "JOIN journal_entries j ON j.id=l.journal_id WHERE j.currency='sar' GROUP BY l.journal_id "
                 "ORDER BY l.journal_id") == [
                     ("home-qa-credit", 2, 12000, 12000), ("home-qa-debit", 2, 32000, 32000)],
            "Synthetic journal mismatch")
    require(rows("SELECT ledger_id, item_id, quantity, unit_price_minor FROM invoice_lines ORDER BY ledger_id")
            == [("home-qa-credit", None, 1, 12000), ("home-qa-debit", None, 1, 32000)], "Invoice line mismatch")
    require(rows("SELECT sku, quantity, avgCost FROM inventory_items ORDER BY sku")
            == [("QA-L", 0, 0), ("QA-S", 0, 0)] and rows("SELECT count(*) FROM stock_movements") == [(0,)],
            "Synthetic inventory mismatch")

def capture(stage):
    shell("am", "force-stop", PACKAGE)
    name = "nasqo_pro_erp.db"
    remote = "databases/" + name
    identity = {"device": device, "package": PACKAGE, "uid": int(shell("run-as", PACKAGE, "id", "-u")),
                "database_identity": shell("run-as", PACKAGE, "stat", "-c", "%d:%i:%u", remote)}
    verify_identity(identity, identity)
    names = shell("run-as", PACKAGE, "ls", "-1", "databases").splitlines()
    require(name in names, "Installed database missing")
    with tempfile.TemporaryDirectory(prefix="print360-") as folder:
        database = Path(folder) / name
        for suffix in ("", "-wal", "-shm", "-journal"):
            if name + suffix in names:
                (Path(folder) / (name + suffix)).write_bytes(read("cat", remote + suffix))
        records = snapshot(database)
        require(required_tables <= records["tables"].keys(), "A protected ERP table is missing")
        db = sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)
        try:
            check_fixture(db)
        finally:
            db.close()
    # Persist counts and typed table digests only. No database, sidecars or raw rows in artifacts.
    evidence(stage + ".json", {"identity": identity, "sdk": sdk, "tables": {
        table: {"count": data["count"], "sha256": data["sha256"]} for table, data in records["tables"].items()}})
    return identity, records

identity, before = capture("before")
subprocess.run(adb + ["install", "-r", "-t", str(apk)], check=True, timeout=120)
runner = PACKAGE + ".test/" + PACKAGE + ".printing.PrintRunner"
try:
    result = subprocess.run(adb + ["shell", "am", "instrument", "-w", "-r", runner],
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=240)
    (out / "instrumentation.txt").write_text(result.stdout)
    print(result.stdout)
    if result.returncode == 0 and "PRINT360_INSTRUMENTATION_PASS" in result.stdout:
        subprocess.run(["npx", "tsx", "qa/print360/live-bridge.ts"], check=True, timeout=300)
finally:
    final_identity, after = capture("after")
    verify_identity(identity, final_identity)
    comparison = compare(before, after)
    require(before == after, "Protected database snapshot changed")
    evidence("preservation.json", comparison)
require(result.returncode == 0 and "PRINT360_INSTRUMENTATION_PASS" in result.stdout
        and re.search(r"(?m)^INSTRUMENTATION_CODE: -1\s*$", result.stdout), "Print instrumentation failed")

files = [n + ".pdf" for n in ("sale-58", "sale-80", "return-112", "purchase-A4", "voucher-A5",
                               "label-qr", "label-128", "arabic-80", "arabic-label")]
archive = read("tar", "-cf", "-", "-C", "files/print-evidence", *files)
digests = {}
with tarfile.open(fileobj=io.BytesIO(archive), mode="r:") as tar:
    require(sorted(tar.getnames()) == sorted(files), "Expected exactly the synthetic PDF fixtures")
    for item in tar:
        require(item.isfile() and 100 < item.size <= 16 * 1024 * 1024, "Invalid synthetic PDF member")
        data = tar.extractfile(item).read()
        require(data.startswith(b"%PDF-") and b"%%EOF" in data[-1024:], "Incomplete PDF")
        (out / item.name).write_bytes(data)
        digests[item.name] = hashlib.sha256(data).hexdigest()
evidence("result.json", {"sdk": sdk, "source": os.environ.get("GITHUB_SHA"),
                         "instrumentation_sha256": hashlib.sha256(apk.read_bytes()).hexdigest(),
                         "pdf_sha256": digests, "protected_tables": comparison["protected_tables"],
                         "instrumentation": "PASS", "physical_delivery": "NOT_TESTED"})
print("PRINT360_DEVICE_PASS")
PY
