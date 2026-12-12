import importlib.util
import json
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from scripts.android_runtime_acceptance import PACKAGE, validate_operational_home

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


def _write_migrated_purchase(ev, result, xml):
    """Generate inert local artifacts. No adb, signing, or app database access."""
    manifest = ev / "pre-upgrade-manifest.json"
    pre = ev / "pre-upgrade.db"
    post = ev / "post-upgrade.db"
    before, after = ev / "migrated-before.db", ev / "migrated-after.db"
    upgrade_data.seed_db(pre, manifest, allow_create=True)
    baseline = upgrade_data.verify_db(pre, manifest)
    (ev / "pre-upgrade-data-result.json").write_text(json.dumps(baseline))

    schema = upgrade_data.FULL_V10_SCHEMA.replace(
        "accountId TEXT NOT NULL,", "accountId TEXT NOT NULL REFERENCES accounts(id),"
    ).replace("item_id TEXT,", "item_id TEXT REFERENCES inventory_items(id),")
    with closing(sqlite3.connect(post)) as db:
        db.executescript(schema)
        db.execute("PRAGMA user_version = 11")
        db.execute("CREATE INDEX idx_local_ledger_number ON ledger_entries(entryNumber)")
        for action in ("INSERT", "UPDATE"):
            event = "UPDATE OF entryNumber" if action == "UPDATE" else "INSERT"
            db.execute(f"""CREATE TRIGGER guard_local_number_{action} BEFORE {event} ON ledger_entries
                      WHEN EXISTS (SELECT 1 FROM erp_state WHERE stateKey GLOB 'issued-ledger:*')
                      AND EXISTS (SELECT 1 FROM ledger_entries WHERE entryNumber = NEW.entryNumber)
                      BEGIN SELECT RAISE(ABORT, 'Duplicate document number'); END""")
    upgrade_data.seed_db(post, ev / "v11-manifest.json")
    upgraded = upgrade_data.verify_migration(post, manifest)
    upgraded["backupRoundtrip"] = upgrade_data.backup_and_restore_roundtrip(post, manifest, migrated=True)
    (ev / "upgrade-data-result.json").write_text(json.dumps(upgraded))
    before.write_bytes(post.read_bytes())
    after.write_bytes(post.read_bytes())
    with closing(sqlite3.connect(after)) as db:
        db.executescript("""
            PRAGMA foreign_keys=ON;
            INSERT INTO ledger_entries SELECT 'doc',accountId,accountName,kind,typeLabel,payment,direction,
                1250,currency,1,details,documentNumber,warehouseId,warehouseName,expenseCategory,1005,0,
                '2026-12-01',counterpartAccountId,counterpartAccountName,'items','posted'
                FROM ledger_entries WHERE id='inv_pur_1';
            UPDATE inventory_items SET quantity=9 WHERE id='item_2';
            INSERT INTO erp_state VALUES ('issued-ledger:0000001005','1005','2026-12-01');
            INSERT INTO invoice_lines VALUES ('doc:0','doc','item_2',1,125000);
            INSERT INTO stock_movements VALUES ('doc:0','item_2',1,'op');
            INSERT INTO stock_posting_documents VALUES ('doc',NULL,'{"id":"doc","totalMinor":125000,"entryNumber":1005}',NULL);
            INSERT INTO stock_posting_lines VALUES ('doc:0','doc','item_2',1,8,9,1000000,1125000,'{"cost_minor":125000}');
            INSERT INTO journal_entries VALUES ('doc','sar','2026-12-01');
            INSERT INTO journal_lines VALUES ('dr','doc','acc_inv_1',125000,0),('cr','doc','acc_supp_1',0,125000);
            INSERT INTO sync_outbox SELECT 'op','qa','stock.invoice.post',document_json,'2026-12-01',NULL,NULL
                FROM stock_posting_documents WHERE id='doc';
            INSERT INTO bridge_idempotency_keys SELECT 'qa','op','stock.invoice.post',document_json,
                '{"id":"doc","entryNumber":1005}' FROM stock_posting_documents WHERE id='doc';
        """)
    identity = "123:5678:10001"
    (ev / "upgrade-database-identity.txt").write_text(identity)
    (ev / "previous-package.txt").write_text("userId=10001")
    (ev / "update-package.txt").write_text("appId=10001")
    for stage in ("home", "reopened", "saved"):
        (ev / f"migrated-purchase-{stage}.xml").write_bytes(xml)
    attrs = f'package="{PACKAGE}" enabled="true" bounds="[60,200][690,300]"'
    snippets = {
        "supplier": f'<node {attrs} clickable="true" hint="المورد / الحساب" text="QA Supplier 1 مشتريات · #201"/>',
        "selected-B": (f'<node {attrs} class="android.widget.EditText" hint="بحث عن صنف أو باركود" text=""/>'
                       f'<node {attrs} class="android.widget.EditText" hint="اسم الصنف للسطر 1" text="QA Upgrade Item B"/>'),
        "priced": (f'<node {attrs} class="android.widget.EditText" hint="سعر السطر 1" text="1250"/>'
                   f'<node {attrs} text="1,250 ريال"/>'),
    }
    for stage, snippet in snippets.items():
        (ev / f"migrated-purchase-{stage}.xml").write_text(
            f'<hierarchy><node {attrs} class="android.app.Dialog" text="فاتورة شراء جديدة">{snippet}'
            f'<node {attrs} clickable="true" text="عمل فاتورة"/></node></hierarchy>')
    receipt = upgrade_data.verify_migrated_purchase(before, after, manifest)
    receipt.update(sdk=36, baselineTag=result["baselineTag"], headSha=result["headSha"],
                   databaseBefore=identity, databaseAfter=identity)
    (ev / "migrated-purchase-result.json").write_text(json.dumps(receipt))


