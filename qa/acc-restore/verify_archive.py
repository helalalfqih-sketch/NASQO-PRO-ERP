"""Verify a GitHub device artifact against its pinned APK manifest and original fixture archive."""
import argparse
import copy
import hashlib
import json
import re
import sqlite3
import tempfile
from decimal import Decimal
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile

DRIVER = "c11122fb4e907619b15f6b5328f31061dee49dc6"
FIXTURES = {
    "30": ("16423155191", "a8c6542ddc83ad82ffb7613451e6e95e40f56e358fc483f8b64610fb13a7fb5c", "83"),
    "36": ("16418337227", "050caa6af43ca284c74bce1d5aba9bc0c614f442d7471fdff95d28e9fe51c8bf", "133"),
}
PACKAGE = "com.indexesstore.nasqo_pro_erp"


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def tables_from_backup(archive, name):
    envelope = json.loads(archive.read(name))
    assert envelope["format"] == "nasqo-android-backup-v1"
    assert sha256(envelope["payload"].encode()) == envelope["sha256"]
    return json.loads(envelope["payload"])["tables"]


def tables_from_snapshot(archive, name):
    tables = json.loads(archive.read(name))["tables"]
    assert len(tables) == 27, name
    return {table: [dict(zip(data["columns"], row, strict=True)) for row in data["rows"]]
            for table, data in tables.items()}


def normalized(table, rows, omit_ui_time=False):
    rows = copy.deepcopy(rows)
    if omit_ui_time and table == "erp_state":
        prefs, = [row for row in rows if row["stateKey"] == "hybridUiPreferences"]
        assert prefs.pop("updatedAt")
    return sorted(json.dumps(row, sort_keys=True, ensure_ascii=False) for row in rows)


def verify_tables(archive, fmt):
    source = tables_from_backup(archive, "qa-small.back")
    safety = tables_from_backup(archive, "protected-destination.back")
    before = tables_from_snapshot(archive, "state-before.json")
    after = tables_from_snapshot(archive, "state-after.json")
    assert set(source) == set(safety) and len(source) == 22
    assert set(before) == set(after)
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "source.sqlite"
        path.write_bytes(archive.read("qa-small.sqlite"))
        with sqlite3.connect(path.as_uri() + "?mode=ro", uri=True) as db:
            db.row_factory = sqlite3.Row
            assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
            assert not db.execute("PRAGMA foreign_key_check").fetchall()
            for table, rows in source.items():
                assert re.fullmatch("[a-z_]+", table)
                physical = [dict(row) for row in db.execute(f'SELECT * FROM "{table}"')]
                assert normalized(table, physical) == normalized(table, rows), ("source", table)
                assert normalized(table, rows, True) == normalized(table, after[table], True), ("restore", table)
                assert normalized(table, safety[table], True) == normalized(table, before[table], True), ("safety", table)
    marker = "QA destination only " + fmt
    assert sum(row["name"] == marker for row in before["accounts"]) == 1
    assert any(row["name"] == marker for row in safety["accounts"])
    assert not any(row["name"] == marker for row in after["accounts"])
    old, = [row for row in before["ledger_entries"] if row["id"] == "home-qa-debit"]
    entry, = [row for row in after["ledger_entries"] if row["id"] == "home-qa-debit"]
    assert old["accountId"] != entry["accountId"] and old["exchangeRate"] == 1
    assert entry["amount"] == 320 and Decimal(str(entry["exchangeRate"])) == Decimal("0.00001")
    counts = json.loads(archive.read("cold-comparison.json"))
    assert counts["integrity"] == "ok" and counts["foreignKeyViolations"] == 0
    for side in ("debit_minor", "credit_minor"):
        assert sum(row[side] for row in after["journal_lines"]) == 44000
    return entry


def verify_ui_and_report(archive, fmt, entry):
    name = "qa-small." + fmt
    states = {
        "preview-approved": [name, "استعادة"],
        "protection-approved": ["توجد بيانات عمل محلية", "حفظ نسخة الأمان"],
        "safety-save": ["SAVE"],
        "replacement-approved": ["تأكيد استبدال قاعدة العمل", "استبدال واستعادة"],
        "restored": ["تمت استعادة النسخة المحلية بنجاح."],
    }
    for stage, words in states.items():
        tree = ElementTree.fromstring(archive.read(f"{stage}-{name}.xml"))
        visible = "\n".join(node.get(attr, "") for node in tree.iter("node") for attr in ("text", "content-desc"))
        assert all(word.casefold() in visible.casefold() for word in words), stage
    receipt = json.loads(archive.read("restore-receipt.json"))
    assert receipt["ok"] is True and receipt["requestId"] == "positive-restore-" + name
    assert receipt["data"]["nativeRestored"] is True and receipt["data"]["restoreMode"] == "operational"
    assert receipt["data"]["fileName"] == name and receipt["data"]["sizeBytes"] == len(archive.read(name))
    report = json.loads(archive.read("native-report-" + fmt + ".json"))
    pids = json.loads(archive.read("process-after.json"))
    assert pids["oldPid"] != report["pid"] == pids["newPid"]
    assert report["engine"] == "AccountingEngine.computeAccountSummary" and report["accountId"] == entry["accountId"]
    debit = Decimal(report["debit"])
    assert Decimal(report["amount"]) * Decimal(report["exchangeRate"]) == debit == Decimal("0.0032")
    assert Decimal(report["credit"]) == 0 and Decimal(report["net"]) == -debit
    trial = archive.read("trial-balance.txt").decode()
    for label in ("ميزان المراجعة", "المبيعات\n320 ريال", "المشتريات\n120 ريال", "متزن"):
        assert label in trial, label
    assert archive.read("trial-balance.png").startswith(b"\x89PNG")
    return str(debit)


