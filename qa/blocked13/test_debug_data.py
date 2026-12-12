"""Independent negative controls for original v10->v11 Debug SQLite evidence."""
import json
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from qa.blocked13.verify_debug_data import historical_integrity, open_read_only, purchase_delta, verify


class DebugDataPreservationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.path = Path(os.environ["DEBUG_MIGRATION_ARTIFACT"])
        with ZipFile(cls.path) as z:
            cls.original = {name: z.read(name) for name in
                            ("pre-upgrade.db", "post-upgrade.db",
                             "migrated-before.db", "migrated-after.db")}
            cls.purchase = json.loads(z.read("migrated-purchase-result.json"))

    def extracted(self):
        d = tempfile.TemporaryDirectory(prefix="nasqo-migrate-negative-")
        root = Path(d.name)
        paths = {}
        for name, raw in self.original.items():
            p = root / name
            p.write_bytes(raw)
            paths[name] = p
        self.addCleanup(d.cleanup)
        return paths

    def test_verified_original_debug_archive_has_exact_rows(self):
        report = verify(self.path)
        self.assertEqual(report["historical"]["preservedTables"], 26)
        self.assertEqual(report["historical"]["postTables"], 27)
        self.assertEqual(report["journalBeforeMinor"], 962500)
        self.assertEqual(report["journalAfterMinor"], 1087500)
        self.assertFalse(report["currentCandidateAccepted"])
        self.assertFalse(report["signedUpgradeAccepted"])
        self.assertEqual(report["data03DebugScope"], "PASS")

    def test_tampered_original_archive_is_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "altered.zip"
            p.write_bytes(self.path.read_bytes() + b"modified")
            with self.assertRaisesRegex(AssertionError, "artifact SHA mismatch"):
                verify(p)

    def test_historical_account_mutation_rejected(self):
        p = self.extracted()
        with sqlite3.connect(p["post-upgrade.db"]) as db:
            db.execute("UPDATE accounts SET name = ? WHERE id = (SELECT id FROM accounts LIMIT 1)",
                       ("CORRUPTED_HISTORICAL",))
        with open_read_only(p["pre-upgrade.db"]) as old, open_read_only(p["post-upgrade.db"]) as new:
            with self.assertRaisesRegex(AssertionError, "Historical row mismatch: accounts"):
                historical_integrity(old,new)

    def test_deleted_legacy_table_rejected(self):
        p = self.extracted()
        with sqlite3.connect(p["post-upgrade.db"]) as db:
            db.execute("DROP TABLE legacy_unverified_stock")
        with open_read_only(p["pre-upgrade.db"]) as old, open_read_only(p["post-upgrade.db"]) as new:
            with self.assertRaisesRegex(AssertionError, "Unexpected v10-to-v11 table set"):
                historical_integrity(old,new)

    def test_deleted_new_invoice_line_rejected(self):
        p = self.extracted()
        with sqlite3.connect(p["migrated-after.db"]) as db:
            db.execute("DELETE FROM invoice_lines WHERE ledger_id = ?", (self.purchase["documentId"],))
        # Removing the linked invoice line must be stopped at the earlier FK gate,
        # before any weaker record-delta test could incorrectly pass.
        with self.assertRaisesRegex(AssertionError, "Foreign-key violation"):
            with open_read_only(p["migrated-before.db"]) as old, open_read_only(p["migrated-after.db"]) as new:
                purchase_delta(old,new,self.purchase)

    def test_missing_issued_document_number_rejected(self):
        p = self.extracted()
        with sqlite3.connect(p["migrated-after.db"]) as db:
            db.execute("DELETE FROM erp_state WHERE stateKey='issued-ledger:0000001005'")
        with open_read_only(p["migrated-before.db"]) as old, open_read_only(p["migrated-after.db"]) as new:
            with self.assertRaisesRegex(AssertionError, "Unexpected new rows in erp_state"):
                purchase_delta(old,new,self.purchase)

    def test_unexpected_stock_quantity_rejected(self):
        p = self.extracted()
        with sqlite3.connect(p["migrated-after.db"]) as db:
            db.execute("UPDATE inventory_items SET quantity=10 WHERE id='item_2'")
        with open_read_only(p["migrated-before.db"]) as old, open_read_only(p["migrated-after.db"]) as new:
            with self.assertRaisesRegex(AssertionError, "Purchase changed inventory cost"):
                purchase_delta(old,new,self.purchase)

    def test_cost_rewrite_rejected(self):
        p = self.extracted()
        with sqlite3.connect(p["migrated-after.db"]) as db:
            db.execute("UPDATE inventory_items SET avgCost=1251 WHERE id='item_2'")
        with open_read_only(p["migrated-before.db"]) as old, open_read_only(p["migrated-after.db"]) as new:
            with self.assertRaisesRegex(AssertionError, "Purchase changed inventory cost"):
                purchase_delta(old,new,self.purchase)

    def test_unbalanced_new_journal_rejected(self):
        p = self.extracted()
        with sqlite3.connect(p["migrated-after.db"]) as db:
            db.execute("UPDATE journal_lines SET credit_minor=125001 WHERE journal_id=? AND credit_minor>0",
                       (self.purchase["documentId"],))
        with open_read_only(p["migrated-before.db"]) as old, open_read_only(p["migrated-after.db"]) as new:
            with self.assertRaisesRegex(AssertionError, "Unbalanced after journal"):
                purchase_delta(old,new,self.purchase)


if __name__ == "__main__":
    unittest.main()
