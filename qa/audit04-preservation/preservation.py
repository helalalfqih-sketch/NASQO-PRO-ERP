#!/usr/bin/env python3
"""Read-only synthetic preservation prerequisites, NOT a signed-upgrade gate.

No installation, signing, database seeding/replacement or protected-device
access is performed. The Android owner must first create a synthetic fixture
through supported application operations on an already authorized emulator.
Original release_gates and all original acceptance assertions remain mandatory.
"""
from __future__ import annotations
import argparse
import base64
import hashlib
import json
import math
from pathlib import Path
import re
import sqlite3
import subprocess

PACKAGE = 'com.indexesstore.nasqo_pro_erp'
DB_PATH = f'/data/user/0/{PACKAGE}/databases/nasqo_pro_erp.db'


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)


def sha(value):
    return hashlib.sha256(canonical(value).encode('utf-8')).hexdigest()


def cell(value):
    if value is None: return ['null']
    if isinstance(value, int): return ['integer', str(value)]
    if isinstance(value, float):
        if not math.isfinite(value): raise ValueError('Non-finite historical SQLite value')
        return ['real', value.hex()]
    if isinstance(value, str): return ['text', value]
    if isinstance(value, bytes): return ['blob', base64.b64encode(value).decode('ascii')]
    raise ValueError('Unsupported SQLite storage type')


def quote(name):
    return '"' + name.replace('"', '""') + '"'


def snapshot(path: Path, max_rows: int = 100000):
    path = Path(path).resolve(strict=True)
    if not path.is_file(): raise ValueError('Database is not a regular file')
    if type(max_rows) is not int or not 1 <= max_rows <= 100000:
        raise ValueError('Invalid internal snapshot row limit')
    conn = sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)
    try:
        conn.execute('PRAGMA query_only=ON')
        conn.execute('BEGIN')  # one read snapshot across all protected tables
        if conn.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
            raise ValueError('SQLite integrity check failed')
        if conn.execute('PRAGMA foreign_key_check').fetchall():
            raise ValueError('SQLite foreign-key violations')
        tables = {}
        names = conn.execute("SELECT name FROM sqlite_master WHERE type='table' "
                             "AND (name NOT LIKE 'sqlite_%' OR name='sqlite_sequence') ORDER BY name").fetchall()
        for (name,) in names:
            info = conn.execute('PRAGMA table_info(' + quote(name) + ')').fetchall()
            columns = [c[1] for c in info]
            cursor = conn.execute('SELECT * FROM ' + quote(name))
            data = []
            for row in cursor:
                if len(data) >= max_rows: raise ValueError('Snapshot row limit exceeded: ' + name)
                data.append([cell(v) for v in row])
            data.sort(key=canonical)
            tables[name] = {'columns':columns, 'rows':data, 'count':len(data),
                            'sha256':sha([columns,data])}
        if not tables: raise ValueError('Empty schema is not preservation evidence')
        return {'schema':'nasqo.synthetic-preservation.snapshot.v1',
                'schema_version':conn.execute('PRAGMA user_version').fetchone()[0],
                'integrity':'ok','foreign_key_errors':0,'tables':tables}
    finally:
        conn.close()


def _validate_manifest(manifest):
    if manifest.get('schema') != 'nasqo.synthetic-preservation.snapshot.v1':
        raise ValueError('Unsupported snapshot schema')
    if type(manifest.get('schema_version')) is not int or manifest['schema_version'] < 0:
        raise ValueError('Invalid schema version')
    if manifest.get('integrity') != 'ok' or manifest.get('foreign_key_errors') != 0:
        raise ValueError('Snapshot failed integrity checks')
    if not isinstance(manifest.get('tables'),dict) or not manifest['tables']:
        raise ValueError('Missing protected tables')
    for name, table in manifest['tables'].items():
        cols, rows = table['columns'], table['rows']
        if len(cols) != len(set(cols)) or any(len(row) != len(cols) for row in rows):
            raise ValueError('Invalid snapshot columns: ' + name)
        if table['count'] != len(rows) or table['sha256'] != sha([cols,rows]):
            raise ValueError('Snapshot hash/count mismatch: ' + name)