def verify_debug_identity(signature, badging, expected_digest):
    assert re.fullmatch("[0-9a-f]{64}", expected_digest), "Expected a pinned certificate SHA-256"
    assert re.search(r"^Number of signers:\s+1$", signature, re.M), "Expected exactly one application signer"
    field = r"^(?:V[1-4](?:\.[0-9]+)? Signer:|Signer #1) certificate "
    names = re.findall(field + r"DN: (.+)$", signature, re.M)
    digests = re.findall(field + r"SHA-256 digest: ([0-9a-fA-F]{64})$", signature, re.M)
    assert names and all(re.search(r"(?:^|,\s*)CN=Android Debug(?:,|$)", name) for name in names), "Expected the Android Debug certificate"
    assert {value.lower() for value in digests} == {expected_digest}, "Certificate fingerprint mismatch"
    lines = badging.splitlines()
    assert lines and lines[0].startswith(f"package: name='{PACKAGE}' "), "Unexpected application ID"
    assert "application-debuggable" in lines, "Expected a debuggable manifest"
    return expected_digest


def verify(args):
    artifact_id, fixture_digest, webview_major = FIXTURES[args.api]
    manifest = json.loads(args.manifest.read_bytes())
    expected_digest = args.digest.removeprefix("sha256:")
    assert re.fullmatch("[0-9a-f]{64}", expected_digest)
    assert re.fullmatch("[0-9a-f]{40}", args.evidence_sha)
    assert sha256(args.archive.read_bytes()) == expected_digest
    assert sha256(args.fixtures.read_bytes()) == fixture_digest
    with ZipFile(args.archive) as archive, ZipFile(args.fixtures) as fixture:
        assert archive.testzip() is None and fixture.testzip() is None
        expected = {
            "application": manifest["commit"], "evidence": args.evidence_sha,
            "apkArtifact": str(manifest["artifact"]), "apk": manifest["apk_sha256"],
            "driver": DRIVER, "producerRun": str(manifest["run"]),
            "previewArtifact": artifact_id, "previewArchive": fixture_digest,
        }
        provenance = dict(line.split("=", 1) for line in archive.read("revisions.txt").decode().splitlines())
        assert all(provenance[k] == value for k, value in expected.items()), "provenance"
        if args.driver_patch:
            assert re.fullmatch("[0-9a-f]{40}", args.driver_patch)
            assert provenance["driverPatch"] == args.driver_patch
        for name in ("qa-small.back", "qa-small.sqlite"):
            assert archive.read(name) == fixture.read(name), name
        certificate = verify_debug_identity(archive.read("apk-signature.txt").decode(),
                                            archive.read("apk-badging.txt").decode(),
                                            manifest["debug_certificate_sha256"])
        result = json.loads(archive.read("positive-result.json"))
        assert result["application"] == manifest["commit"] and result["evidence"] == args.evidence_sha
        assert str(result["sdk"]) == args.api and result["suffix"] == args.format and result["offline"] is True
        entry = verify_tables(archive, args.format)
        debit = verify_ui_and_report(archive, args.format, entry)
        version, = [line.strip() for line in archive.read("webview.txt").decode().splitlines() if "Current WebView package" in line]
        assert re.search(r"[, ]" + webview_major + r"\.", version), version
    return {"api": args.api, "format": args.format, "sha256": expected_digest, "reportDebit": debit,
            "historicalRate": str(entry["exchangeRate"]), "rawTables": 27, "nativeBackupTables": 22,
            "debitMinor": 44000, "creditMinor": 44000, "debugCertificateSha256": certificate, "webview": version}


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run with Python assertions enabled.")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--fixtures", type=Path, required=True)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--digest", required=True)
    parser.add_argument("--evidence-sha", required=True)
    parser.add_argument("--driver-patch", help="Expected Git blob for an amended device driver")
    parser.add_argument("--api", choices=FIXTURES, required=True)
    parser.add_argument("--format", choices=("back", "sqlite"), required=True)
    print(json.dumps(verify(parser.parse_args())))
