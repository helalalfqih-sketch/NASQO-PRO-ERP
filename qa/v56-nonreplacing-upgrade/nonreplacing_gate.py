#!/usr/bin/env python3
"""Non-replacing preparation and post-upgrade evidence. Does not install APKs."""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import runpy
import shutil
import sys
from historical_fixture_creator import digest, require, execute

ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'qa/audit04-preservation'))
import preservation as p
import prepare_existing_upgrade as prep

def verify_local_preparation(out,initial,receipt,binding):
    """No PASS from a missing/empty/stale result, even if a process exited zero."""
    out=Path(out)
    result=prep.read_json(out/'preparation-result.json')
    require(result.get('result')=='PASS' and
            result.get('scope')=='NON_REPLACING_PREPARATION_PREREQUISITE_ONLY',
            'Preparation result missing or rejected')
    require(result.get('baseline')==binding,'Preparation baseline mismatch')
    original,claims=prep.validate_receipt(receipt,initial,binding)
    p.verify_identity(original['identity'],result['identity'])
    require(result['identity']['version_code']==binding['version_code'],'Installed baseline mismatch')
    require(result.get('original_protected_tables')==26,'Incomplete original table coverage')
    require(prep.read_json(out/'initial-identity.json')==original and
            prep.read_json(out/'fixture-receipt.json')==claims,'Preparation input evidence changed')
    manifest=out/'pre-upgrade-manifest.json'
    require(digest(manifest)==result['expected_manifest_sha256'],'Original manifest hash changed')
    oracle=runpy.run_path(str(prep.VERIFIER))
    required=set(oracle['REQUIRED_V10_TABLES'])
    expected=prep.read_json(manifest)
    require(len(required)==26 and set(expected['canonicalRecords'])==required,'Original 26-table oracle missing')
    typed=p.snapshot(out/'pre-upgrade.db')
    require(required<=set(typed['tables']) and p.sha(typed)==result['typed_snapshot_sha256'],
            'Prepared SQLite snapshot changed')
    report=oracle['verify_db'](out/'pre-upgrade.db',manifest)
    require(report.get('result')=='PASS' and
            prep.read_json(out/'pre-upgrade-data-result.json')==report,'Original pre-upgrade oracle rejected')
    require((out/'upgrade-database-identity.txt').read_text().strip()==original['identity']['database_identity'],
            'Original database identity changed')
    return result,typed,claims

def prepare_all(serial,tag,apk,plan,approved_plan_sha,work):
    require(os.environ.get('GITHUB_ACTIONS')=='true','Isolated CI only')
    work.mkdir(parents=True,exist_ok=False)
    initial=work/'initial.json'
    prep.record_initial(serial,tag,apk,initial,approved=True)
    execute(serial,tag,apk,initial,plan,approved_plan_sha,work/'ui-fixture')
    receipt=work/'ui-fixture'/'fixture-receipt.json'
    out=work/'prepared'
    prep.prepare(serial,tag,apk,initial,receipt,out,approved=True)
    binding=prep.baseline_binding(tag,apk)
    result,_,_=verify_local_preparation(out,initial,receipt,binding)
    return result

def require_independent_review(review,review_sha,initial,receipt,prepared,candidate_sha,source_sha):
    require(len(review_sha)==64 and digest(review)==review_sha,'Independent review digest missing or wrong')
    r=prep.read_json(review)
    expected={'decision':'ACCEPTED','scope':'ACTUAL_SUPPORTED_HISTORICAL_FIXTURE',
              'initial_identity_sha256':digest(initial),'receipt_sha256':digest(receipt),
              'preparation_result_sha256':digest(prepared/'preparation-result.json'),
              'candidate_apk_sha256':candidate_sha,'candidate_source_sha':source_sha}
    require(all(r.get(k)==v for k,v in expected.items()),'Independent review does not bind exact evidence')
    require(isinstance(r.get('reviewer'),str) and r['reviewer'].strip(),'Independent reviewer identity absent')
    # Supplied external authorization is still necessary; JSON is not proof of independence.
    return r

