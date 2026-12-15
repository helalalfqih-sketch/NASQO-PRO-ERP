"""Real original host oracle + fake ADB. Not an installed or signed upgrade."""
import copy
import json
from pathlib import Path
import runpy
import shutil
import sqlite3
import tempfile
import unittest

import preservation as p
import prepare_existing_upgrade as prep


class PrepareExistingTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.db = self.root / "device-fixture.db"
        self.apk = self.root / "synthetic-apk-bytes"
        self.apk.write_bytes(b"host-only test artifact")
        self.manifest = self.root / "baseline-manifest.json"
        p_manifest = {"canonicalAppId": p.PACKAGE, "baselines": [{
            "versionCode": 1199, "canonicalTag": "android-preview-v1199",
            "releaseTagAliases": [], "canonicalApk": {
                "sha256": prep.file_sha(self.apk), "bytes": self.apk.stat().st_size}}]}
        prep.write_new(self.manifest, p_manifest)
        self.oracle = runpy.run_path(str(prep.VERIFIER))
        self.oracle["seed_db"](self.db, self.root / "fixture-oracle.json", allow_create=True)
        self.initial = self.root / "initial.json"
        self.receipt = self.root / "receipt.json"
        self.output = self.root / "output"
        self.calls = []
        self.identity = "2049:45:10216"
        self.code = 1199
        self.tag = "android-preview-v1199"
        self.serial = "emulator-5554"
        prep.record_initial(self.serial, self.tag, self.apk, self.initial,
                            approved=True, runner=self.run_adb, manifest_path=self.manifest)
        evidence = self.root / "operation.log"
        evidence.write_text("Synthetic host simulation, not an actual app operation\n")
        prep.write_new(self.receipt, {
            "synthetic": True, "database_replaced": False, "method": "supported-app-operations",
            "baseline_tag": self.tag, "initial_identity_sha256": prep.file_sha(self.initial),
            "operations": [{"table": "ledger_entries", "key_column": "id", "id": "inv_pur_1",
                            "evidence": evidence.name, "evidence_sha256": prep.file_sha(evidence)}]})
        self.calls.clear()

    def run_adb(self, args):
        self.calls.append(args)
        self.assertEqual(args[:3], ["adb", "-s", self.serial])
        tail = args[3:]
        if tail == ["get-serialno"]: return self.serial + "\n"
        if tail == ["shell", "getprop", "ro.kernel.qemu"]: return "1\n"
        if tail[:3] == ["shell", "dumpsys", "package"]:
            return f"Package [{p.PACKAGE}]\nuserId=10216\nversionCode={self.code} minSdk=24\n"
        if tail[:2] == ["shell", "stat"]: return self.identity + "\n"
        if tail[:3] == ["shell", "am", "force-stop"]: return ""
        if tail[:3] == ["shell", "test", "-f"]: raise p.OptionalFileMissing("no sidecar")
        if tail[:2] == ["shell", "sha256sum"]:
            return prep.file_sha(self.db) + "  " + tail[2] + "\n"
        if tail[0] == "pull":
            self.assertEqual(tail[1], p.DB_PATH)
            shutil.copyfile(self.db, tail[2])
            return ""
        raise AssertionError("Unexpected/mutating ADB operation: " + repr(args))

    def prepare(self, **changes):
        options = dict(approved=True, runner=self.run_adb, manifest_path=self.manifest)
        options.update(changes)
        return prep.prepare(self.serial, self.tag, self.apk, self.initial, self.receipt,
                            self.output, **options)

    def rewrite_receipt(self, **changes):
        receipt = prep.read_json(self.receipt)
        self.receipt.write_text(json.dumps(dict(receipt, **changes)))

    def test_original_26_table_fixture_accepted_without_replacing_device(self):
        raw = self.db.read_bytes()
        result = self.prepare()
        self.assertEqual(result["result"], "PASS")
        self.assertEqual(result["original_protected_tables"], 26)
        self.assertEqual(result["signed_upgrade_acceptance"], "NOT_ESTABLISHED")
        self.assertFalse(result["seeder_provenance_independently_verified"])
        self.assertFalse(result["signer_verified"])
        self.assertEqual(self.db.read_bytes(), raw)
        expected = prep.read_json(self.root / "fixture-oracle.json")
        actual = prep.read_json(self.output / "pre-upgrade-manifest.json")
        self.assertEqual(actual, expected)
        self.assertEqual(prep.read_json(self.output / "pre-upgrade-data-result.json")["result"], "PASS")
        self.assertEqual(p.compare(p.snapshot(self.db), p.snapshot(self.output / "pre-upgrade.db"))["result"], "PASS")
        self.assertFalse(any(args[3] in {"push", "root", "install", "uninstall"} for args in self.calls))

    def test_wrong_apk_bytes_rejected_before_device_commands(self):
        self.apk.write_bytes(b"wrong bytes")
        with self.assertRaisesRegex(ValueError, "APK bytes"):
            self.prepare()
        self.assertEqual(self.calls, [])

    def test_wrong_baseline_version_rejected(self):
        self.code = 1170
        with self.assertRaisesRegex(ValueError, "version changed"):
            self.prepare()
        self.assertFalse(self.output.exists())

    def test_replaced_database_inode_rejected(self):
        self.identity = "2049:46:10216"
        with self.assertRaisesRegex(ValueError, "identity continuity"):
            self.prepare()
        self.assertFalse(self.output.exists())

    def test_unbound_or_replacing_receipt_rejected_before_adb(self):
        self.rewrite_receipt(database_replaced=True)
        with self.assertRaisesRegex(ValueError, "fixture receipt"):
            self.prepare()
        self.assertEqual(self.calls, [])

    def test_changed_raw_receipt_evidence_rejected_before_adb(self):
        (self.root / "operation.log").write_text("different bytes")
        with self.assertRaisesRegex(ValueError, "SHA256 mismatch"):
            self.prepare()
        self.assertEqual(self.calls, [])

    def test_original_amount_mutation_rejected_despite_same_counts(self):
        with sqlite3.connect(self.db) as db:
            db.execute("UPDATE ledger_entries SET amount=5001 WHERE id='inv_pur_1'")
        with self.assertRaises((ValueError, AssertionError)):
            self.prepare()
        self.assertFalse((self.output / "preparation-result.json").exists())

    def test_no_overwriting_existing_output(self):
        self.output.mkdir()
        with self.assertRaisesRegex(ValueError, "overwrite"):
            self.prepare()
        self.assertEqual(self.calls, [])

    def test_unauthorized_emulator_rejected(self):
        with self.assertRaisesRegex(ValueError, "authorized"):
            self.prepare(approved=False)
        self.assertEqual(self.calls, [])


if __name__ == "__main__":
    unittest.main()
