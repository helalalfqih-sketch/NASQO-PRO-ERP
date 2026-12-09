import importlib.util
import json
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
SHA_A = "a" * 64
SHA_B = "b" * 64
SHA_C = "c" * 64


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

    def test_rec01_extract_package_uid_rejects_missing_and_ignores_gids(self):
        uid = release_gates.extract_package_uid("    userId=10255 gids=[3003, 1007]\n")
        self.assertEqual(uid, "10255")
        with self.assertRaisesRegex(AssertionError, "Missing package UID"):
            release_gates.extract_package_uid("    pkgFlags=[ HAS_CODE ]\n")
        with self.assertRaisesRegex(AssertionError, "Invalid package UID"):
            release_gates.extract_package_uid("    userId=0 gids=[]\n")

    def test_rec02_rejects_incompatible_api36_pending_purchase_inputs(self):
        self.assertEqual(release_gates.validate_workflow_inputs(True, True, True), 36)
        self.assertEqual(release_gates.validate_workflow_inputs(True, False, False), 35)
        with self.assertRaisesRegex(AssertionError, "Android API 36"):
            release_gates.validate_workflow_inputs(True, False, True)
        with self.assertRaisesRegex(AssertionError, "signed_candidate=true"):
            release_gates.validate_workflow_inputs(False, True, False)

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

    def test_rec05_matrix_deduplicates_and_rejects_malformed_sha256(self):
        matrix = matrix_mod.build_matrix([
            {"baseline_tag": "android-v1141", "apk_name": "NASQO-PRO-ERP.apk", "sha256": SHA_A, "run_full_acceptance": True},
            {"baseline_tag": "android-preview-v1199", "apk_name": "NASQO-PRO-ERP.apk", "sha256": SHA_B, "run_full_acceptance": True},
            {"baseline_tag": "android-v1141", "apk_name": "NASQO-PRO-ERP.apk", "sha256": SHA_A, "run_full_acceptance": False},
            {"baseline_tag": "android-v1141-alias", "apk_name": "NASQO-PRO-ERP.apk", "sha256": SHA_A, "run_full_acceptance": False},
        ])
        self.assertEqual(len(matrix), 2)
        self.assertEqual(matrix[0]["baseline_tag"], "android-v1141")
        self.assertEqual(matrix[0]["aliases"], ["android-v1141-alias"])
        self.assertTrue(matrix[0]["run_full_acceptance"])
        self.assertTrue(matrix[1]["run_full_acceptance"])

        with self.assertRaisesRegex(AssertionError, "Missing or malformed SHA-256"):
            matrix_mod.build_matrix([{"baseline_tag": "android-v1138", "sha256": "size:1234:android-v1138"}])
        with self.assertRaisesRegex(AssertionError, "Baseline APK SHA-256 mismatch"):
            release_gates.validate_baseline_apk_sha256(SHA_A, SHA_B)

    def test_rec06_seed_db_rejects_missing_baseline_without_allow_create(self):
        with tempfile.TemporaryDirectory() as tmp:
            missing_db = Path(tmp) / "missing.db"
            manifest = Path(tmp) / "manifest.json"
            with self.assertRaisesRegex(AssertionError, "Missing baseline SQLite database"):
                upgrade_data.seed_db(missing_db, manifest, allow_create=False)
            self.assertFalse(missing_db.exists())

    def test_sqlite_upgrade_rejects_missing_records(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "nasqo.db"
            manifest = Path(tmp) / "manifest.json"
            upgrade_data.seed_db(db, manifest, allow_create=True)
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
            upgrade_data.seed_db(db, manifest, allow_create=True)
            conn = sqlite3.connect(db)
            conn.execute("INSERT INTO journal_entries VALUES ('je_dup', 'YER', '2026-11-22T12:00:00Z')")
            conn.execute("INSERT INTO journal_lines VALUES ('jl_dup1', 'je_dup', 'acc_cash_1', 1000, 0)")
            conn.execute("INSERT INTO journal_lines VALUES ('jl_dup2', 'je_dup', 'acc_cust_1', 0, 1000)")
            conn.commit()
            conn.close()
            with self.assertRaisesRegex(AssertionError, "Unexpected journal count"):
                upgrade_data.verify_db(db, manifest)

    def test_rec04_rejects_compensating_edits_preserving_totals(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "nasqo.db"
            manifest = Path(tmp) / "manifest.json"
            upgrade_data.seed_db(db, manifest, allow_create=True)
            conn = sqlite3.connect(db)
            # Compensating journal edit: +1000 on two lines and -1000 on another, total unchanged?
            # Even simpler: swap details on ledger_entries and adjust avgCost without changing totals.
            conn.execute("UPDATE ledger_entries SET details='Tampered historical note' WHERE id='inv_sale_1'")
            conn.commit()
            conn.close()
            with self.assertRaisesRegex(AssertionError, "Canonical historical records altered"):
                upgrade_data.verify_db(db, manifest)

            db.unlink()
            upgrade_data.seed_db(db, manifest, allow_create=True)
            conn = sqlite3.connect(db)
            conn.execute("UPDATE journal_lines SET debit_minor=250000 WHERE id='jl_1'")
            conn.execute("UPDATE journal_lines SET credit_minor=250000 WHERE id='jl_2'")
            conn.execute("UPDATE journal_lines SET debit_minor=450000 WHERE id='jl_3'")
            conn.execute("UPDATE journal_lines SET credit_minor=450000 WHERE id='jl_4'")
            conn.commit()
            conn.close()
            with self.assertRaisesRegex(AssertionError, "Canonical historical records altered"):
                upgrade_data.verify_db(db, manifest)

    def test_sqlite_upgrade_rejects_failed_migration(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "nasqo.db"
            manifest = Path(tmp) / "manifest.json"
            upgrade_data.seed_db(db, manifest, allow_create=True)
            conn = sqlite3.connect(db)
            conn.execute("PRAGMA user_version = 9")
            conn.commit()
            conn.close()
            with self.assertRaisesRegex(AssertionError, "Failed migration user_version"):
                upgrade_data.verify_db(db, manifest)

            db.unlink()
            upgrade_data.seed_db(db, manifest, allow_create=True)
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
            upgrade_data.seed_db(db, manifest, allow_create=True)
            report = upgrade_data.verify_db(db, manifest)
            self.assertEqual(report["upgradeMode"], "same-schema-preservation")
            roundtrip = upgrade_data.backup_and_restore_roundtrip(db, manifest)
            self.assertTrue(roundtrip["restoredVerified"])
            self.assertGreater(roundtrip["backupBytes"], 0)
            self.assertEqual(roundtrip["restoredJournalMinor"], 750000)

    def test_rec03_matrix_gate_enforces_baselines_hashes_backup_and_purchase(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            tags = [
                ("android-v1141", True),
                ("android-preview-v1199", True),
                ("android-v1138", False),
                ("android-preview-v1170", False),
                ("android-preview-v1187", False),
            ]
            matrix = []
            evidence_dirs = {}
            for tag, full_acc in tags:
                matrix.append({"baseline_tag": tag, "run_full_acceptance": full_acc, "aliases": []})
                ev = root / f"ev-{tag}"
                ev.mkdir()
                (ev / "result.json").write_text(
                    json.dumps({"result": "PASS", "uidRetained": True, "candidateSha256": SHA_C}),
                    encoding="utf-8",
                )
                (ev / "pre-upgrade-data-result.json").write_text('{"result": "PASS"}', encoding="utf-8")
                (ev / "upgrade-data-result.json").write_text(
                    json.dumps({"result": "PASS", "backupSourcePreserved": True, "backupRoundtrip": {"restoredVerified": True}}),
                    encoding="utf-8",
                )
                if full_acc:
                    (ev / "purchase-result.json").write_text(
                        json.dumps({"result": "PASS", "journalBalanced": True}),
                        encoding="utf-8",
                    )
                evidence_dirs[tag] = str(ev)

            ok_jobs = {
                "flutter-hybrid": "success",
                "prepare-upgrade-matrix": "success",
                "signed-upgrade": "success",
            }
            summary = release_gates.validate_matrix_gate_summary(
                matrix, ok_jobs, evidence_dirs, candidate_sha256=SHA_C, require_purchase_acceptance=True
            )
            self.assertEqual(summary["result"], "PASS")

            # Missing mandatory baseline
            with self.assertRaisesRegex(AssertionError, "Missing mandatory baseline versions"):
                release_gates.validate_matrix_gate_summary(matrix[:-1], ok_jobs, evidence_dirs)

            # Cancelled job
            with self.assertRaisesRegex(AssertionError, "did not succeed: cancelled"):
                release_gates.validate_matrix_gate_summary(
                    matrix, {**ok_jobs, "signed-upgrade": "cancelled"}, evidence_dirs
                )

            # Mismatched candidate hash
            with self.assertRaisesRegex(AssertionError, "Candidate artifact hash mismatch"):
                release_gates.validate_matrix_gate_summary(
                    matrix, ok_jobs, evidence_dirs, candidate_sha256=SHA_B
                )

            # Missing purchase result
            (Path(evidence_dirs["android-preview-v1199"]) / "purchase-result.json").unlink()
            with self.assertRaisesRegex(AssertionError, "Absent purchase acceptance result"):
                release_gates.validate_matrix_gate_summary(
                    matrix, ok_jobs, evidence_dirs, candidate_sha256=SHA_C, require_purchase_acceptance=True
                )


if __name__ == "__main__":
    unittest.main()