def before_install(serial,tag,apk,work,review,review_sha,candidate_sha,source_sha,out):
    require(os.environ.get('GITHUB_ACTIONS')=='true','Isolated CI only')
    initial=work/'initial.json'
    receipt=work/'ui-fixture'/'fixture-receipt.json'
    prepared=work/'prepared'
    binding=prep.baseline_binding(tag,apk)
    result,typed,claims=verify_local_preparation(prepared,initial,receipt,binding)
    require_independent_review(review,review_sha,initial,receipt,prepared,candidate_sha,source_sha)
    actual=p.capture(serial,out,claims,approved=True)
    p.verify_identity(result['identity'],actual['identity'])
    require(actual['identity']['version_code']==binding['version_code'],'Wrong installed baseline')
    p.compare(typed,actual['snapshot'])
    return {'result':'PASS','scope':'PRE_INSTALL_EVIDENCE_ONLY','database_identity':actual['identity'],
            'snapshot_sha256':p.sha(actual['snapshot']),'fixture_receipt_sha256':digest(receipt)}

def capture_post(serial,work,tag,apk,out):
    initial=work/'initial.json'
    receipt=work/'ui-fixture'/'fixture-receipt.json'
    prepared=work/'prepared'
    binding=prep.baseline_binding(tag,apk)
    before,typed,claims=verify_local_preparation(prepared,initial,receipt,binding)
    actual=p.capture(serial,out,claims,approved=True)
    p.verify_identity(before['identity'],actual['identity'])
    require(actual['identity']['version_code']>binding['version_code'],'Version did not progress')
    comparison=p.compare(typed,actual['snapshot'])
    oracle=runpy.run_path(str(prep.VERIFIER))
    report=oracle['verify_migration'](out/'installed.db',prepared/'pre-upgrade-manifest.json')
    require(report.get('result')=='PASS','Original migrated oracle rejected')
    prep.write_new(out/'strict-migration-comparison.json',comparison)
    prep.write_new(out/'original-migration-result.json',report)
    return report

def validate_transaction(work, before_db, after_db, restart_db):
    oracle=runpy.run_path(str(prep.VERIFIER))
    manifest=work/'prepared'/'pre-upgrade-manifest.json'
    report=oracle['verify_migrated_purchase'](before_db,after_db,manifest)
    require(report.get('result')=='PASS','Original first purchase oracle rejected')
    stable=p.compare(p.snapshot(after_db),p.snapshot(restart_db))
    return {'result':'PASS','original_purchase':report,'strict_restart':stable}

def cli():
    a=argparse.ArgumentParser(description=__doc__)
    cmds=a.add_subparsers(dest='command',required=True)
    for name in ('prepare','before-install','post'):
        c=cmds.add_parser(name)
        for key in ('serial','baseline-tag'):c.add_argument('--'+key,required=True)
        for key in ('apk','work'):c.add_argument('--'+key,type=Path,required=True)
        if name=='prepare':
            c.add_argument('--plan',type=Path,required=True)
            c.add_argument('--approved-plan-sha',required=True)
        else:
            c.add_argument('--output',type=Path,required=True)
        if name=='before-install':
            c.add_argument('--review',type=Path,required=True)
            for key in ('review-sha','candidate-sha','source-sha'):c.add_argument('--'+key,required=True)
    t=cmds.add_parser('transaction')
    for key in ('work','before-db','after-db','restart-db'):t.add_argument('--'+key,type=Path,required=True)
    args=a.parse_args()
    if args.command=='prepare':
        result=prepare_all(args.serial,args.baseline_tag,args.apk,args.plan,args.approved_plan_sha,args.work)
    elif args.command=='before-install':
        result=before_install(args.serial,args.baseline_tag,args.apk,args.work,args.review,
            args.review_sha,args.candidate_sha,args.source_sha,args.output)
    elif args.command=='post':
        result=capture_post(args.serial,args.work,args.baseline_tag,args.apk,args.output)
    else:
        result=validate_transaction(args.work,args.before_db,args.after_db,args.restart_db)
    print(p.canonical(result))

if __name__=='__main__':
    cli()