def compare(before, after, approved_schema=None):
    """No historical row change is authorized by this comparison.

    Only named schema additions can be explicitly approved. No numeric
    normalization, ignored tables, volatile-field exemptions or dropped fields.
    New post-upgrade financial effects must use the original DATA-03 oracle.
    """
    _validate_manifest(before)
    _validate_manifest(after)
    if after['schema_version'] < before['schema_version']:
        raise ValueError('Database schema version decreased')
    approved_schema = approved_schema or {}
    if set(approved_schema) - {'new_tables','new_columns'}:
        raise ValueError('Unknown schema approval key')
    old, new = before['tables'], after['tables']
    if set(old) - set(new): raise ValueError('Protected table removed')
    if set(new) - set(old) - set(approved_schema.get('new_tables', [])):
        raise ValueError('Unapproved new schema table')
    for name, table in old.items():
        columns = table['columns']
        next_table = new[name]
        if set(columns) - set(next_table['columns']):
            raise ValueError('Protected schema column removed: ' + name)
        extra = set(next_table['columns']) - set(columns)
        if extra - set(approved_schema.get('new_columns', {}).get(name, [])):
            raise ValueError('Unapproved schema columns: ' + name)
        indices = [next_table['columns'].index(c) for c in columns]
        projected = sorted([[r[i] for i in indices] for r in next_table['rows']], key=canonical)
        if projected != table['rows']:
            raise ValueError('Protected rows changed: ' + name)
    return {'result':'PASS','protected_tables':len(old),'protected_record_changes':0,
            'before_manifest_sha256':sha(before),'after_manifest_sha256':sha(after),
            'schema_version_before':before['schema_version'],'schema_version_after':after['schema_version'],
            'signed_upgrade_acceptance':'NOT_ESTABLISHED',
            'post_upgrade_transaction_acceptance':'NOT_EVALUATED_USE_ORIGINAL_DATA03_ORACLE'}


def verify_identity(before, after):
    for field in ('package','uid','database_identity','device'):
        if field not in before or field not in after or before[field] != after[field]:
            raise ValueError('Installed identity continuity failed: '+field)
    if before['package'] != PACKAGE or type(before['uid']) is not int or before['uid'] < 1:
        raise ValueError('Invalid package/UID identity')
    if not re.fullmatch(r'emulator-[0-9]+',before['device']):
        raise ValueError('Not an isolated emulator')
    matched=re.fullmatch(r'[0-9]+:[0-9]+:([0-9]+)',before['database_identity'])
    if not matched or int(matched[1]) != before['uid']:
        raise ValueError('Database owner differs from application UID')
    return True


def replacement_commands(script):
    """Audit source only. Does not execute or edit the legacy shared harness."""
    patterns=(r'\badb\s+push\s',r'\badb\s+shell\s+(?:cp|mv|rm|chown|chmod|restorecon)\s',
              r'\badb\s+shell\s+pm\s+clear\s',r'\badb\s+uninstall\s')
    return [line.strip() for line in script.splitlines() if any(re.search(p,line) for p in patterns)]


class OptionalFileMissing(RuntimeError): pass


def _run(args):
    completed=subprocess.run(args,check=False,text=True,capture_output=True,timeout=45)
    if completed.returncode:
        if args[3:6] == ['shell','test','-f'] and completed.returncode == 1:
            raise OptionalFileMissing('Optional sidecar absent')
        raise RuntimeError('Read-only capture command failed; no privilege escalation: '+repr(args))
    return completed.stdout


