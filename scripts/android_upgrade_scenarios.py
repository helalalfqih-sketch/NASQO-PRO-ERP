"""Run post-upgrade read-only and local CRUD scenarios on isolated CI only."""
from contextlib import closing
import importlib.util
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import tempfile

PACKAGE = "com.indexesstore.nasqo_pro_erp"
DB = f"/data/user/0/{PACKAGE}/databases/nasqo_pro_erp.db"
EVIDENCE = Path("upgrade-evidence")
SIDECARS = ("", "-wal", "-shm", "-journal")
HERE = Path(__file__).resolve().parent


def adb(*args):
    return subprocess.run(["adb", *args], check=True, capture_output=True, timeout=45).stdout


def stop():
    adb("shell", "am", "force-stop", PACKAGE)


def exists(path):
    # Do not misclassify an ADB/transport failure as an absent sidecar.
    state = adb("shell", f"if test -f {path}; then echo present; else echo absent; fi")
    if state.strip() not in (b"present", b"absent"):
        raise AssertionError("Unexpected response while checking emulator DB file")
    return state.strip() == b"present"


def exact_snapshot(path):
    with closing(sqlite3.connect(f"file:{path}?mode=ro", uri=True)) as conn:
        assert conn.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
        assert not conn.execute("PRAGMA foreign_key_check").fetchall()
        names = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*'"
        )
        return {
            name: conn.execute(f'SELECT * FROM "{name.replace(chr(34), chr(34)*2)}" ORDER BY rowid').fetchall()
            for (name,) in names
        }


def snapshot_device():
    stop()
    with tempfile.TemporaryDirectory(prefix="nasqo-upgrade-read-") as temp:
        target = str(Path(temp) / "db")
        assert exists(DB)
        for suffix in SIDECARS:
            if exists(DB + suffix):
                adb("pull", DB + suffix, target + suffix)
        return exact_snapshot(target)


def local_fixture(path, manifest):
    # Copy the schema from the already verified synthetic post-upgrade DB.
    # The seeded copy is distinct; the snapshot and original device DB are never edited.
    source = EVIDENCE / "post-upgrade.db"
    spec = importlib.util.spec_from_file_location("preservation", HERE / "verify-android-upgrade-data.py")
    verifier = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(verifier)
    preservation = verifier.verify_db(source, EVIDENCE / "pre-upgrade-manifest.json")
    assert preservation["fixtureScenario"] == "operational"
    empty_fixture(source, path)
    verifier.seed_db(path, manifest, scenario="local-crud")
    report = verifier.verify_db(path, manifest)
    (EVIDENCE / "local-crud-fixture-result.json").write_text(json.dumps(report, ensure_ascii=False) + "\n")
    with closing(sqlite3.connect(path)) as conn:
        assert conn.execute("PRAGMA journal_mode=DELETE").fetchone()[0] == "delete"


def check(script, *args):
    return subprocess.run([sys.executable, str(HERE / script), *args], check=False).returncode == 0


def empty_fixture(source, path):
    # Copy only production schema definitions into a NEW empty database.
    # Do not copy then remove catalog rows from any pre-existing workspace.
    assert not path.exists(), "Never reuse an existing catalog fixture path"
    with closing(sqlite3.connect(f"file:{source}?mode=ro", uri=True)) as src, closing(sqlite3.connect(path)) as dst:
        definitions = src.execute(
            "SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*' "
            "ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'view' THEN 2 ELSE 3 END"
        ).fetchall()
        for (sql,) in definitions:
            dst.execute(sql)
        version = src.execute("PRAGMA user_version").fetchone()[0]
        dst.execute(f"PRAGMA user_version={version}")
        dst.commit()
    assert not any(exact_snapshot(path).values()), "Empty scenario must start without records"


