import importlib.util
import sqlite3
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _load(name: str, rel_path: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / rel_path)
    mod = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(mod)
    return mod


release_gates = _load("release_gates", "scripts/release_gates.py")
upgrade_data = _load("verify_android_upgrade_data", "scripts/verify-android-upgrade-data.py")
matrix_mod = _load("resolve_upgrade_matrix", "scripts/resolve-upgrade-matrix.py")


VALID_CERT = (
    "Signer #1 certificate DN: CN=NASQO PRO ERP Android Release\n"
    "Signer #1 certificate SHA-256 digest: 649b56061f950867ad562402367787e18a76fa5a5961ad45285f384ebcc79197\n"
)
MISMATCH_CERT = (
    "Signer #1 certificate DN: CN=Android Debug\n"
    "Signer #1 certificate SHA-256 digest: 0000000000000000000000000000000000000000000000000000000000000000\n"
)


class ReleaseGatesNegativeAndPositiveTests(unittest.TestCase):
    def test_valid_apk_gate_passes(self):
        res = release_gates.validate_apk_candidate_gate(
            VALID_CERT,
            VALID_CERT,
            "package: name='com.indexesstore.nasqo_pro_erp' versionCode='1199' versionName='1.0.199'",
            "package: name='com.indexesstore.nasqo_pro_erp' versionCode='1205' versionName='1.0.205'",
            apk_sha256_verified=True,
        )
        self.assertEqual(res["candCode"], 1205)

    def test_rejects_mismatched_certificate(self):
        with self.assertRaisesRegex(AssertionError, "certificate mismatch"):
            release_gates.validate_apk_candidate_gate(
                VALID_CERT,
                MISMATCH_CERT,
                "package: name='com.indexesstore.nasqo_pro_erp' versionCode='1141'",
                "package: name='com.indexesstore.nasqo_pro_erp' versionCode='1205'",
                apk_sha256_verified=True,
            )

    def test_rejects_incorrect_package_identifier(self):
        with self.assertRaisesRegex(AssertionError, "package mismatch"):
            release_gates.validate_apk_candidate_gate(
                VALID_CERT,
                VALID_CERT,
                "package: name='com.indexesstore.nasqo_pro_erp' versionCode='1141'",
                "package: name='com.other.evil_app' versionCode='1205'",
                apk_sha256_verified=True,
            )

    def test_rejects_non_increasing_version_code(self):
        with self.assertRaisesRegex(AssertionError, "Non-monotonic versionCode"):
            release_gates.validate_apk_candidate_gate(
                VALID_CERT,
                VALID_CERT,
                "package: name='com.indexesstore.nasqo_pro_erp' versionCode='1199'",
                "package: name='com.indexesstore.nasqo_pro_erp' versionCode='1199'",
                apk_sha256_verified=True,
            )

    def test_rejects_corrupted_apk(self):
        with self.assertRaisesRegex(AssertionError, "Corrupted or unverified candidate APK"):
            release_gates.validate_apk_candidate_gate(
                VALID_CERT,
                VALID_CERT,
                "package: name='com.indexesstore.nasqo_pro_erp' versionCode='1141'",
                "package: name='com.indexesstore.nasqo_pro_erp' versionCode='1205'",
                apk_sha256_verified=False,
            )

    def test_rejects_uid_change_or_install_failure(self):
        with self.assertRaisesRegex(AssertionError, "UID changed"):
            release_gates.validate_installed_upgrade_state(
                "Package [com.indexesstore.nasqo_pro_erp]\nuserId=10255\nversionCode=1141\n",
                "Package [com.indexesstore.nasqo_pro_erp]\nuserId=10256\nversionCode=1205\n",
                "Success\n",
            )
        with self.assertRaisesRegex(AssertionError, "did not succeed"):
            release_gates.validate_installed_upgrade_state(
                "Package [com.indexesstore.nasqo_pro_erp]\nuserId=10255\nversionCode=1141\n",
                "Package [com.indexesstore.nasqo_pro_erp]\nuserId=10255\nversionCode=1141\n",
                "Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE]",
            )

    def test_matrix_deduplicates_identical_artifacts(self):
        matrix = matrix_mod.build_matrix([
            {"baseline_tag": "android-v1141", "apk_name": "NASQO-PRO-ERP.apk", "sha256": "aaa", "run_full_acceptance": True},
            {"baseline_tag": "android-preview-v1199", "apk_name": "NASQO-PRO-ERP.apk", "sha256": "bbb", "run_full_acceptance": False},
            {"baseline_tag": "android-v1141", "apk_name": "NASQO-PRO-ERP.apk", "sha256": "aaa", "run_full_acceptance": False},
            {"baseline_tag": "android-v1141-alias", "apk_name": "NASQO-PRO-ERP.apk", "sha256": "aaa", "run_full_acceptance": False},
        ])
        self.assertEqual(len(matrix), 2)
        self.assertEqual(matrix[0]["baseline_tag"], "android-v1141")
        self.assertEqual(matrix[0]["aliases"], ["android-v1141-alias"])
        self.assertTrue(matrix[0]["run_full_acceptance"])

    def test_sqlite_upgrade_rejects_missing_records(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "nasqo.db"
            manifest = Path(tmp) / "manifest.json"
            upgrade_data.seed_db(db, manifest)
            conn = sqlite3.connect(db)
            conn.execute("DELETE FROM ledger_entries WHERE id='rcpt_cash_1'")
            conn.commit()
            conn.close()
            with self.assertRaisesRegex(AssertionError, "Balance mismatch|Unexpected ledger count"):
                upgrade_data.verify_db(db, manifest)

    def test_sqlite_upgrade_rejects_duplicate_postings(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "nasqo.db"
            manifest = Path(tmp) / "manifest.json"
            upgrade_data.seed_db(db, manifest)
            conn = sqlite3.connect(db)
            conn.execute("INSERT INTO journal_entries VALUES ('je_dup', 'YER', '2026-11-22T12:00:00Z')")
            conn.execute("INSERT INTO journal_lines VALUES ('jl_dup1', 'je_dup', 'acc_cash_1', 1000, 0)")
            conn.execute("INSERT INTO journal_lines VALUES ('jl_dup2', 'je_dup', 'acc_cust_1', 0, 1000)")
            conn.commit()
            conn.close()
            with self.assertRaisesRegex(AssertionError, "Unexpected journal count"):
                upgrade_data.verify_db(db, manifest)

    def test_sqlite_upgrade_rejects_failed_migration(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "nasqo.db"
            manifest = Path(tmp) / "manifest.json"
            upgrade_data.seed_db(db, manifest)
            conn = sqlite3.connect(db)
            conn.execute("PRAGMA user_version = 9")
            conn.commit()
            conn.close()
            with self.assertRaisesRegex(AssertionError, "Failed migration user_version"):
                upgrade_data.verify_db(db, manifest)

            db.unlink()
            upgrade_data.seed_db(db, manifest)
            conn = sqlite3.connect(db)
            conn.execute("DROP TABLE stock_posting_lines")
            conn.commit()
            conn.close()
            with self.assertRaisesRegex(AssertionError, "missing tables"):
                upgrade_data.verify_db(db, manifest)

    def test_backup_roundtrip_and_same_schema_mode(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "nasqo.db"
            manifest = Path(tmp) / "manifest.json"
            upgrade_data.seed_db(db, manifest)
            report = upgrade_data.verify_db(db, manifest)
            self.assertEqual(report["upgradeMode"], "same-schema-preservation")
            roundtrip = upgrade_data.backup_and_restore_roundtrip(db, manifest)
            self.assertTrue(roundtrip["restoredVerified"])
            self.assertGreater(roundtrip["backupBytes"], 0)
            self.assertEqual(roundtrip["restoredJournalMinor"], 750000)

    def test_matrix_gate_blocks_cancelled_missing_or_incomplete_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ev_1141 = root / "ev-1141"
            ev_1141.mkdir()
            for fname in ("result.json", "pre-upgrade-data-result.json", "upgrade-data-result.json"):
                (ev_1141 / fname).write_text('{"result": "PASS"}', encoding="utf-8")

            matrix = [{"baseline_tag": "android-v1141"}]
            ok_jobs = {
                "flutter-hybrid": "success",
                "prepare-upgrade-matrix": "success",
                "signed-upgrade": "success",
            }
            summary = release_gates.validate_matrix_gate_summary(
                matrix, ok_jobs, {"android-v1141": str(ev_1141)}
            )
            self.assertEqual(summary["result"], "PASS")

            with self.assertRaisesRegex(AssertionError, "did not succeed: cancelled"):
                release_gates.validate_matrix_gate_summary(
                    matrix,
                    {**ok_jobs, "signed-upgrade": "cancelled"},
                    {"android-v1141": str(ev_1141)},
                )

            with self.assertRaisesRegex(AssertionError, "Missing upgrade evidence artifact"):
                release_gates.validate_matrix_gate_summary(matrix, ok_jobs, {})

            (ev_1141 / "upgrade-data-result.json").unlink()
            with self.assertRaisesRegex(AssertionError, "Incomplete evidence"):
                release_gates.validate_matrix_gate_summary(
                    matrix, ok_jobs, {"android-v1141": str(ev_1141)}
                )


if __name__ == "__main__":
    unittest.main()
