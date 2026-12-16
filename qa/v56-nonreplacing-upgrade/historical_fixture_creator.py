#!/usr/bin/env python3
"""Execute reviewed supported UI steps on an already installed isolated baseline.
No install, root, DB writes, permission changes or arbitrary shell command input.
Actual SQLite row deltas, XML/screenshots and raw byte hashes back each receipt.
Incomplete/rejected fixtures are never presented as full historical acceptance.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'qa/audit04-preservation'))
import preservation as p
import prepare_existing_upgrade as prep

def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()

def require(condition, message):
    if not condition:
        raise ValueError(message)

def write(path, value):
    prep.write_new(path, value)

def adb(serial, *args):
    require(re.fullmatch(r'emulator-[0-9]+', serial), 'Explicit isolated emulator required')
    return subprocess.run(['adb','-s',serial,*args], check=True,
                          capture_output=True, timeout=45).stdout

def read_device(serial, dest, initial):
    """Capture only; existing emulator must already permit read-only access."""
    dest.mkdir(parents=True, exist_ok=False)
    adb(serial,'shell','am','force-stop',p.PACKAGE)
    first=prep.installed_identity(serial,approved=True)
    p.verify_identity(initial,first)
    require(first['version_code']==initial['version_code'],'Baseline version changed')
    files={}
    for suffix in ('','-wal','-shm'):
        remote=p.DB_PATH+suffix
        if suffix:
            try:
                p._run(['adb','-s',serial,'shell','test','-f',remote])
            except p.OptionalFileMissing:
                continue
        checksum=adb(serial,'shell','sha256sum',remote).decode().split()
        require(len(checksum)==2 and checksum[1]==remote and
                re.fullmatch(r'[0-9a-f]{64}',checksum[0]),'Invalid remote byte hash')
        local=dest/('installed.db'+suffix)
        adb(serial,'pull',remote,str(local))
        require(digest(local)==checksum[0],'Pulled bytes changed')
        files[remote]=checksum[0]
    for remote, sha in files.items():
        require(adb(serial,'shell','sha256sum',remote).decode().split()==[sha,remote],
                'Database bytes changed during capture')
    for suffix in ('-wal','-shm'):
        remote=p.DB_PATH+suffix
        if remote not in files:
            try:
                p._run(['adb','-s',serial,'shell','test','-f',remote])
            except p.OptionalFileMissing:
                continue
            raise ValueError('Database sidecar appeared during capture')
    p.verify_identity(first,prep.installed_identity(serial,approved=True))
    snapshot=p.snapshot(dest/'installed.db')
    write(dest/'capture.json',{'identity':first,'sha256':files,'snapshot':snapshot})
    return snapshot

def match_rows(snapshot, table, selector):
    t=snapshot['tables'].get(table)
    require(t is not None,'Missing protected table '+table)
    require(isinstance(selector,dict) and bool(selector),'Nonempty row selector required')
    require(set(selector)<=set(t['columns']),'Unknown selector field')
    return [dict(zip(t['columns'],r)) for r in t['rows']
            if all(r[t['columns'].index(k)]==p.cell(v) for k,v in selector.items())]

def actual_delta(before,after,spec):
    table,key=spec['table'],spec['key_column']
    mode=spec.get('mode','insert')
    require(mode in ('insert','update'),'Unsupported record transition')
    expected=spec['match']
    old=match_rows(before,table,expected)
    new=match_rows(after,table,expected)
    require(len(new)==1,'Expected exactly one actual persisted matching row')
    row=new[0]
    require(key in row and row[key][0] in ('integer','text'),'Invalid actual persisted key')
    actual_id=int(row[key][1]) if row[key][0]=='integer' else row[key][1]
    old_by_id=match_rows(before,table,{key:actual_id})
    require(len(match_rows(after,table,{key:actual_id}))==1,'Ambiguous persisted identity')
    if mode=='insert':
        require(not old and not old_by_id,'Record already existed before operation')
    else:
        require(len(old_by_id)==1 and old_by_id[0]!=row,'No observed persisted update')
    return {'table':table,'key_column':key,'id':actual_id,'actual_row':row,
            'before_row':old_by_id[0] if old_by_id else None}

def ui_dump(serial, dest):
    for _ in range(8):
        try:
            adb(serial,'shell','uiautomator','dump','/sdcard/nasqo-v56-ui.xml')
            data=adb(serial,'shell','cat','/sdcard/nasqo-v56-ui.xml')
            tree=ET.fromstring(data)
            require(tree.tag=='hierarchy','Invalid Android accessibility tree')
            require(any(n.get('package')==p.PACKAGE for n in tree.iter('node')),
                    'NASQO is not visible')
            dest.write_bytes(data)
            return tree
        except (ValueError, ET.ParseError, subprocess.SubprocessError):
            time.sleep(1)
    raise RuntimeError('No valid active app accessibility tree')

def find_node(tree,label,field=False):
    found=[]
    for n in tree.iter('node'):
        if n.get('package')!=p.PACKAGE or n.get('enabled')!='true':
            continue
        if label not in {n.get('text'),n.get('content-desc'),n.get('hint')}:
            continue
        if (n.get('class')=='android.widget.EditText')!=field:
            continue
        coords=re.fullmatch(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]',n.get('bounds',''))
        if coords is None: continue
        x1,y1,x2,y2=map(int,coords.groups())
        if x1<x2 and y1<y2:
            found.append(((x1+x2)//2,(y1+y2)//2))
    require(len(set(found))==1,'Missing or ambiguous visible control: '+label)
    return found[0]

def execute_ui(serial,steps,folder):
    require(isinstance(steps,list) and 1<=len(steps)<=80,'Invalid UI operation sequence')
    for n,step in enumerate(steps):
        op=step.get('action')
        require(op in ('tap','fill','wait','back','scroll'),'Unsupported UI operation')
        tree=ui_dump(serial,folder/f'{n:02d}-before.xml')
        if op in ('tap','fill'):
            label=step['label']
            require(isinstance(label,str) and 0<len(label)<=200,'Invalid UI label')
            x,y=find_node(tree,label,op=='fill')
            adb(serial,'shell','input','tap',str(x),str(y))
            if op=='fill':
                value=step['value']
                require(isinstance(value,str) and re.fullmatch(r'[A-Za-z0-9 ._-]{1,120}',value),
                        'Only bounded synthetic text is supported')
                adb(serial,'shell','input','keyevent','KEYCODE_MOVE_END')
                adb(serial,'shell','input','keyevent',*(['KEYCODE_DEL']*120))
                adb(serial,'shell','input','text',value.replace(' ','%s'))
        elif op=='wait':
            for _ in range(12):
                if any(step['label'] in (n.get('text'),n.get('content-desc'),n.get('hint'))
                       for n in tree.iter('node') if n.get('package')==p.PACKAGE):
                    break
                time.sleep(1)
                tree=ui_dump(serial,folder/f'{n:02d}-wait.xml')
            else:
                raise RuntimeError('Required visible app state missing: '+step['label'])
        elif op=='back':
            adb(serial,'shell','input','keyevent','KEYCODE_BACK')
        else:
            size=adb(serial,'shell','wm','size').decode()
            dimensions=re.findall(r'(\d+)x(\d+)',size)
            require(bool(dimensions),'Unrecognized emulator dimensions')
            w,h=map(int,dimensions[-1])
            adb(serial,'shell','input','swipe',str(w//2),str(h*3//4),
                str(w//2),str(h//3),'400')
        time.sleep(.4)
        ui_dump(serial,folder/f'{n:02d}-after.xml')
        (folder/f'{n:02d}-after.png').write_bytes(adb(serial,'exec-out','screencap','-p'))

def execute(serial,tag,apk,initial_path,plan_path,approved_plan_sha,out):
    require(os.environ.get('GITHUB_ACTIONS')=='true','Isolated GitHub CI only')
    require(re.fullmatch(r'[0-9a-f]{64}',approved_plan_sha or '') and
            digest(plan_path)==approved_plan_sha,'Externally reviewed plan hash required')
    plan=prep.read_json(plan_path)
    binding=prep.baseline_binding(tag,apk)
    initial=prep.read_json(initial_path)
    require(initial['baseline']==binding,'Initial record not bound to baseline APK bytes')
    require(plan.get('baseline_tag')==tag and plan.get('baseline_apk_sha256')==binding['apk_sha256'],
            'Plan must bind exact approved baseline')
    require(plan.get('scope')=='synthetic-app-ui-only','Unapproved plan scope')
    require(plan.get('baseline_source_sha') in {v['source'] for v in
            prep.read_json(Path(__file__).with_name('baseline-capabilities.json'))['baselines']
            if v['code']==binding['version_code']},'Plan source identity mismatch')
    p.verify_identity(initial['identity'],prep.installed_identity(serial,approved=True))
    oracle=runpy.run_path(str(prep.VERIFIER))
    required=set(oracle['REQUIRED_V10_TABLES'])
    require(len(required)==26,'Original oracle contract changed')
    operations=plan.get('operations')
    require(isinstance(operations,list) and 1<=len(operations)<=40,'No reviewed operations')
    for op in operations:
        require(isinstance(op.get('name'),str) and op['name'] and op.get('records'),
                'Operation name and persisted records required')
        require(all(r.get('table') in required for r in op['records']),'Unknown protected table')
    out.mkdir(parents=True,exist_ok=False)
    before=read_device(serial,out/'initial-db',initial['identity'])
    require(required<=set(before['tables']),'Original 26-table schema is absent')
    for t in ('ledger_entries','journal_entries','stock_movements','invoice_lines'):
        require(not before['tables'][t]['rows'],'Fixture requires a fresh synthetic history')
    receipts=[]
    for idx,op in enumerate(operations):
        folder=out/f'op-{idx:02d}'
        folder.mkdir()
        adb(serial,'shell','am','start','-W','-n',p.PACKAGE+'/.MainActivity')
        execute_ui(serial,op['steps'],folder)
        after=read_device(serial,folder/'after-db',initial['identity'])
        for spec in op['records']:
            delta=actual_delta(before,after,spec)
            name=folder/f'actual-{len(receipts):03d}.json'
            ui_hashes={str(f.relative_to(out)):digest(f) for f in sorted(folder.glob('*.xml'))}
            write(name,{'baseline':binding,'initial_database_identity':initial['identity'],
                        'operation_name':op['name'],'delta':delta,'ui_sha256':ui_hashes,
                        'before_snapshot_sha256':p.sha(before),'after_snapshot_sha256':p.sha(after)})
            receipts.append({'operation_name':op['name'],'table':delta['table'],
                             'key_column':delta['key_column'],'id':delta['id'],
                             'evidence':str(name.relative_to(out)),'evidence_sha256':digest(name),
                             'baseline_identity':binding,'original_database_identity':initial['identity']['database_identity']})
        before=after
    receipt={'schema':'nasqo.synthetic-ui-fixture.v1','synthetic':True,'database_replaced':False,
             'method':'supported-app-operations','baseline_tag':tag,
             'initial_identity_sha256':digest(initial_path),'approved_plan_sha256':approved_plan_sha,
             'operations':receipts,'fixture_contract':'UNVERIFIED_UNTIL_ORIGINAL_ORACLE_AND_INDEPENDENT_REVIEW'}
    write(out/'fixture-receipt.json',receipt)
    return receipt

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    for key in ('serial','baseline-tag','approved-plan-sha'):ap.add_argument('--'+key,required=True)
    for key in ('apk','initial','plan','output'):ap.add_argument('--'+key,type=Path,required=True)
    args=ap.parse_args()
    result=execute(args.serial,args.baseline_tag,args.apk,args.initial,args.plan,
                   args.approved_plan_sha,args.output)
    print(p.canonical(result))

if __name__=='__main__':
    main()
