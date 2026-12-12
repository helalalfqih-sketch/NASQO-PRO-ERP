#!/usr/bin/env python3
"""Verify original synthetic v10->v11 Android Debug evidence with read-only SQLite.

This audits an OLDER debug candidate and may not close signed/current DATA gates.
No production database, APK, device, signing key or publication is accessed.
"""
import argparse
import base64
from collections import Counter
import hashlib
import io
import json
import sqlite3
import tempfile
from pathlib import Path
from zipfile import ZipFile

PIN = "9d932dc88bb39ecc929aaf7116cc8dd5b7cffd3e05427687577e2359c3f13ef8"
SOURCE = "1bbf6b4eba1bb6a779dbceb6461e2173c88d66fa"
EVIDENCE = "f3fb04132d23ab950958c535266bda998669050d"
EXPECTED_DELTAS = {
    "bridge_idempotency_keys": 1, "erp_state": 1, "invoice_lines": 1,
    "journal_entries": 1, "journal_lines": 2, "ledger_entries": 1,
    "stock_movements": 1, "stock_posting_documents": 1,
    "stock_posting_lines": 1, "sync_outbox": 1,
}


def ensure(condition, message):
    if not condition:
        raise AssertionError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def open_read_only(path):
    db = sqlite3.connect("file:" + str(Path(path).resolve()) + "?mode=ro", uri=True)
    db.execute("PRAGMA foreign_keys=ON")
    ensure(db.execute("PRAGMA integrity_check").fetchone()[0] == "ok", "SQLite integrity failure")
    ensure(db.execute("PRAGMA foreign_key_check").fetchall() == [], "Foreign-key violation")
    return db