def validate_catalog_delta(before, after):
    assert set(before) == set(after)
    old = {row[0]: row for row in before["inventory_items"]}
    new = {row[0]: row for row in after["inventory_items"]}
    assert all(new.get(key) == row for key, row in old.items()), "Existing card changed"
    added = [row for key, row in new.items() if key not in old]
    assert len(added) == 1 and added[0][1] == "NASQO-Synthetic-Card"
    assert added[0][3:6] == (0, 0, ""), "New catalog card must be unassigned and have zero stock and cost"
    old_units = {row[0]: row for row in before["inventory_unit_settings"]}
    new_units = {row[0]: row for row in after["inventory_unit_settings"]}
    assert all(new_units.get(key) == row for key, row in old_units.items()), "Existing item units changed"
    protected = ("accounts", "warehouses", "ledger_entries", "invoice_lines",
                 "journal_entries", "journal_lines", "stock_movements",
                 "stock_posting_documents", "stock_posting_lines", "legacy_stock_openings",
                 "legacy_unverified_stock")
    assert all(before[table] == after[table] for table in protected), "Catalog mutated historical accounting or stock"


def with_isolated_fixture(path, checks):
    stop()
    owner = adb("shell", "stat", "-c", "%u:%g", DB).decode().strip()
    assert re.fullmatch(r"\d+:\d+", owner) and not owner.startswith("0:")
    saved = adb("shell", "mktemp", "-d", DB.rsplit("/", 1)[0] + "/nasqo-qa-XXXXXX").decode().strip()
    assert re.fullmatch(re.escape(DB.rsplit("/", 1)[0]) + r"/nasqo-qa-[A-Za-z0-9]+", saved)
    moved, installed = [], False
    try:
        for suffix in SIDECARS:
            if exists(DB + suffix):
                adb("shell", "mv", DB + suffix, saved + "/original" + suffix)
                moved.append(suffix)
        assert "" in moved
        staged = saved + "/fixture.db"
        adb("push", str(path), staged)
        adb("shell", "chown", owner, staged)
        adb("shell", "chmod", "600", staged)
        adb("shell", "mv", staged, DB)
        installed = True
        adb("shell", "restorecon", DB)
        adb("shell", "am", "start", "-W", "-n", PACKAGE + "/.MainActivity")
        return checks()
    finally:
        stop()
        if installed:
            for suffix in SIDECARS:
                adb("shell", "rm", "-f", DB + suffix)
        for suffix in moved:
            adb("shell", "mv", saved + "/original" + suffix, DB + suffix)
        adb("shell", "rm", "-f", saved + "/fixture.db")
        adb("shell", "rmdir", saved)


def writable_checks():
    before = snapshot_device()
    adb("shell", "am", "start", "-W", "-n", PACKAGE + "/.MainActivity")
    catalog = check("verify-android-catalog.py", "--local-crud")
    if catalog:
        validate_catalog_delta(before, snapshot_device())
        (EVIDENCE / "catalog-integrity-result.json").write_text('{"result":"PASS"}\n')
    crud = check("verify-android-crud.py")
    return catalog and crud


def main():
    assert os.environ.get("GITHUB_ACTIONS") == "true"
    assert os.environ.get("NASQO_ANDROID_UPGRADE_DATA_CHECK") == "true"
    assert adb("get-serialno").decode().strip().startswith("emulator-")
    assert adb("shell", "getprop", "ro.build.version.sdk").strip() == b"36"
    baseline = snapshot_device()
    adb("shell", "am", "start", "-W", "-n", PACKAGE + "/.MainActivity")
    catalog = check("verify-android-catalog.py", "--verify-preserved")
    denied = check("verify-android-crud.py", "--verify-denied")
    assert snapshot_device() == baseline, "Protected upgrade records changed"
    with tempfile.TemporaryDirectory(prefix="nasqo-local-crud-") as temp:
        root = Path(temp)
        local_fixture(root / "fixture.db", root / "manifest.json")
        empty_fixture(EVIDENCE / "post-upgrade.db", root / "empty.db")
        empty = with_isolated_fixture(
            root / "empty.db", lambda: check("verify-android-catalog.py", "--verify-empty")
        )
        assert snapshot_device() == baseline, "Protected DB was not restored after empty check"
        writable = with_isolated_fixture(root / "fixture.db", writable_checks)
    assert snapshot_device() == baseline, "Protected DB was not restored exactly"
    adb("shell", "am", "start", "-W", "-n", PACKAGE + "/.MainActivity")
    if not (catalog and denied and empty and writable):
        raise SystemExit("At least one protected/local-only catalog or CRUD assertion failed")


if __name__ == "__main__":
    main()
