"""Synthetic local SQLite and fake-device tests; never signed-upgrade evidence."""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import sqlite3
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('preservation', HERE / 'preservation.py')
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)


class PreservationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.db = self.root / 'synthetic.db'
        with sqlite3.connect(self.db) as db:
            db.executescript('''
                PRAGMA user_version=10;
                CREATE TABLE accounts(id TEXT PRIMARY KEY, currency TEXT NOT NULL, opening REAL);
                CREATE TABLE ledger(id TEXT PRIMARY KEY, account_id TEXT REFERENCES accounts(id),
                                    amount_minor INTEGER, document_number TEXT UNIQUE);
                CREATE TABLE catalog(id TEXT PRIMARY KEY, purchase_default REAL, sale_default REAL,
                                     unit TEXT, currency TEXT, archived BLOB);
                INSERT INTO accounts VALUES ('a','sar',0.123456789);
                INSERT INTO ledger VALUES ('historical','a',1234,'1001');
                INSERT INTO catalog VALUES ('zero',0,0,'unit','sar',x'00ff');
                INSERT INTO catalog VALUES ('unset',NULL,NULL,'unit','usd',x'11ff');
            ''')
        self.before = p.snapshot(self.db)

    def tearDown(self):
        self.temp.cleanup()

    def execute(self, sql):
        with sqlite3.connect(self.db) as db:
            db.executescript(sql)

    def test_snapshot_read_only_and_restart_exact(self):
        raw = self.db.read_bytes()
        self.assertEqual(p.compare(self.before, p.snapshot(self.db))['result'], 'PASS')
        self.assertEqual(raw, self.db.read_bytes())
        self.assertEqual(self.before['integrity'], 'ok')
        self.assertEqual(self.before['foreign_key_errors'], 0)
        self.assertEqual(self.before['schema_version'], 10)

    def test_financial_change_same_row_count_rejected(self):
        self.execute("UPDATE ledger SET amount_minor=1235 WHERE id='historical'")
        with self.assertRaisesRegex(ValueError, 'Protected rows changed: ledger'):
            p.compare(self.before, p.snapshot(self.db))

    def test_zero_vs_missing_catalog_defaults_are_distinct(self):
        self.execute("UPDATE catalog SET purchase_default=NULL WHERE id='zero'")
        with self.assertRaisesRegex(ValueError, 'catalog'):
            p.compare(self.before, p.snapshot(self.db))

    def test_currency_and_unit_changes_rejected(self):
        for column, value in [('unit','box'),('currency','eur')]:
            with self.subTest(column=column):
                changed = copy.deepcopy(self.before)
                table = changed['tables']['catalog']
                at = table['columns'].index(column)
                table['rows'][0][at] = ['text', value]
                table['rows'].sort(key=p.canonical)
                table['sha256']=p.sha([table['columns'],table['rows']])
                with self.assertRaisesRegex(ValueError,'Protected rows changed'):
                    p.compare(self.before, changed)

    def test_binary_archive_preserved(self):
        self.execute("UPDATE catalog SET archived=x'00fe' WHERE id='zero'")
        with self.assertRaisesRegex(ValueError, 'catalog'):
            p.compare(self.before, p.snapshot(self.db))

    def test_historical_precision_change_is_detected(self):
        self.execute("UPDATE accounts SET opening=0.123456788 WHERE id='a'")
        with self.assertRaisesRegex(ValueError, 'accounts'):
            p.compare(self.before, p.snapshot(self.db))

    def test_document_number_cannot_change_silently(self):
        self.execute("UPDATE ledger SET document_number='1002'")
        with self.assertRaisesRegex(ValueError, 'ledger'):
            p.compare(self.before, p.snapshot(self.db))

    def test_same_count_record_replacement_rejected(self):
        self.execute("DELETE FROM ledger; INSERT INTO ledger VALUES('replacement','a',1234,'1001')")
        with self.assertRaisesRegex(ValueError, 'ledger'):
            p.compare(self.before, p.snapshot(self.db))

    def test_orphaned_rows_fail_integrity_gate(self):
        self.execute("UPDATE ledger SET account_id='missing'")
        with self.assertRaisesRegex(ValueError, 'foreign-key'):
            p.snapshot(self.db)

    def test_missing_db_is_not_created_and_corrupt_db_rejected(self):
        missing = self.root / 'absent.db'
        with self.assertRaises(FileNotFoundError):
            p.snapshot(missing)
        self.assertFalse(missing.exists())
        bad = self.root / 'bad.db'
        bad.write_bytes(b'not sqlite')
        with self.assertRaises((ValueError, sqlite3.DatabaseError)):
            p.snapshot(bad)

    def test_schema_deltas_need_explicit_exact_allowlist(self):
        self.execute('ALTER TABLE catalog ADD COLUMN note TEXT; CREATE TABLE migration_meta(id TEXT);')
        after = p.snapshot(self.db)
        with self.assertRaisesRegex(ValueError, 'schema'):
            p.compare(self.before, after)
        result = p.compare(self.before, after, {'new_tables':['migration_meta'], 'new_columns':{'catalog':['note']}})
        self.assertEqual(result['result'], 'PASS')
        self.assertEqual(result['protected_record_changes'], 0)
        self.assertEqual(result['signed_upgrade_acceptance'], 'NOT_ESTABLISHED')

    def test_schema_downgrade_rejected(self):
        self.execute('PRAGMA user_version=9')
        with self.assertRaisesRegex(ValueError, 'schema version'):
            p.compare(self.before, p.snapshot(self.db))

    def test_old_columns_and_tables_cannot_be_dropped(self):
        self.execute('DROP TABLE catalog')
        with self.assertRaisesRegex(ValueError, 'table'):
            p.compare(self.before, p.snapshot(self.db))

    def test_quiescence_and_continuity_required(self):
        before = {'package':p.PACKAGE,'uid':10216,'database_identity':'2049:45:10216','device':'emulator-5554'}
        for key, value in [('uid',10217),('database_identity','2049:46:10216'),('package','other'),('device','emulator-5556')]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                p.verify_identity(before, dict(before, **{key:value}))
        self.assertTrue(p.verify_identity(before,before))

    def test_unsafe_original_prepare_detected_from_real_harness(self):
        original = HERE.parents[1] / 'scripts' / 'verify-android-release-upgrade.sh'
        self.assertTrue(original.is_file(), 'Authoritative shared Android harness must be present')
        findings = p.replacement_commands(original.read_text())
        self.assertTrue(any('adb push' in x for x in findings))
        self.assertTrue(any('adb shell cp' in x for x in findings))

    def test_capture_rejects_non_emulator_and_unapproved_fixture_before_commands(self):
        calls=[]
        runner=lambda args, **kwargs: calls.append(args)
        for serial, approval in [('physical-device',True),('emulator-5554',False)]:
            with self.subTest(serial=serial), self.assertRaises(ValueError):
                p.capture(serial,self.root/'capture',{},approved=approval,runner=runner)
        self.assertEqual(calls,[])

    def test_capture_never_pushes_replaces_clears_or_escalates(self):
        calls=[]
        def run(args, **kwargs):
            calls.append(args)
            tail=args[3:]
            if tail==['get-serialno']: return 'emulator-5554\n'
            if tail==['shell','getprop','ro.kernel.qemu']: return '1\n'
            if tail[:2]==['shell','sha256sum']:
                return hashlib.sha256(self.db.read_bytes()).hexdigest()+'  '+tail[2]+'\n'
            if tail[:3]==['shell','dumpsys','package']:
                return f'Package [{p.PACKAGE}]\nuserId=10216\nversionCode=1199 minSdk=24\n'
            if tail[:2]==['shell','stat']: return '2049:45:10216\n'
            if tail[:3]==['shell','test','-f']: raise p.OptionalFileMissing('sidecar absent')
            if tail[:3]==['shell','am','force-stop']: return ''
            if tail[0]=='pull':
                if tail[1].endswith('.db'): shutil.copyfile(self.db,tail[2]); return ''
                raise p.OptionalFileMissing('optional sidecar absent')
            raise AssertionError('Unexpected ADB command '+repr(args))
        seed={'synthetic':True,'method':'supported-app-operations','database_replaced':False,
              'operations':[{'id':'historical','table':'ledger','key_column':'id','evidence':'fixture-operation.log'}]}
        result=p.capture('emulator-5554',self.root/'capture',seed,approved=True,runner=run)
        self.assertEqual(result['identity']['uid'],10216)
        self.assertEqual(result['snapshot']['tables']['ledger']['count'],1)
        joined='\n'.join(' '.join(x) for x in calls)
        for forbidden in (' push ',' install ',' root','shell cp ','shell rm ','pm clear','chmod','chown'):
            self.assertNotIn(forbidden, joined)
        self.assertEqual(result['signed_upgrade_acceptance'],'NOT_ESTABLISHED')
        self.assertFalse(result['signer_verified'])
        self.assertFalse(result['seeder_provenance_independently_verified'])
        self.assertTrue((self.root/'capture'/'SHA256SUMS').is_file())


if __name__=='__main__':
    unittest.main()