def tables(db):
    return sorted(row[0] for row in db.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"))


def columns(db, table):
    return tuple(row[1] for row in db.execute('PRAGMA table_info("' + table + '")'))


def serialized_rows(db, table):
    names = columns(db, table)
    ensure(names, "Missing table columns")
    def preserve_cell(value):
        # SQLite BLOB bytes are compared exactly, never decoded as financial text.
        return {"__blob_base64__": base64.b64encode(value).decode("ascii")} if isinstance(value, bytes) else value
    return Counter(json.dumps([preserve_cell(value) for value in row],
                              ensure_ascii=False, separators=(",", ":"))
                   for row in db.execute('SELECT * FROM "' + table + '"'))


def historical_integrity(before, after):
    original = tables(before)
    target = tables(after)
    ensure(len(original) == 26 and set(target) == set(original) | {"android_metadata"}
           and len(target) == 27, "Unexpected v10-to-v11 table set")
    digests = []
    for table in original:
        ensure(columns(before, table) == columns(after, table),
               "Historical schema column changed: " + table)
        old = serialized_rows(before, table)
        new = serialized_rows(after, table)
        ensure(old == new, "Historical row mismatch: " + table)
        digests.append(table + ":" + sha(json.dumps(sorted(old.items())).encode()))
    return {"preservedTables": len(original), "postTables": len(target),
            "exactPrePostHistorySha256": sha("\n".join(digests).encode()),
            "tableNames": original}


def purchase_delta(before, after, result):
    prior = tables(before)
    ensure(prior == tables(after) and len(prior) == 27,
           "Unexpected schema after debug post-migration purchase")
    changes = {}
    for table in prior:
        if table == "inventory_items":
            old = {r[0]: tuple(r) for r in before.execute("SELECT * FROM inventory_items")}
            new = {r[0]: tuple(r) for r in after.execute("SELECT * FROM inventory_items")}
            ensure(set(old) == set(new), "Inventory item deleted/added by purchase")
            changed = [key for key in old if old[key] != new[key]]
            ensure(changed == ["item_2"], "Unexpected inventory historical change")
            old_row = old["item_2"]
            new_row = new["item_2"]
            ensure(new_row[3] - old_row[3] == 1 and old_row[:3] == new_row[:3]
                   and old_row[4:] == new_row[4:],
                   "Purchase changed inventory cost or unexpected attribute")
            ensure(old_row[3] == result["quantityBefore"] and
                   new_row[3] == result["quantityAfter"],
                   "Inventoried quantity does not match device evidence")
            changes[table] = {"changedItem": "item_2", "before": old_row[3], "after": new_row[3]}
        else:
            old, new = serialized_rows(before, table), serialized_rows(after, table)
            ensure(all(new[k] >= count for k, count in old.items()),
                   "Historical data removed or changed: " + table)
            count_delta = sum(new.values()) - sum(old.values())
            ensure(count_delta == EXPECTED_DELTAS.get(table, 0),
                   "Unexpected new rows in " + table)
            if count_delta:
                changes[table] = {"newRows": count_delta}
    doc = result["documentId"]
    ensure(before.execute("SELECT count(*) FROM ledger_entries WHERE id=?", (doc,)).fetchone()[0] == 0,
           "New document already existed before purchase")
    ensure(after.execute("SELECT count(*) FROM ledger_entries WHERE id=?", (doc,)).fetchone()[0] == 1,
           "New document not uniquely recorded")
    for table, col in (("journal_entries", "id"), ("invoice_lines", "ledger_id"),
                       ("stock_posting_documents", "id")):
        ensure(after.execute('SELECT count(*) FROM "' + table + '" WHERE "' + col + '"=?',
                             (doc,)).fetchone()[0] > 0,
               "Purchase lacks matching authoritative source in " + table)
    for name, db, expected in (("before", before, 962500), ("after", after, 1087500)):
        d,c = db.execute("SELECT sum(debit_minor),sum(credit_minor) FROM journal_lines").fetchone()
        ensure(d == c == expected, "Unbalanced "+name+" journal")
    ensure(result["journalBalancedMinor"] == 1087500 and
           result["newInvoicesAfterRestart"] == 1 and result["stockMovements"] == 1,
           "Unverified post-migration transaction assertion")
    return changes


def verify(archive):
    archive = Path(archive)
    contents = archive.read_bytes()
    ensure(sha(contents) == PIN, "Migration evidence artifact SHA mismatch")
    with ZipFile(io.BytesIO(contents)) as z:
        report = json.loads(z.read("qa-debug-schema-report.json"))
        purchase = json.loads(z.read("migrated-purchase-result.json"))
        base = json.loads(z.read("upgrade-data-result.json"))
        ensure(report.get("applicationSha") == SOURCE and
               report.get("evidenceSha") == EVIDENCE and
               z.read("application-sha.txt").decode().strip() == SOURCE,
               "Incorrect Debug app source identity")
        ensure(report.get("signedUpgradeAcceptance") is False and
               report.get("api") == 36 and report.get("initialUserVersion") == 10,
               "Debug evidence incorrectly treated as signed upgrade")
        ensure(purchase.get("headSha") == EVIDENCE and purchase.get("userVersion") == 11,
               "Migrated Debug purchase is not the original recorded source")
        ensure(purchase.get("databaseBefore") == purchase.get("databaseAfter")
               and bool(purchase.get("databaseBefore")),
               "In-place synthetic database identity not demonstrated")
        ensure(base.get("integrity") == "ok" and base.get("foreignKeyErrors") == 0
               and base.get("backupSourcePreserved") is True
               and base.get("backupRoundtrip", {}).get("restoredVerified") is True
               and base["backupRoundtrip"].get("restoredUserVersion") == 11
               and base["backupRoundtrip"].get("restoredJournalMinor") == 962500,
               "Backup/source/foreign-key evidence incomplete")
        with tempfile.TemporaryDirectory(prefix="nasqo-blocked13-debug-") as td:
            extracted = {}
            for filename in ("pre-upgrade.db", "post-upgrade.db",
                             "migrated-before.db", "migrated-after.db"):
                p = Path(td) / filename
                p.write_bytes(z.read(filename))
                extracted[filename] = p
            with open_read_only(extracted["pre-upgrade.db"]) as pre, \
                 open_read_only(extracted["post-upgrade.db"]) as post, \
                 open_read_only(extracted["migrated-before.db"]) as before, \
                 open_read_only(extracted["migrated-after.db"]) as after:
                ensure(pre.execute("PRAGMA user_version").fetchone()[0] == 10,
                       "Source is not v10")
                ensure(all(db.execute("PRAGMA user_version").fetchone()[0] == 11
                           for db in (post, before, after)), "Migration does not reach v11")
                history = historical_integrity(pre, post)
                ensure(tables(post) == tables(before), "Schema changed before purchasing")
                for table in tables(post):
                    ensure(columns(post, table) == columns(before, table) and
                           serialized_rows(post, table) == serialized_rows(before, table),
                           "Migrated pre-purchase source not preserved: " + table)
                delta = purchase_delta(before, after, purchase)
            hashes = {name: sha(path.read_bytes()) for name,path in extracted.items()}
    return {
        "scope": "PREVIOUS_DEBUG_APK_ONLY; not current candidate signed in-place acceptance",
        "applicationSha": SOURCE, "evidenceSha": EVIDENCE,
        "runId": 48994665222, "artifactId": 16625619468, "artifactSha256": PIN,
        "sourceV10": True, "targetV11": True,
        "historical": history, "delta": delta, "databaseFilesSha256": hashes,
        "sqliteIntegrity": "ok", "foreignKeyErrors": 0,
        "journalBeforeMinor": 962500, "journalAfterMinor": 1087500,
        "documentId": purchase["documentId"],
        "uidPersistenceAcrossCurrentSignedUpgrade": "NOT_TESTED",
        "signedUpgradeAccepted": False, "currentCandidateAccepted": False,
        "data02DebugScope": "PASS", "data03DebugScope": "PASS",
        "productionDecision": "NO-GO",
    }


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--artifact", required=True)
    p.add_argument("--output", required=True)
    args = p.parse_args()
    result = verify(args.artifact)
    out = Path(args.output)
    out.parent.mkdir(parents=True,exist_ok=True)
    out.write_text(json.dumps(result,indent=2,ensure_ascii=False)+"\n")
    print("DEBUG_TABLES_PRESERVED=26; V11_TABLES=27; JOURNALS_BALANCED; UID_SIGNED=NOT_TESTED")
    print("DEBUG_PURCHASE=PASS; SIGNED_UPGRADE=NOT_ACCEPTED")


if __name__ == "__main__":
    main()
