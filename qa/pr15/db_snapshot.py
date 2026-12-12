"""Capture logical SQLite contents from this run's isolated, debuggable emulator."""
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile


def adb(*args):
    return subprocess.check_output(["adb", *args], timeout=20)


package = "com.indexesstore.nasqo_pro_erp"
assert os.environ.get("GITHUB_ACTIONS") == "true" and adb("get-serialno").strip().startswith(b"emulator-")
name = "nasqo_pro_erp.db"
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    names = adb("shell", "run-as", package, "ls", "databases").decode().split()
    assert name in names
    for file in (name, name + "-wal", name + "-journal"):
        if file in names:
            (root / file).write_bytes(adb("exec-out", "run-as", package, "cat", "databases/" + file))
    with sqlite3.connect(root / name) as db:
        db.row_factory = sqlite3.Row
        tables = [r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")]
        domain = {}
        for table in tables:
            quoted = '"' + table.replace('"', '""') + '"'
            rows = [json.dumps(dict(row), sort_keys=True, default=lambda blob: blob.hex())
                    for row in db.execute("SELECT * FROM " + quoted)]
            domain[table] = {"rows": len(rows), "sha256": hashlib.sha256(json.dumps(sorted(rows)).encode()).hexdigest()}
        result = {
            "tables": domain,
            # Record only names and digests of synthetic state, never key material.
            "stateEvidence": {
                row["stateKey"]: {"value": hashlib.sha256(row["payloadJson"].encode()).hexdigest(),
                                  "updated": hashlib.sha256(row["updatedAt"].encode()).hexdigest()}
                for row in db.execute("SELECT stateKey,payloadJson,updatedAt FROM erp_state")
            },
            "stock": [dict(r) for r in db.execute("SELECT id,quantity,avgCost FROM inventory_items ORDER BY id")],
            "sourceLedger": [dict(r) for r in db.execute("SELECT id,entryDate,amount FROM ledger_entries ORDER BY id")],
            "openingLegs": [dict(r) for r in db.execute("SELECT journal_id,account_id,debit_minor,credit_minor FROM journal_lines WHERE journal_id LIKE 'automatic-opening-%' ORDER BY account_id")],
            "readinessMarker": [r[0] for r in db.execute("SELECT payloadJson FROM erp_state WHERE stateKey='automatic_stock_readiness_v1'")],
            "historicalInput": [dict(r) for r in db.execute("SELECT collection,record_id,row_json FROM legacy_operational_rows WHERE collection IN ('inventory','ledger') ORDER BY collection,record_id")],
            "cutovers": [
                json.loads(row[0]) for row in db.execute(
                    "SELECT payloadJson FROM erp_state WHERE stateKey GLOB 'automatic_stock_baseline:*'"
                )
            ],
            "integrity": db.execute("PRAGMA integrity_check").fetchone()[0],
            "foreignKeys": list(db.execute("PRAGMA foreign_key_check")),
            "openings": [dict(r) for r in db.execute("""
                SELECT e.id, e.entryDate, e.amount, e.postingStatus,
                  (SELECT SUM(debit_minor) FROM journal_lines l WHERE l.journal_id=e.id) AS debitMinor,
                  (SELECT SUM(credit_minor) FROM journal_lines l WHERE l.journal_id=e.id) AS creditMinor
                FROM ledger_entries e WHERE e.kind='opening' AND e.id LIKE 'automatic-opening-%'
            """)],
        }
assert result["integrity"] == "ok" and not result["foreignKeys"]
Path("home-android-evidence", sys.argv[1] + ".json").write_text(json.dumps(result, indent=2))
