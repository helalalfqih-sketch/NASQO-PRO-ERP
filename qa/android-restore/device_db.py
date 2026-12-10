"""Inspect the disposable emulator's stopped database and derive backup inputs."""
import hashlib
import json
import re
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

PACKAGE = 'com.indexesstore.nasqo_pro_erp'
NAME = 'nasqo_pro_erp.db'
OUT = Path('home-android-evidence')


def command(*args):
    return subprocess.check_output(args, timeout=40)


def quote(name):
    return '"' + name.replace('"', '""') + '"'


def canonical(db):
    assert db.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
    assert not db.execute('PRAGMA foreign_key_check').fetchall()
    schema = list(db.execute('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name'))
    tables = {}
    for (name,) in db.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"):
        result = db.execute('SELECT * FROM ' + quote(name))
        columns = [col[0] for col in result.description]
        rows = [list(row) for row in result]
        tables[name] = {'columns': columns, 'rows': sorted(rows, key=lambda row: json.dumps(row, ensure_ascii=False))}
    return {'schema': schema, 'version': db.execute('PRAGMA user_version').fetchone()[0], 'tables': tables}


def fixtures(db, baseline):
    # The actual export contract lists the native payload tables, including the archive.
    source = Path('flutter_app/lib/services/local_backup_restore.dart').read_text()
    def constants(name):
        match = re.search(r'static const ' + name + r'=\[(.*?)\];', source, re.S)
        assert match
        return re.findall(r"'([a-z_]+)'", match[1])
    tables = constants('tables') + constants('legacyOperationalTables')
    assert len(tables) == len(set(tables)) and set(tables) <= set(baseline['tables'])
    for label, rate in [('zero', 0), ('negative', -1), ('small', 0.00001)]:
        physical = OUT / f'qa-{label}.sqlite'
        with sqlite3.connect(physical) as copy:
            db.backup(copy)
            cur = copy.execute("UPDATE ledger_entries SET exchangeRate=? WHERE id='home-qa-debit'", [rate])
            assert cur.rowcount == 1
            copy.commit()
            copy.execute('PRAGMA journal_mode=DELETE')
            payload = {'schemaVersion': baseline['version'], 'tables': {}}
            copy.row_factory = sqlite3.Row
            for name in tables:
                payload['tables'][name] = [dict(row) for row in copy.execute('SELECT * FROM ' + quote(name))]
        body = json.dumps(payload, ensure_ascii=False, separators=(',', ':'))
        (OUT / f'qa-{label}.back').write_text(json.dumps({'format': 'nasqo-android-backup-v1',
            'sha256': hashlib.sha256(body.encode()).hexdigest(), 'payload': body}, ensure_ascii=False))
    if command('adb', 'shell', 'getprop', 'ro.build.version.sdk').strip() == b'30':
        # Present just the current native input to Android 11's search provider.
        return
    for file in sorted(OUT.glob('qa-*')):
        command('adb', 'push', str(file), '/sdcard/Download/' + file.name)
        command('adb', 'shell', 'am', 'broadcast', '-a', 'android.intent.action.MEDIA_SCANNER_SCAN_FILE',
                '-d', 'file:///sdcard/Download/' + file.name)


def compare(baseline, current, label):
    for obj in (baseline, current):
        table = obj['tables']['erp_state']
        assert table['columns'] == ['stateKey', 'payloadJson', 'updatedAt']
        rows = [r for r in table['rows'] if r[0] == 'hybridUiPreferences']
        assert len(rows) == 1 and isinstance(rows[0][2], str)
        # Loading the WebView renews this timestamp. Preserve the underlying
        # settings and all original snapshots and compare every other cell.
        rows[0][2] = '<WebView reload time>'
    changed = [key for key in baseline['tables'] if baseline['tables'][key] != current['tables'].get(key)]
    assert current == baseline, f'{label}: changed SQLite tables {changed}'


label = sys.argv[1]
assert re.fullmatch(r'emulator-\d+', command('adb', 'get-serialno').decode().strip())
command('adb', 'shell', 'am', 'force-stop', PACKAGE)
with tempfile.TemporaryDirectory() as tmp:
    path = Path(tmp) / NAME
    files = command('adb', 'shell', 'run-as', PACKAGE, 'ls', 'databases').decode().split()
    assert NAME in files
    for fn in [NAME, NAME + '-wal', NAME + '-shm']:
        if fn in files:
            (path.parent / fn).write_bytes(command('adb', 'exec-out', 'run-as', PACKAGE, 'cat', 'databases/' + fn))
    with sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True) as db:
        result = canonical(db)
        (OUT / ('state-' + label + '.json')).write_text(json.dumps(result, ensure_ascii=False))
        if label == 'seed':
            fixtures(db, result)
        elif label != 'destination':
            compare(json.loads((OUT / 'state-destination.json').read_text()), json.loads(json.dumps(result)), label)
