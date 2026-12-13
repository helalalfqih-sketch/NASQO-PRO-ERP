"""Host-only regressions: actual independent SQLite oracle; fake ADB only in owner suite."""
import json
import pathlib
import runpy
import sqlite3
import tempfile
import unittest
import sys

import historical_fixture_creator as h
import nonreplacing_gate as g
import preservation as p
import prepare_existing_upgrade as prep

ROOT=pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'qa/audit04-preservation'))
import test_prepare_existing_upgrade as fixtures

class GateTests(unittest.TestCase):
    def setUp(self):
        self.fixture=fixtures.PrepareExistingTests()
        self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)
        self.f=self.fixture
        self.binding=prep.baseline_binding(self.f.tag,self.f.apk,self.f.manifest)
    def ready(self):
        return g.verify_local_preparation(self.f.output,self.f.initial,self.f.receipt,self.binding)
    def test_missing_preparation_hard_fails(self):
        with self.assertRaises(FileNotFoundError): self.ready()
    def test_no_device_capture_or_install_after_missing_preparation(self):
        from unittest.mock import patch
        from os import environ
        with patch.dict(environ,{'GITHUB_ACTIONS':'true'}), patch.object(g.p,'capture') as capture, patch.object(g.prep,'baseline_binding',return_value=self.binding):
            work=self.f.root/'absent-work'
            with self.assertRaises(FileNotFoundError):
                # Local evidence gate must fail before any actual device action.
                g.before_install(self.f.serial,self.f.tag,self.f.apk,work,
                    self.f.root/'review.json','a'*64,'b'*64,'c'*40,self.f.root/'device')
            capture.assert_not_called()
    def test_original_pass_is_required_and_full_26_tables_retained(self):
        self.f.prepare()
        result,typed,claims=self.ready()
        self.assertEqual(result['result'],'PASS')
        self.assertEqual(len(typed['tables']),26)
        self.assertEqual(result['signed_upgrade_acceptance'],'NOT_ESTABLISHED')
    def test_failed_or_malformed_preparation_never_accepted(self):
        self.f.prepare()
        path=self.f.output/'preparation-result.json'
        path.write_text('{"result":"FAIL"}')
        with self.assertRaises(ValueError): self.ready()
        path.write_text('{broken')
        with self.assertRaises(json.JSONDecodeError): self.ready()
    def test_same_row_count_financial_change_fails(self):
        self.f.prepare()
        with sqlite3.connect(self.f.output/'pre-upgrade.db') as db:
            db.execute("UPDATE ledger_entries SET amount=5001 WHERE id='inv_pur_1'")
        with self.assertRaises(ValueError): self.ready()
    def test_deleted_table_fails(self):
        self.f.prepare()
        with sqlite3.connect(self.f.output/'pre-upgrade.db') as db:
            db.execute('DROP TABLE backup_review_active')
        with self.assertRaises(ValueError): self.ready()
    def test_changed_raw_receipt_fails(self):
        self.f.prepare()
        (self.f.root/'operation.log').write_text('tampered')
        with self.assertRaises(ValueError): self.ready()
    def test_baseline_and_identity_bound(self):
        self.f.prepare()
        path=self.f.output/'upgrade-database-identity.txt'
        path.write_text('2049:99:10216')
        with self.assertRaises(ValueError): self.ready()
    def test_independent_review_exact_hash_and_candidate_required(self):
        self.f.prepare()
        review=self.f.root/'review.json'
        d={'decision':'ACCEPTED','scope':'ACTUAL_SUPPORTED_HISTORICAL_FIXTURE',
           'initial_identity_sha256':h.digest(self.f.initial),
           'receipt_sha256':h.digest(self.f.receipt),
           'preparation_result_sha256':h.digest(self.f.output/'preparation-result.json'),
           'candidate_apk_sha256':'a'*64,'candidate_source_sha':'b'*40,'reviewer':'HOST_TEST_ONLY'}
        review.write_text(json.dumps(d))
        with self.assertRaises(ValueError):
            g.require_independent_review(review,'0'*64,self.f.initial,self.f.receipt,self.f.output,'a'*64,'b'*40)
        with self.assertRaises(ValueError):
            g.require_independent_review(review,h.digest(review),self.f.initial,self.f.receipt,self.f.output,'c'*64,'b'*40)

class RowEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db=pathlib.Path(self.tmp.name)/'test.db'
        with sqlite3.connect(self.db) as db:
            db.execute('CREATE TABLE inventory_items(id TEXT PRIMARY KEY,name TEXT,quantity INTEGER)')
        self.before=p.snapshot(self.db)
        self.spec={'table':'inventory_items','key_column':'id','match':{'name':'QA actual','quantity':0}}
    def insert(self):
        with sqlite3.connect(self.db) as db:
            db.execute("INSERT INTO inventory_items VALUES('actual_generated_id','QA actual',0)")
        return p.snapshot(self.db)
    def test_receipt_uses_actual_not_expected_generated_id(self):
        after=self.insert()
        row=h.actual_delta(self.before,after,self.spec)
        self.assertEqual(row['id'],'actual_generated_id')
    def test_nonexistent_and_preexisting_records_cannot_make_receipt(self):
        with self.assertRaises(ValueError): h.actual_delta(self.before,self.before,self.spec)
        after=self.insert()
        with self.assertRaises(ValueError): h.actual_delta(after,after,self.spec)
    def test_update_requires_real_change(self):
        before=self.insert()
        with self.assertRaises(ValueError):h.actual_delta(before,before,{**self.spec,'mode':'update'})
        with sqlite3.connect(self.db) as db:db.execute("UPDATE inventory_items SET quantity=2")
        row=h.actual_delta(before,p.snapshot(self.db),{**self.spec,'match':{'name':'QA actual','quantity':2},'mode':'update'})
        self.assertEqual(row['id'],'actual_generated_id')
    def test_missing_or_ambiguous_ui_control_rejected(self):
        import xml.etree.ElementTree as ET
        with self.assertRaises(ValueError):h.find_node(ET.fromstring('<hierarchy/>'),'Save')
        tree=ET.fromstring('<hierarchy><node package="other" enabled="true" text="Save" bounds="[0,0][10,10]"/></hierarchy>')
        with self.assertRaises(ValueError):h.find_node(tree,'Save')
    def test_unsupported_sql_or_shell_action_rejected(self):
        from unittest.mock import patch
        with patch.object(h,'ui_dump') as ui:
            with self.assertRaises(ValueError):h.execute_ui('emulator-5554',[{'action':'shell'}],pathlib.Path(self.tmp.name))
            ui.assert_not_called()

if __name__=='__main__':unittest.main()