def capture(serial, out:Path, seed, *, approved=False, runner=_run):
    if approved is not True or not isinstance(serial,str) or not re.fullmatch(r'emulator-[0-9]+',serial):
        raise ValueError('Explicit authorized synthetic emulator required')
    if not isinstance(seed,dict) or seed.get('synthetic') is not True or seed.get('database_replaced') is not False \
       or seed.get('method') != 'supported-app-operations' or not seed.get('operations'):
        raise ValueError('Supported in-app synthetic fixture evidence required; database replacement forbidden')
    for operation in seed['operations']:
        if not isinstance(operation,dict) or any(key not in operation for key in ('table','key_column','id','evidence')):
            raise ValueError('Every fixture operation needs a persisted key and raw evidence reference')
    out=Path(out)
    if out.exists(): raise ValueError('Evidence output already exists; do not overwrite')
    commands=[]
    def read(*parts):
        args=['adb','-s',serial,*parts]
        commands.append(args)
        return runner(args)
    if read('get-serialno').strip()!=serial or read('shell','getprop','ro.kernel.qemu').strip()!='1':
        raise ValueError('Device is not the explicitly selected emulator')
    package=read('shell','dumpsys','package',PACKAGE)
    uids=set(re.findall(r'\buserId=(\d+)\b',package))
    codes=set(re.findall(r'\bversionCode=(\d+)\b',package))
    if len(uids)!=1 or len(codes)!=1 or PACKAGE not in package:
        raise ValueError('Ambiguous installed package identity')
    read('shell','am','force-stop',PACKAGE)
    identity=read('shell','stat','-c','%d:%i:%u',DB_PATH).strip()
    measured={'package':PACKAGE,'uid':int(next(iter(uids))), 'version_code':int(next(iter(codes))),
              'database_identity':identity,'device':serial}
    verify_identity(measured,measured)
    out.mkdir(parents=True,exist_ok=False)
    try:
        def remote_digest(file):
            parts=read('shell','sha256sum',file).split()
            if len(parts)!=2 or not re.fullmatch(r'[0-9a-f]{64}',parts[0]) or parts[1]!=file:
                raise ValueError('Ambiguous remote database byte digest')
            return parts[0]
        captured={}
        absent=[]
        for suffix in ('','-wal','-shm'):
            remote=DB_PATH+suffix
            if suffix:
                try: read('shell','test','-f',remote)
                except OptionalFileMissing:
                    absent.append(remote)
                    continue
            digest=remote_digest(remote)
            local=out/('installed.db'+suffix)
            read('pull',remote,str(local))
            if hashlib.sha256(local.read_bytes()).hexdigest()!=digest:
                raise ValueError('Pulled database bytes differ from device')
            captured[remote]=digest
        for remote,digest in captured.items():
            if remote_digest(remote)!=digest:
                raise ValueError('Database bytes changed during capture')
        for remote in absent:
            try: read('shell','test','-f',remote)
            except OptionalFileMissing: continue
            raise ValueError('Database sidecar appeared during capture')
        if read('shell','stat','-c','%d:%i:%u',DB_PATH).strip()!=identity:
            raise ValueError('Installed database identity changed during capture')
        records=snapshot(out/'installed.db')
        for operation in seed['operations']:
            table=records['tables'].get(operation['table'])
            if table is None or operation['key_column'] not in table['columns']:
                raise ValueError('Fixture operation table/key missing in actual database')
            at=table['columns'].index(operation['key_column'])
            if sum(row[at]==cell(operation['id']) for row in table['rows'])!=1:
                raise ValueError('Fixture operation does not match one persisted database record')
        result={'schema':'nasqo.synthetic-preservation.capture.v1','identity':measured,
                'snapshot':records,'fixture_claim':seed,'captured_device_byte_sha256':captured,
                'seeder_provenance_independently_verified':False,
                'signer_verified':False,'signed_upgrade_acceptance':'NOT_ESTABLISHED'}
        (out/'package.txt').write_text(package,encoding='utf-8')
        (out/'capture.json').write_text(canonical(result)+'\n',encoding='utf-8')
        return result
    finally:
        (out/'commands.json').write_text(canonical(commands)+'\n',encoding='utf-8')
        checksums=[]
        for file in sorted(out.iterdir()):
            if file.is_file() and file.name!='SHA256SUMS':
                checksums.append(hashlib.sha256(file.read_bytes()).hexdigest()+'  '+file.name)
        (out/'SHA256SUMS').write_text('\n'.join(checksums)+'\n')


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    subs=parser.add_subparsers(dest='command',required=True)
    s=subs.add_parser('snapshot'); s.add_argument('database',type=Path); s.add_argument('output',type=Path)
    c=subs.add_parser('compare'); c.add_argument('before',type=Path); c.add_argument('after',type=Path)
    c.add_argument('--approved-schema',type=Path)
    a=subs.add_parser('capture'); a.add_argument('--serial',required=True); a.add_argument('--output',required=True,type=Path)
    a.add_argument('--seed-evidence',required=True,type=Path); a.add_argument('--confirm-synthetic-emulator',action='store_true')
    args=parser.parse_args()
    if args.command=='snapshot':
        if args.output.exists(): raise ValueError('Do not overwrite prior evidence')
        args.output.write_text(canonical(snapshot(args.database))+'\n',encoding='utf-8')
    elif args.command=='compare':
        allowed=json.loads(args.approved_schema.read_text()) if args.approved_schema else None
        print(canonical(compare(json.loads(args.before.read_text()),json.loads(args.after.read_text()),allowed)))
    else:
        capture(args.serial,args.output,json.loads(args.seed_evidence.read_text()),approved=args.confirm_synthetic_emulator)
        print('Read-only capture complete; independent fixture/artifact provenance and signed acceptance NOT established.')

if __name__=='__main__':
    try: main()
    except (ValueError,FileNotFoundError,sqlite3.DatabaseError,RuntimeError) as error:
        raise SystemExit('NOT_ACCEPTED: '+str(error))
