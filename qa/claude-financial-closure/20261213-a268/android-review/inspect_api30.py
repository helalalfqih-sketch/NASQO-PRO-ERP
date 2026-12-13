"""Read-only verification of the already downloaded synthetic PR69 API30 artifact.

No product database is opened. The exact historical artifact digest and fixture
identity are mandatory. Temporary extracted SQLite copies are opened mode=ro.
This inspection does not run installed Android acceptance.
"""
import hashlib
import json
import pathlib
import sqlite3
import sys
import tempfile
import zipfile
from datetime import datetime
from zoneinfo import ZoneInfo

EXPECTED_ZIP = "97ce7baec95d10e6bc57195ebdbc4f7b5a273f5da154654467dc1f68c8512293"
EXPECTED_SOURCE = "80f77a95a1950ca0cdf162dc14246b59ac78e0bb"
EXPECTED_HARNESS = "e75748abaa03e210c2d916a1bd7e8f57c067c5a9"

def sha(data):
    return hashlib.sha256(data).hexdigest()

def typed(value):
    if value is None:
        return ["null", None]
    if isinstance(value, bytes):
        return ["blob", value.hex()]
    if isinstance(value, int):
        return ["integer", str(value)]
    if isinstance(value, float):
        return ["real", value.hex()]
    return ["text", value]

def canonical(rows):
    return sorted(json.dumps([typed(v) for v in row],
                             ensure_ascii=False, separators=(",", ":"))
                  for row in rows)

path = pathlib.Path(sys.argv[1]).resolve()
assert sha(path.read_bytes()) == EXPECTED_ZIP, "Historical ZIP identity mismatch"
result = {
    "inspector": "/root/android_evidence",
    "executed_at_asia_aden": datetime.now(ZoneInfo("Asia/Aden")).isoformat(),
    "command": "python3 inspect_api30.py [previously_downloaded_artifact_zip]",
    "artifact_id": 16678810169,
    "artifact_sha256": EXPECTED_ZIP,
    "artifact_original_path": str(path),
    "artifact_url": "https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49118353735/artifacts/16678810169",
    "scope": "Read-only historical synthetic SQLite artifact inspection; not a new emulator run",
}
with zipfile.ZipFile(path) as z:
    assert z.testzip() is None, "ZIP CRC mismatch"
    result["zip_crc"] = "PASS"
    manifest = z.read("EVIDENCE-SHA256SUMS").decode()
    verified = []
    for entry in manifest.splitlines():
        digest, name = entry.split(maxsplit=1)
        name = name.removeprefix("acc001-installed-evidence/")
        assert sha(z.read(name)) == digest, name
        verified.append({"path": name, "sha256": digest})
    result["internal_verified_files"] = verified
    result["source_sha"] = z.read("source.sha").decode().strip()
    result["harness_sha"] = z.read("harness.sha").decode().strip()
    assert result["source_sha"] == EXPECTED_SOURCE
    assert result["harness_sha"] == EXPECTED_HARNESS
    controls = json.loads(z.read("positive-controls.json"))
    assert controls["documentId"] == "acc001-valid-document"
    result["synthetic_fixture"] = controls
    result["apk_sha256_manifest"] = z.read("apk-SHA256SUMS").decode().strip()
    result["original_failure"] = z.read("failure.txt").decode()
    states = {}
    with tempfile.TemporaryDirectory(prefix="nasqo-acc001-api30-review-") as temp:
        for phase in ["before-rejections", "failure-capture"]:
            dbpath = pathlib.Path(temp) / (phase + ".db")
            data = z.read(phase + "/nasqo_pro_erp.db")
            dbpath.write_bytes(data)
            conn = sqlite3.connect(dbpath.as_uri() + "?mode=ro", uri=True)
            conn.execute("PRAGMA query_only=ON")
            try:
                integrity = conn.execute("PRAGMA integrity_check").fetchall()
                foreign_keys = conn.execute("PRAGMA foreign_key_check").fetchall()
                assert integrity == [("ok",)]
                assert foreign_keys == []
                tables = [r[0] for r in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' "
                    "AND name NOT LIKE 'sqlite_%' ORDER BY name")]
                phase_state = {"database_sha256": sha(data), "integrity": "ok",
                               "foreign_key_errors": 0, "tables": {}}
                for table in tables:
                    quoted = '"' + table.replace('"', '""') + '"'
                    cursor = conn.execute("SELECT * FROM " + quoted)
                    columns = [c[0] for c in cursor.description]
                    rows = cursor.fetchall()
                    crows = canonical(rows)
                    phase_state["tables"][table] = {
                        "columns": columns, "row_count": len(rows),
                        "typed_rows_sha256": sha("\n".join(crows).encode()),
                    }
                    if table == "erp_state":
                        states[phase] = {row[0]: dict(zip(columns, row)) for row in rows}
                result[phase] = phase_state
            finally:
                conn.close()
        before = result["before-rejections"]["tables"]
        after = result["failure-capture"]["tables"]
        assert before.keys() == after.keys()
        changed = [name for name in before if before[name] != after[name]]
        assert changed == ["erp_state"], changed
        result["table_comparison"] = {"total": len(before),
                                     "unchanged": len(before) - len(changed),
                                     "changed": changed}
        b, a = states["before-rejections"], states["failure-capture"]
        assert b.keys() == a.keys()
        row_changes = []
        for key in sorted(b):
            if b[key] != a[key]:
                columns = [c for c in b[key] if b[key][c] != a[key][c]]
                row_changes.append({
                    "stateKey": key, "changed_columns": columns,
                    "before_updatedAt": b[key]["updatedAt"],
                    "after_updatedAt": a[key]["updatedAt"],
                    "payload_identical": b[key]["payloadJson"] == a[key]["payloadJson"],
                    "before_payload_sha256": sha(b[key]["payloadJson"].encode()),
                    "after_payload_sha256": sha(a[key]["payloadJson"].encode()),
                })
        assert len(row_changes) == 1
        assert row_changes[0]["stateKey"] == "hybridUiPreferences"
        assert row_changes[0]["changed_columns"] == ["updatedAt"]
        result["row_changes"] = row_changes
result["inspection_result"] = "PASS"
result["installed_acceptance_result"] = "FAIL (historical run; not rerun)"
print(json.dumps(result, indent=2, ensure_ascii=False))