def _write_runtime_evidence(ev):
    company = "شركة اختبار الترقية الاصطناعي"
    result_path = ev / "result.json"
    result = json.loads(result_path.read_text(encoding="utf-8"))
    invoices = ("فاتورة جديدة",) if result["baselineTag"] == "android-v1138" else ("فاتورة بيع", "فاتورة شراء")
    xml = ("<hierarchy>" + "".join(
        f'<node package="{PACKAGE}" enabled="true" clickable="true" bounds="[1,1][10,10]" text="{label}" />'
        for label in ("الشريط السفلي للشاشة الرئيسية", "الإدارة", *invoices, company)
    ) + "</hierarchy>").encode()
    (ev / "update-ui.xml").write_bytes(xml)
    (ev / "runtime-ui-result.json").write_text(json.dumps(validate_operational_home(xml, company)), encoding="utf-8")
    _write_migrated_purchase(ev, result, xml)
    result["operationalUiReady"] = True
    result_path.write_text(json.dumps(result), encoding="utf-8")


VALID_CERT = (
    "Signer #1 certificate DN: CN=NASQO PRO ERP Android Release\n"
    "Signer #1 certificate SHA-256 digest: 649b56061f950867ad562402367787e18a76fa5a5961ad45285f384ebcc79197\n"
)
VALID_CERT_V2 = (
    "WARNING: java.lang.System::loadLibrary has been called by org.conscrypt.NativeLibraryUtil "
    "in an unnamed module (file:/usr/local/lib/android/sdk/build-tools/37.0.0/lib/apksigner.jar)\n"
    "WARNING: META-INF/androidx.activity_activity.version not protected by signature. "
    "Unauthorized modifications to this JAR entry will not be detected. Delete or move the entry outside of META-INF/.\n"
    "V2 Signer: certificate DN: CN=NASQO PRO ERP Android Release\n"
    "V2 Signer: certificate SHA-256 digest: 649b56061f950867ad562402367787e18a76fa5a5961ad45285f384ebcc79197\n"
    "V2 Signer: certificate SHA-1 digest: e540ac9973907227cad0bda5e790db304a370b9f\n"
    "V2 Signer: certificate MD5 digest: 85d99d9f5d8c48ebd287b43394997008\n"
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
        self.assertEqual(release_gates.validate_workflow_inputs(False, False, False), 35)
        with self.assertRaisesRegex(AssertionError, "Android API 36"):
            release_gates.validate_workflow_inputs(True, False, True)
        with self.assertRaisesRegex(AssertionError, "test_pending_purchase=true"):
            release_gates.validate_workflow_inputs(True, True, False)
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

    def test_signed_upgrade_rejects_same_schema_and_stamp_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            db, manifest = Path(tmp) / "fixture.db", Path(tmp) / "manifest.json"
            upgrade_data.seed_db(db, manifest, allow_create=True)
            self.assertEqual(upgrade_data.verify_db(db, manifest)["userVersion"], 10)
            with self.assertRaisesRegex(AssertionError, "actual v10 to v11"):
                upgrade_data.verify_migration(db, manifest)
            with closing(sqlite3.connect(db)) as conn:
                conn.execute("PRAGMA user_version=11")
            with self.assertRaisesRegex(AssertionError, "Missing v11 foreign keys"):
                upgrade_data.verify_migration(db, manifest)
            with self.assertRaisesRegex(AssertionError, "Missing v11 foreign keys"):
                upgrade_data.backup_and_restore_roundtrip(db, manifest, migrated=True)

    def test_migrated_purchase_rejects_compensating_edits_unrelated_postings_and_duplicate_rows(self):
        with tempfile.TemporaryDirectory() as tmp:
            ev = Path(tmp)
            _write_migrated_purchase(ev, {"headSha": "a" * 40, "baselineTag": "android-v1138"}, b"<test/>")
            before, after = ev / "migrated-before.db", ev / "migrated-after.db"
            manifest = ev / "pre-upgrade-manifest.json"
            receipt = upgrade_data.verify_migrated_purchase(before, after, manifest)
            self.assertEqual(receipt["journalBalancedMinor"], 1087500)
            self.assertNotEqual(receipt["canonicalSha256"], receipt["postCanonicalSha256"])
            original = after.read_bytes()
            for sql in (
                "DELETE FROM legacy_operational_chunks",
                "UPDATE ledger_entries SET details='rewritten' WHERE id='inv_pur_1'",
                "UPDATE inventory_items SET quantity=8 WHERE id='item_2'",
                "UPDATE stock_posting_lines SET after_value=1125001 WHERE id='doc:0'",
                "UPDATE journal_lines SET account_id='acc_cash_1' WHERE id='dr'",
                "UPDATE journal_lines SET debit_minor=124999 WHERE id='dr'",
                "INSERT INTO stock_movements VALUES('extra','item_2',1,'op')",
                "UPDATE sync_outbox SET operation_id='unrelated' WHERE operation_id='op'",
                "DELETE FROM bridge_idempotency_keys WHERE operation_id='op'",
                "DELETE FROM erp_state WHERE stateKey LIKE 'issued-ledger:%'",
                "DROP TRIGGER guard_local_number_INSERT",
            ):
                with self.subTest(sql=sql):
                    after.write_bytes(original)
                    with closing(sqlite3.connect(after)) as conn:
                        conn.execute(sql)
                        conn.commit()
                    with self.assertRaises(AssertionError):
                        upgrade_data.verify_migrated_purchase(before, after, manifest)
            with self.assertRaises(AssertionError):
                upgrade_data.verify_migrated_purchase(before, before, manifest)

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
            self.assertEqual(roundtrip["restoredJournalMinor"], 962500)
            records = json.loads(manifest.read_text(encoding="utf-8"))["canonicalRecords"]
            for table in ("legacy_stock_openings", "legacy_unverified_stock", "backup_review_chunks",
                          "bridge_idempotency_keys", "sync_outbox", "sync_inbox", "sync_conflicts", "sync_state"):
                self.assertTrue(records[table], f"Missing populated preservation fixture: {table}")

    def test_rec04_1_rejects_tampering_in_stock_postings_units_legacy_and_backup_review(self):
        mutations = [
            "UPDATE stock_posting_lines SET after_value=999999 WHERE id='il_1'",
            "UPDATE inventory_unit_settings SET settings_json='{}' WHERE item_id='item_1'",
            "UPDATE legacy_operational_rows SET row_json='{}' WHERE record_id='legacy-inv-1'",
            "DELETE FROM backup_review_rows",
            "UPDATE legacy_stock_openings SET value_minor=value_minor+1",
            "DELETE FROM legacy_unverified_stock",
            "UPDATE backup_review_chunks SET data=x'00fe' WHERE ordinal=1",
            "DELETE FROM backup_review_chunks WHERE ordinal=0",
            "UPDATE bridge_idempotency_keys SET result_json='{}'",
            "UPDATE sync_outbox SET payload_json='{}'",
            "DELETE FROM sync_inbox",
            "DELETE FROM sync_conflicts",
            "UPDATE sync_state SET pull_cursor='tampered'",
        ]
        for sql in mutations:
            with tempfile.TemporaryDirectory() as tmp:
                db = Path(tmp) / "nasqo.db"
                manifest = Path(tmp) / "manifest.json"
                upgrade_data.seed_db(db, manifest, allow_create=True)
                conn = sqlite3.connect(db)
                conn.execute(sql)
                conn.commit()
                conn.close()
                with self.assertRaisesRegex(AssertionError, "Canonical historical records altered"):
                    upgrade_data.verify_db(db, manifest)

    def test_rec03_matrix_gate_enforces_baselines_hashes_revision_backup_and_purchase(self):
        head_sha = "d" * 40
        latest_tags = ["android-v1141", "android-preview-v1199"]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            tags = [
                ("android-v1141", True, SHA_A),
                ("android-preview-v1199", True, SHA_B),
                ("android-v1138", False, SHA_A),
                ("android-preview-v1170", False, SHA_B),
                ("android-preview-v1187", False, SHA_A),
            ]
            matrix = []
            evidence_dirs = {}
            for index, (tag, full_acc, _) in enumerate(tags, start=1):
                base_sha = f"{index:064x}"
                matrix.append({"baseline_tag": tag, "sha256": base_sha, "run_full_acceptance": full_acc, "aliases": []})
                ev = root / f"ev-{tag}"
                ev.mkdir()
                (ev / "result.json").write_text(
                    json.dumps({
                        "result": "PASS",
                        "package": release_gates.EXPECTED_PACKAGE,
                        "baselineTag": tag,
                        "oldCode": release_gates.baseline_version_code(tag),
                        "newCode": 1205,
                        "uidRetained": True,
                        "candidateSha256": SHA_C,
                        "baselineSha256": base_sha,
                        "headSha": head_sha,
                    }),
                    encoding="utf-8",
                )
                if full_acc:
                    (ev / "purchase-result.json").write_text(
                        json.dumps({
                            "result": "PASS",
                            "journalBalanced": True,
                            "stockMovements": 2,
                            "newInvoicesAfterRestart": 1,
                        }),
                        encoding="utf-8",
                    )
                _write_runtime_evidence(ev)
                evidence_dirs[tag] = str(ev)

            ok_jobs = {
                "flutter-hybrid": "success",
                "prepare-upgrade-matrix": "success",
                "signed-upgrade": "success",
            }
            summary = release_gates.validate_matrix_gate_summary(
                matrix, ok_jobs, evidence_dirs, candidate_sha256=SHA_C, expected_head_sha=head_sha, required_purchase_tags=latest_tags, candidate_version_code=1205
            )
            self.assertEqual(summary["result"], "PASS")
            self.assertEqual(summary["candidateVersionCode"], 1205)

            # Even a baseline without the independent pending-cost fixture
            # must post in its own migrated DB and supply raw restart evidence.
            migrated = Path(evidence_dirs["android-v1138"])

            def check_migration():
                release_gates.validate_matrix_gate_summary(
                    matrix, ok_jobs, evidence_dirs, SHA_C, head_sha,
                    required_purchase_tags=latest_tags, candidate_version_code=1205
                )

            for filename in ("migrated-purchase-result.json", "migrated-after.db", "migrated-purchase-reopened.xml"):
                with self.subTest(missing=filename):
                    path = migrated / filename
                    original = path.read_bytes()
                    path.unlink()
                    with self.assertRaisesRegex(AssertionError, "Missing migrated purchase evidence"):
                        check_migration()
                    path.write_bytes(original)
            for stage, valid, wrong in (
                ("supplier", "QA Supplier 1", "فاتورة شراء #1002 QA Supplier 1"),
                ("selected-B", "اسم الصنف للسطر 1", "نتائج الأصناف"),
                ("priced", 'text="1250"', 'text="2500"'),
            ):
                with self.subTest(ghost=stage):
                    path = migrated / f"migrated-purchase-{stage}.xml"
                    original = path.read_text()
                    path.write_text(original.replace(valid, wrong))
                    with self.assertRaisesRegex(AssertionError, "Missing migrated purchase UI proof"):
                        check_migration()
                    path.write_text(original)
            for filename, key, changed, expected in (
                ("upgrade-data-result.json", "userVersion", 10, "Invalid v11 migration"),
                ("upgrade-data-result.json", "upgradeMode", "same-schema-preservation", "Invalid v11 migration"),
                ("migrated-purchase-result.json", "databaseAfter", "123:5679:10001", "DB identity changed"),
                ("migrated-purchase-result.json", "documentId", "other", "does not match SQLite"),
                ("migrated-purchase-result.json", "headSha", "b" * 40, "purchase target mismatch"),
                ("migrated-purchase-result.json", "baselineTag", "android-v1141", "purchase target mismatch"),
            ):
                with self.subTest(altered=key):
                    path = migrated / filename
                    original = path.read_bytes()
                    payload = json.loads(original)
                    payload[key] = changed
                    path.write_text(json.dumps(payload))
                    with self.assertRaisesRegex(AssertionError, expected):
                        check_migration()
                    path.write_bytes(original)

            # DATA-03: valid identity and SQLite evidence cannot certify an error screen.
            ui_dir = Path(evidence_dirs["android-preview-v1199"])
            ui_path = ui_dir / "update-ui.xml"
            original_xml = ui_path.read_bytes()
            ui_path.write_bytes(original_xml.replace(b"</hierarchy>", '<node text="تعذر الاتصال بقاعدة البيانات المحلية"/></hierarchy>'.encode()))
            with self.assertRaisesRegex(AssertionError, "SQLite error screen"):
                release_gates.validate_matrix_gate_summary(
                    matrix, ok_jobs, evidence_dirs, SHA_C, head_sha, required_purchase_tags=latest_tags, candidate_version_code=1205
                )
            ui_path.write_bytes(original_xml)
            runtime_path = ui_dir / "runtime-ui-result.json"
            original_runtime = runtime_path.read_text(encoding="utf-8")
            runtime_path.unlink()
            with self.assertRaisesRegex(AssertionError, "Missing operational UI evidence"):
                release_gates.validate_matrix_gate_summary(
                    matrix, ok_jobs, evidence_dirs, SHA_C, head_sha, required_purchase_tags=latest_tags, candidate_version_code=1205
                )
            runtime_path.write_text('{"result":"PASS","operationalUiReady":true}', encoding="utf-8")
            with self.assertRaisesRegex(AssertionError, "Operational UI evidence mismatch"):
                release_gates.validate_matrix_gate_summary(
                    matrix, ok_jobs, evidence_dirs, SHA_C, head_sha, required_purchase_tags=latest_tags, candidate_version_code=1205
                )
            runtime_path.write_text(original_runtime, encoding="utf-8")

            # GATE-01: a 1138 evidence record must never certify 1199.
            target = Path(evidence_dirs["android-preview-v1199"]) / "result.json"
            original = target.read_text(encoding="utf-8")
            wrong = json.loads(original)
            wrong["oldCode"] = 1138
            target.write_text(json.dumps(wrong), encoding="utf-8")
            with self.assertRaisesRegex(AssertionError, "Baseline versionCode/tag mismatch"):
                release_gates.validate_matrix_gate_summary(
                    matrix, ok_jobs, evidence_dirs, SHA_C, head_sha, required_purchase_tags=latest_tags, candidate_version_code=1205
                )
            target.write_text(original, encoding="utf-8")

            # GATE-02: mandatory stable/prerelease flags cannot be disabled by matrix input.
            original_flags = [entry["run_full_acceptance"] for entry in matrix]
            for entry in matrix:
                entry["run_full_acceptance"] = False
            with self.assertRaisesRegex(AssertionError, "Mandatory full purchase acceptance disabled"):
                release_gates.validate_matrix_gate_summary(
                    matrix, ok_jobs, evidence_dirs, SHA_C, head_sha, required_purchase_tags=latest_tags, candidate_version_code=1205
                )
            for entry, flag in zip(matrix, original_flags):
                entry["run_full_acceptance"] = flag
            with self.assertRaisesRegex(AssertionError, "Mandatory purchase acceptance cannot be disabled"):
                release_gates.validate_matrix_gate_summary(
                    matrix, ok_jobs, evidence_dirs, SHA_C, head_sha, False, latest_tags, 1205
                )

            # GATE-03: missing/malformed matrix digest and mismatched evidence must fail.
            original_digest = matrix[0].pop("sha256")
            with self.assertRaisesRegex(AssertionError, "Missing or malformed baseline APK SHA-256"):
                release_gates.validate_matrix_gate_summary(
                    matrix, ok_jobs, evidence_dirs, SHA_C, head_sha, required_purchase_tags=latest_tags, candidate_version_code=1205
                )
            matrix[0]["sha256"] = "invalid"
            with self.assertRaisesRegex(AssertionError, "Missing or malformed baseline APK SHA-256"):
                release_gates.validate_matrix_gate_summary(
                    matrix, ok_jobs, evidence_dirs, SHA_C, head_sha, required_purchase_tags=latest_tags, candidate_version_code=1205
                )
            matrix[0]["sha256"] = original_digest
            wrong = json.loads(original)
            wrong["baselineSha256"] = "f" * 64
            target.write_text(json.dumps(wrong), encoding="utf-8")
            with self.assertRaisesRegex(AssertionError, "Baseline artifact hash mismatch"):
                release_gates.validate_matrix_gate_summary(
                    matrix, ok_jobs, evidence_dirs, SHA_C, head_sha, required_purchase_tags=latest_tags, candidate_version_code=1205
                )
            target.write_text(original, encoding="utf-8")

            # REC-03.1: missing/malformed candidate SHA-256 must fail
            with self.assertRaisesRegex(AssertionError, "Missing or malformed candidate APK SHA-256"):
                release_gates.validate_matrix_gate_summary(
                    matrix, ok_jobs, evidence_dirs, candidate_sha256="", expected_head_sha=head_sha, required_purchase_tags=latest_tags, candidate_version_code=1205
                )

            # REC-03.3: minimal PASS-only JSON evidence or wrong headSha must fail
            bad_ev = root / "ev-android-v1138" / "result.json"
            orig_res = bad_ev.read_text(encoding="utf-8")
            bad_ev.write_text('{"result": "PASS"}', encoding="utf-8")
            with self.assertRaisesRegex(AssertionError, "Package mismatch|UID retention"):
                release_gates.validate_matrix_gate_summary(
                    matrix, ok_jobs, evidence_dirs, candidate_sha256=SHA_C, expected_head_sha=head_sha, required_purchase_tags=latest_tags, candidate_version_code=1205
                )
            bad_ev.write_text(orig_res, encoding="utf-8")

            with self.assertRaisesRegex(AssertionError, "Evidence revision mismatch"):
                release_gates.validate_matrix_gate_summary(
                    matrix, ok_jobs, evidence_dirs, candidate_sha256=SHA_C, expected_head_sha="e" * 40, required_purchase_tags=latest_tags, candidate_version_code=1205
                )

            # REC-03.2: missing purchase result must fail even with default arguments
            (Path(evidence_dirs["android-preview-v1199"]) / "purchase-result.json").unlink()
            with self.assertRaisesRegex(AssertionError, "Absent purchase acceptance result"):
                release_gates.validate_matrix_gate_summary(
                    matrix, ok_jobs, evidence_dirs, candidate_sha256=SHA_C, expected_head_sha=head_sha, required_purchase_tags=latest_tags, candidate_version_code=1205
                )


    def test_gate04_no_release_publication_path(self):
        workflow = (ROOT / ".github/workflows/flutter-hybrid-preview.yml").read_text(encoding="utf-8")
        self.assertNotRegex(workflow, r"\bgh release (create|edit|upload|delete)\b")
        self.assertNotRegex(workflow, r"(?m)^\s+contents: write\s*$")
        self.assertIn("reject-legacy-publication:", workflow)
        self.assertIn("inputs.verify_existing_run != '' && inputs.publish_verified_candidate != true", workflow)

    def test_gate05_authoritative_candidate_version_code_and_identity(self):
        head_sha = "d" * 40
        latest_tags = ["android-v1141", "android-preview-v1199"]
        badging_ok = "package: name='com.indexesstore.nasqo_pro_erp' versionCode='1205' versionName='1.0.205'\n"

        cand = release_gates.validate_candidate_apk_identity(
            cert_output=VALID_CERT,
            badging_output=badging_ok,
            actual_sha256=SHA_C,
            expected_sha256=SHA_C,
        )
        self.assertEqual(cand["package"], release_gates.EXPECTED_PACKAGE)
        self.assertEqual(cand["versionCode"], 1205)
        self.assertEqual(cand["candidateSha256"], SHA_C)
        self.assertEqual(cand["certSha256"], release_gates.EXPECTED_CERT_SHA256)

        with self.assertRaisesRegex(AssertionError, "SHA-256 mismatch"):
            release_gates.validate_candidate_apk_identity(VALID_CERT, badging_ok, SHA_C, SHA_A)
        with self.assertRaisesRegex(AssertionError, "certificate mismatch"):
            release_gates.validate_candidate_apk_identity(MISMATCH_CERT, badging_ok, SHA_C, SHA_C)
        with self.assertRaisesRegex(AssertionError, "package mismatch"):
            release_gates.validate_candidate_apk_identity(
                VALID_CERT, "package: name='com.other.evil' versionCode='1205'", SHA_C, SHA_C
            )
        with self.assertRaisesRegex(AssertionError, "Invalid authoritative candidate versionCode"):
            release_gates.validate_candidate_apk_identity(
                VALID_CERT, "package: name='com.indexesstore.nasqo_pro_erp' versionCode='1138'", SHA_C, SHA_C
            )

        workflow = (ROOT / ".github/workflows/flutter-hybrid-preview.yml").read_text(encoding="utf-8")
        self.assertIn("validate_candidate_apk_identity", workflow)
        self.assertIn("candidate_version_code=cand_info['versionCode']", workflow)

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
            for index, (tag, full_acc) in enumerate(tags, start=1):
                base_sha = f"{index:064x}"
                matrix.append({"baseline_tag": tag, "sha256": base_sha, "run_full_acceptance": full_acc, "aliases": []})
                ev = root / f"ev-{tag}"
                ev.mkdir()
                (ev / "result.json").write_text(
                    json.dumps({
                        "result": "PASS",
                        "package": release_gates.EXPECTED_PACKAGE,
                        "baselineTag": tag,
                        "oldCode": release_gates.baseline_version_code(tag),
                        "newCode": cand["versionCode"],
                        "uidRetained": True,
                        "candidateSha256": cand["candidateSha256"],
                        "baselineSha256": base_sha,
                        "headSha": head_sha,
                    }),
                    encoding="utf-8",
                )
                if full_acc:
                    (ev / "purchase-result.json").write_text(
                        json.dumps({
                            "result": "PASS",
                            "journalBalanced": True,
                            "stockMovements": 2,
                            "newInvoicesAfterRestart": 1,
                        }),
                        encoding="utf-8",
                    )
                _write_runtime_evidence(ev)
                evidence_dirs[tag] = str(ev)

            ok_jobs = {
                "flutter-hybrid": "success",
                "prepare-upgrade-matrix": "success",
                "signed-upgrade": "success",
            }

            # 1. Five consistent and correct version codes pass and appear in summary.
            summary = release_gates.validate_matrix_gate_summary(
                matrix, ok_jobs, evidence_dirs, cand["candidateSha256"], head_sha, True, latest_tags, cand["versionCode"]
            )
            self.assertEqual(summary["result"], "PASS")
            self.assertEqual(summary["candidateVersionCode"], 1205)

            # 2. One inconsistent version code across the same candidate SHA-256 fails.
            target = Path(evidence_dirs["android-v1138"]) / "result.json"
            orig_target = target.read_text(encoding="utf-8")
            bad = json.loads(orig_target)
            bad["newCode"] = 1206
            target.write_text(json.dumps(bad), encoding="utf-8")
            with self.assertRaisesRegex(AssertionError, "Candidate versionCode mismatch"):
                release_gates.validate_matrix_gate_summary(
                    matrix, ok_jobs, evidence_dirs, cand["candidateSha256"], head_sha, True, latest_tags, cand["versionCode"]
                )
            bad["newCode"] = True
            target.write_text(json.dumps(bad), encoding="utf-8")
            with self.assertRaisesRegex(AssertionError, "Invalid versionCode progression"):
                release_gates.validate_matrix_gate_summary(
                    matrix, ok_jobs, evidence_dirs, cand["candidateSha256"], head_sha, True, latest_tags, cand["versionCode"]
                )
            target.write_text(orig_target, encoding="utf-8")

            # 3. Five identical but incorrect version codes fail.
            originals = {}
            for tag, _ in tags:
                p = Path(evidence_dirs[tag]) / "result.json"
                originals[tag] = p.read_text(encoding="utf-8")
                payload = json.loads(originals[tag])
                payload["newCode"] = 1206
                p.write_text(json.dumps(payload), encoding="utf-8")
            with self.assertRaisesRegex(AssertionError, "Candidate versionCode mismatch"):
                release_gates.validate_matrix_gate_summary(
                    matrix, ok_jobs, evidence_dirs, cand["candidateSha256"], head_sha, True, latest_tags, cand["versionCode"]
                )
            for tag, text in originals.items():
                (Path(evidence_dirs[tag]) / "result.json").write_text(text, encoding="utf-8")

            # 4. Missing or invalid authoritative version codes fail.
            with self.assertRaisesRegex(AssertionError, "Missing or invalid authoritative candidate versionCode"):
                release_gates.validate_matrix_gate_summary(
                    matrix, ok_jobs, evidence_dirs, cand["candidateSha256"], head_sha, True, latest_tags
                )
            for bad_code in (None, True, "1205", 0, -1, 1138):
                with self.assertRaisesRegex(AssertionError, "Missing or invalid authoritative candidate versionCode"):
                    release_gates.validate_matrix_gate_summary(
                        matrix, ok_jobs, evidence_dirs, cand["candidateSha256"], head_sha, True, latest_tags, bad_code
                    )

    def test_gate06_apksigner_format_compatibility_and_strict_cert_validation(self):
        expected = release_gates.EXPECTED_CERT_SHA256
        # Legacy (Signer #1) and Build Tools 37.0.0 captured output (V2 Signer:) both validate identically.
        self.assertEqual(release_gates.validate_authorized_cert_sha256(VALID_CERT), expected)
        self.assertEqual(release_gates.validate_authorized_cert_sha256(VALID_CERT_V2), expected)

        expected_colon = ":".join(
            expected[i : i + 2] for i in range(0, len(expected), 2)
        ).upper()
        self.assertEqual(
            release_gates.validate_authorized_cert_sha256(
                f"V2 Signer: certificate SHA-256 digest: {expected_colon}\n",
                expected_cert_sha256=expected_colon,
            ),
            expected,
        )

        # Multi-scheme V1+V2+V3+V3.1+V4 output sharing one authorized certificate succeeds.
        multi_scheme = (
            f"V1 Signer: certificate SHA-256 digest: {expected.upper()}\n"
            f"V2 Signer: certificate SHA-256 digest: {expected}\n"
            f"V3 Signer: certificate SHA-256 digest: {expected_colon}\n"
            f"V3.1 Signer #1: certificate SHA-256 digest: {expected}\n"
            f"V4 Signer: certificate SHA-256 digest: {expected}\n"
        )
        self.assertEqual(release_gates.validate_authorized_cert_sha256(multi_scheme), expected)

        # Mixed baseline (legacy Signer #1) + candidate (37.0.0 V2 Signer) passes gate.
        gate = release_gates.validate_apk_candidate_gate(
            VALID_CERT,
            VALID_CERT_V2,
            "package: name='com.indexesstore.nasqo_pro_erp' versionCode='1199' versionName='1.0.199'",
            "package: name='com.indexesstore.nasqo_pro_erp' versionCode='1226' versionName='1.0.226'",
            apk_sha256_verified=True,
        )
        self.assertEqual(gate["certSha256"], expected)
        self.assertEqual(gate["candCode"], 1226)

        cand = release_gates.validate_candidate_apk_identity(
            VALID_CERT_V2,
            "package: name='com.indexesstore.nasqo_pro_erp' versionCode='1226' versionName='1.0.226'",
            SHA_C,
            SHA_C,
        )
        self.assertEqual(cand["certSha256"], expected)
        self.assertEqual(cand["versionCode"], 1226)

        # Negative cases: empty, missing, malformed, unauthorized, conflicting, ambiguous, and failed verification.
        with self.assertRaisesRegex(AssertionError, "Empty apksigner certificate output"):
            release_gates.validate_authorized_cert_sha256("")
        with self.assertRaisesRegex(AssertionError, "Missing signer certificate SHA-256 digest"):
            release_gates.validate_authorized_cert_sha256("V2 Signer: certificate DN: CN=NASQO\n")
        with self.assertRaisesRegex(AssertionError, "Malformed certificate SHA-256 digest"):
            release_gates.validate_authorized_cert_sha256("V2 Signer: certificate SHA-256 digest: not-hex-digest\n")
        with self.assertRaisesRegex(AssertionError, "signing certificate mismatch"):
            release_gates.validate_authorized_cert_sha256(
                f"V2 Signer: certificate SHA-256 digest: {'f' * 64}\n"
            )
        with self.assertRaisesRegex(AssertionError, "Conflicting certificate SHA-256 digests"):
            release_gates.validate_authorized_cert_sha256(
                f"V1 Signer: certificate SHA-256 digest: {expected}\n"
                f"V2 Signer: certificate SHA-256 digest: {'0' * 64}\n"
            )
        for multi_line in (
            f"{VALID_CERT}Signer #2 certificate SHA-256 digest: {expected}\n",
            f"V2 Signer: certificate SHA-256 digest: {expected}\n"
            f"V2 Signer #2: certificate SHA-256 digest: {expected}\n",
        ):
            with self.assertRaisesRegex(AssertionError, "Ambiguous multiple signers"):
                release_gates.validate_authorized_cert_sha256(multi_line)

        for zero_line in (
            f"Signer #0 certificate SHA-256 digest: {expected}\n",
            f"V2 Signer #0: certificate SHA-256 digest: {expected}\n",
            f"V2 Signer #01: certificate SHA-256 digest: {expected}\n",
        ):
            with self.assertRaisesRegex(AssertionError, "Unrecognized or ambiguous signer index"):
                release_gates.validate_authorized_cert_sha256(zero_line)

        for dup_output in (
            f"V2 Signer: certificate SHA-256 digest: {expected}\n"
            f"V2 Signer: certificate SHA-256 digest: {expected}\n",
            f"V2 Signer: certificate SHA-256 digest: {expected}\n"
            f"V2 Signer #1: certificate SHA-256 digest: {expected}\n",
            f"V2 Signer #1: certificate SHA-256 digest: {expected}\n"
            f"V2  Signer   #1 : certificate SHA-256 digest: {expected}\n",
            f"V1 Signer: certificate SHA-256 digest: {expected}\n"
            f"V1 Signer#1: certificate SHA-256 digest: {expected}\n",
            f"Signer #1 certificate SHA-256 digest: {expected}\n"
            f"Signer  #1 certificate SHA-256 digest: {expected}\n",
        ):
            with self.assertRaisesRegex(AssertionError, "Ambiguous duplicate signer entry"):
                release_gates.validate_authorized_cert_sha256(dup_output)

        with self.assertRaisesRegex(AssertionError, "Ambiguous mixed legacy and scheme-qualified"):
            release_gates.validate_authorized_cert_sha256(
                f"Signer #1 certificate SHA-256 digest: {expected}\n"
                f"V2 Signer: certificate SHA-256 digest: {expected}\n"
            )

        for bad_label in (
            f"Mystery Signer certificate SHA-256 digest: {expected}\n",
            f"V2 Signer certificate SHA-256 digest: {expected}\n",
            f"Signer certificate SHA-256 digest: {expected}\n",
        ):
            with self.assertRaisesRegex(AssertionError, "Unrecognized or ambiguous"):
                release_gates.validate_authorized_cert_sha256(bad_label)

        with self.assertRaisesRegex(AssertionError, "cryptographic signature verification failed"):
            release_gates.validate_authorized_cert_sha256(
                f"DOES NOT VERIFY\nV2 Signer: certificate SHA-256 digest: {expected}\n"
            )

        malformed_digests = [
            "",
            f"649b:5606:{expected[8:]}",
            f"64::9b:{expected_colon[6:]}",
            f":{expected_colon}",
            f"{expected_colon}:",
            expected_colon.replace(":", " "),
            expected_colon.replace(":", "-"),
            expected_colon[:-3],
            f"{expected_colon}:aa",
            expected[:-1],
        ]
        for bad_digest in malformed_digests:
            with self.assertRaisesRegex(AssertionError, "Malformed certificate SHA-256 digest"):
                release_gates.validate_authorized_cert_sha256(
                    f"V2 Signer: certificate SHA-256 digest: {bad_digest}\n",
                    expected_cert_sha256=expected,
                )
            with self.assertRaisesRegex(AssertionError, "Missing or malformed expected signing certificate"):
                release_gates.validate_authorized_cert_sha256(
                    VALID_CERT_V2,
                    expected_cert_sha256=bad_digest,
                )

        # Workflow must delegate all apksigner parsing to scripts.release_gates without raw Signer #1 sed duplication.
        workflow = (ROOT / ".github/workflows/flutter-hybrid-preview.yml").read_text(encoding="utf-8")
        self.assertNotIn("Signer #1", workflow)
        self.assertIn("-m scripts.release_gates verify-cert", workflow)
        self.assertIn("android-build-tools-version.txt", workflow)

        # CLI verify-cert end-to-end check on captured V2 Signer and legacy Signer #1 formats and invalid failure.
        with tempfile.TemporaryDirectory() as tmp:
            cert_file = Path(tmp) / "cert.txt"
            cert_file.write_text(VALID_CERT_V2, encoding="utf-8")
            proc = subprocess.run(
                [sys.executable, "-m", "scripts.release_gates", "verify-cert", str(cert_file), "--build-tools-version", "37.0.0"],
                cwd=ROOT,
                capture_output=True,
                text=True,
                check=True,
            )
            cli_out = json.loads(proc.stdout)
            self.assertEqual(cli_out["result"], "PASS")
            self.assertEqual(cli_out["certSha256"], expected)
            self.assertEqual(cli_out["buildToolsVersion"], "37.0.0")

            cert_file.write_text(f"V2 Signer: certificate SHA-256 digest: {'0' * 64}\n", encoding="utf-8")
            bad_proc = subprocess.run(
                [sys.executable, "-m", "scripts.release_gates", "verify-cert", str(cert_file)],
                cwd=ROOT,
                capture_output=True,
                text=True,
            )
            self.assertNotEqual(bad_proc.returncode, 0)


class Data03FixtureTest(unittest.TestCase):
    def test_default_is_operational_not_backup_review(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "upgrade_data.db"
            manifest = Path(tmp) / "upgrade_data.json"
            upgrade_data.seed_db(db, manifest, allow_create=True)
            records = json.loads(manifest.read_text())["canonicalRecords"]
            self.assertEqual(set(records), upgrade_data.REQUIRED_V10_TABLES)
            self.assertEqual(records["backup_review_active"], [])
            self.assertTrue(records["backup_review_chunks"])
            self.assertEqual(json.loads(records["stock_posting_documents"][1]["document_json"])["taxMinor"], 0)
            self.assertEqual(json.loads(records["stock_posting_lines"][0]["line_json"])["cost_minor"], 200000)
            with sqlite3.connect(db) as conn:
                conn.execute("INSERT INTO backup_review_active SELECT 1,sha FROM backup_review_sources")
            with self.assertRaisesRegex(AssertionError, "review|Canonical"):
                upgrade_data.verify_db(db, manifest)


    def test_review_populates_the_26th_table_and_preserves_archive_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            live, review = root / "live.db", root / "review.db"
            live_m, review_m = root / "live.json", root / "review.json"
            upgrade_data.seed_db(live, live_m, allow_create=True)
            upgrade_data.seed_db(review, review_m, allow_create=True, scenario="backup-review")
            live_rows = json.loads(live_m.read_text())["canonicalRecords"]
            review_rows = json.loads(review_m.read_text())["canonicalRecords"]
            self.assertTrue(all(review_rows.values()))
            self.assertEqual(set(review_rows), upgrade_data.REQUIRED_V10_TABLES)
            self.assertEqual({table for table in live_rows if live_rows[table] != review_rows[table]},
                             {"backup_review_active"})
            self.assertEqual(upgrade_data.verify_db(review, review_m)["fixtureScenario"], "backup-review")
            self.assertTrue(upgrade_data.backup_and_restore_roundtrip(review, review_m)["restoredVerified"])
            with sqlite3.connect(review) as conn:
                conn.execute("DELETE FROM backup_review_active")
            with self.assertRaisesRegex(AssertionError, "backup review"):
                upgrade_data.verify_db(review, review_m)

if __name__ == "__main__":
    unittest.main()
