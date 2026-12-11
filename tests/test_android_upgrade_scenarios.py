import importlib.util
import json
from pathlib import Path
from scripts import android_upgrade_scenarios as scenarios
import sqlite3
from unittest.mock import patch
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("preservation", ROOT / "scripts/verify-android-upgrade-data.py")
P = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(P)


class AndroidUpgradeScenarioTests(unittest.TestCase):
    def test_local_crud_fixture_never_changes_upgrade_fixture(self):
        with tempfile.TemporaryDirectory() as root:
            d = Path(root)
            preserved, local = d / "preserved.db", d / "crud.db"
            before_manifest, local_manifest = d / "preserved.json", d / "crud.json"
            P.seed_db(preserved, before_manifest, allow_create=True)
            baseline = P.verify_db(preserved, before_manifest)
            with sqlite3.connect(preserved) as source, sqlite3.connect(local) as target:
                source.backup(target)
            P.seed_db(local, local_manifest, scenario="local-crud")
            self.assertEqual(P.verify_db(preserved, before_manifest), baseline)
            report = P.verify_db(local, local_manifest)
            self.assertEqual(report["journalBalancedMinor"], 962500)
            self.assertEqual(report["fixtureScenario"], "local-crud")
            a, b = [json.loads(p.read_text())["canonicalRecords"] for p in (before_manifest, local_manifest)]
            self.assertEqual(len(a), 26)
            self.assertEqual(set(a), set(b))
            absent = {"sync_state", "sync_inbox", "sync_conflicts"}
            self.assertEqual({k for k in a if a[k] != b[k]}, absent)
            for key in absent:
                self.assertTrue(a[key], key)
                self.assertFalse(b[key], key)
            # The remaining pending, unacknowledged outbox record is allowed.
            self.assertTrue(b["sync_outbox"])
            self.assertTrue(all(r["acknowledged_at"] is None and r["server_revision"] is None for r in b["sync_outbox"]))


    def test_empty_catalog_copies_schema_not_rows(self):
        with tempfile.TemporaryDirectory() as root:
            d = Path(root)
            preserved, empty = d / "preserved.db", d / "empty.db"
            manifest = d / "preserved.json"
            P.seed_db(preserved, manifest, allow_create=True)
            before = scenarios.exact_snapshot(preserved)
            scenarios.empty_fixture(preserved, empty)
            snapshot = scenarios.exact_snapshot(empty)
            self.assertEqual(set(snapshot), P.REQUIRED_V10_TABLES)
            self.assertTrue(all(not rows for rows in snapshot.values()))
            self.assertEqual(scenarios.exact_snapshot(preserved), before)
            with self.assertRaises(AssertionError):
                scenarios.empty_fixture(preserved, empty)

    def test_catalog_delta_rejects_legacy_loss_or_financial_changes(self):
        with tempfile.TemporaryDirectory() as root:
            d = Path(root)
            src = d / "db"
            P.seed_db(src, d / "manifest", allow_create=True)
            before = scenarios.exact_snapshot(src)
            with sqlite3.connect(src) as conn:
                conn.execute("INSERT INTO inventory_items VALUES ('qa-card', 'NASQO-Synthetic-Card', 'حبة', 0, 0, '', 0, '')")
            scenarios.validate_catalog_delta(before, scenarios.exact_snapshot(src))
            with sqlite3.connect(src) as conn:
                conn.execute("UPDATE inventory_items SET quantity=9 WHERE id='item_legacy'")
            with self.assertRaisesRegex(AssertionError, "Existing card changed"):
                scenarios.validate_catalog_delta(before, scenarios.exact_snapshot(src))
            with sqlite3.connect(src) as conn:
                conn.execute("UPDATE inventory_items SET quantity=2.5 WHERE id='item_legacy'")
                conn.execute("UPDATE ledger_entries SET amount=amount+1")
            with self.assertRaisesRegex(AssertionError, "historical accounting"):
                scenarios.validate_catalog_delta(before, scenarios.exact_snapshot(src))

    def test_original_db_and_wal_restored_after_writable_failure(self):
        db = scenarios.DB
        saved = db.rsplit("/", 1)[0] + "/nasqo-qa-Abc123"
        device = {db: b"preserved", db + "-wal": b"preserved WAL"}

        def adb(*args):
            if args[0] == "push":
                device[args[2]] = b"fixture"
            elif args[1] == "stat":
                return b"10123:10123"
            elif args[1] == "mktemp":
                return saved.encode()
            elif args[1] == "mv":
                device[args[3]] = device.pop(args[2])
            elif args[1] == "rm":
                device.pop(args[3], None)
            return b""

        def rejected():
            self.assertEqual(device[db], b"fixture")
            self.assertNotIn(db + "-wal", device)
            device[db + "-wal"] = b"throwaway WAL"
            raise ValueError("simulated UI failure")

        with patch.object(scenarios, "adb", adb), patch.object(scenarios, "exists", device.__contains__):
            with self.assertRaisesRegex(ValueError, "simulated UI failure"):
                scenarios.with_isolated_fixture(Path("fixture.db"), rejected)
        self.assertEqual(device, {db: b"preserved", db + "-wal": b"preserved WAL"})

    def test_first_run_dialog_recognition_and_unobscured_home_guard(self):
        import xml.etree.ElementTree as ET
        cat_spec = importlib.util.spec_from_file_location("catalog_verifier", ROOT / "scripts/verify-android-catalog.py")
        cat = importlib.util.module_from_spec(cat_spec)
        cat_spec.loader.exec_module(cat)

        dialog_xml = ET.fromstring(
            '<hierarchy>'
            '<node package="com.indexesstore.nasqo_pro_erp" class="android.view.View" content-desc="الشريط السفلي للشاشة الرئيسية" bounds="[0,2000][1080,2200]" />'
            '<node package="com.indexesstore.nasqo_pro_erp" class="android.view.View" text="الإدارة" bounds="[100,1900][300,1980]" />'
            '<node package="com.indexesstore.nasqo_pro_erp" class="android.app.Dialog" text="مرحبًا بك في نسقو برو" bounds="[60,200][1020,1800]">'
            '  <node package="com.indexesstore.nasqo_pro_erp" class="android.widget.Button" text="إغلاق التهيئة" clickable="true" enabled="true" bounds="[120,1500][420,1620]" />'
            '</node>'
            '</hierarchy>'
        )
        self.assertEqual(cat.first_run_close_target(dialog_xml), (270, 1560))
        self.assertFalse(cat.is_unobscured_home(dialog_xml))

        disabled_xml = ET.fromstring(
            '<hierarchy>'
            '<node package="com.indexesstore.nasqo_pro_erp" class="android.app.Dialog" text="مرحبًا بك في نسقو برو" bounds="[60,200][1020,1800]">'
            '  <node package="com.indexesstore.nasqo_pro_erp" class="android.widget.Button" text="إغلاق التهيئة" clickable="true" enabled="false" bounds="[120,1500][420,1620]" />'
            '</node>'
            '</hierarchy>'
        )
        with self.assertRaisesRegex(AssertionError, "enabled first-run close button"):
            cat.first_run_close_target(disabled_xml)

        outside_xml = ET.fromstring(
            '<hierarchy>'
            '<node package="com.indexesstore.nasqo_pro_erp" class="android.app.Dialog" text="مرحبًا بك في نسقو برو" bounds="[60,200][1020,1400]">'
            '  <node package="com.indexesstore.nasqo_pro_erp" class="android.widget.Button" text="إغلاق التهيئة" clickable="true" enabled="true" bounds="[120,1500][420,1620]" />'
            '</node>'
            '</hierarchy>'
        )
        with self.assertRaisesRegex(AssertionError, "outside its dialog"):
            cat.first_run_close_target(outside_xml)

        clean_home = ET.fromstring(
            '<hierarchy>'
            '<node package="com.indexesstore.nasqo_pro_erp" class="android.view.View" content-desc="الشريط السفلي للشاشة الرئيسية" bounds="[0,2000][1080,2200]" />'
            '<node package="com.indexesstore.nasqo_pro_erp" class="android.view.View" text="الإدارة" bounds="[100,1900][300,1980]" />'
            '</hierarchy>'
        )
        self.assertIsNone(cat.first_run_close_target(clean_home))
        self.assertTrue(cat.is_unobscured_home(clean_home))

    def test_catalog_failure_captures_xml_and_png_with_fallback(self):
        import xml.etree.ElementTree as ET
        cat_spec = importlib.util.spec_from_file_location("catalog_verifier", ROOT / "scripts/verify-android-catalog.py")
        cat = importlib.util.module_from_spec(cat_spec)
        cat_spec.loader.exec_module(cat)

        fallback_root = ET.fromstring('<hierarchy><node text="last-seen" /></hierarchy>')
        with tempfile.TemporaryDirectory() as root:
            out = Path(root)
            cat.save_failure_evidence(
                out,
                read_fn=lambda: (_ for _ in ()).throw(RuntimeError("dump timeout")),
                screencap_fn=lambda: b"\x89PNGfake",
                last_root=fallback_root,
            )
            self.assertIn(b"last-seen", (out / "catalog-failure.xml").read_bytes())
            self.assertEqual((out / "catalog-failure.png").read_bytes(), b"\x89PNGfake")

