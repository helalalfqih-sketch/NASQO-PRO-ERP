"""Verify protected destination and restored on-disk records against the accepted inputs."""
import hashlib
import json
import re
import sqlite3
import subprocess
import sys
from pathlib import Path

out = Path('home-android-evidence')
fmt = sys.argv[1]
assert fmt in ('back', 'sqlite')
name = 'qa-small.' + fmt


def envelope(data):
    wrapper = json.loads(data)
    payload = wrapper['payload'].encode()
    assert wrapper['format'] == 'nasqo-android-backup-v1'
    assert hashlib.sha256(payload).hexdigest() == wrapper['sha256']
    return json.loads(payload)['tables']


def snapshot(name):
    current = json.loads((out / ('state-' + name + '.json')).read_text())
    assert len(current['tables']) == 27
    return {
        t: [dict(zip(data['columns'], row, strict=True)) for row in data['rows']]
        for t, data in current['tables'].items()
    }


def sorted_rows(rows):
    return sorted(json.dumps(row, sort_keys=True, ensure_ascii=False) for row in rows)


def marker(rows):
    return [x for x in rows['accounts'] if x['name'] == 'QA destination only ' + fmt]


def ledger(rows):
    return next(x for x in rows['ledger_entries'] if x['id'] == 'home-qa-debit')


# Compare each exported domain except runtime settings, which the preparation
# service actively initializes. The full raw snapshots are kept for review.
source = envelope((out / 'qa-small.back').read_bytes())
checked = [table for table in source if table != 'erp_state']
assert {'ledger_entries','invoice_lines','journal_entries','journal_lines','accounts','sync_outbox'} <= set(checked)
with sqlite3.connect((out / 'qa-small.sqlite').resolve().as_uri() + '?mode=ro', uri=True) as original:
    original.row_factory = sqlite3.Row
    assert original.execute('PRAGMA integrity_check').fetchone()[0] == 'ok'
    assert not original.execute('PRAGMA foreign_key_check').fetchall()
    for table in checked:
        assert re.fullmatch('[a-z_]+', table)
        rows = [dict(row) for row in original.execute('SELECT * FROM "' + table + '"')]
        assert sorted_rows(rows) == sorted_rows(source[table]), table

prior, restored = snapshot('before'), snapshot('after')
safety = envelope((out / 'protected-destination.back').read_bytes())
assert len(marker(prior)) == 1 and marker(prior) == marker(safety)
assert not marker(source) and not marker(restored)
assert ledger(prior)['exchangeRate'] == 1
assert ledger(source)['exchangeRate'] == ledger(restored)['exchangeRate'] == 0.00001
assert ledger(prior)['accountId'] != ledger(restored)['accountId']
assert ledger(source)['amount'] == ledger(restored)['amount'] == 320
for table in checked:
    assert sorted_rows(prior[table]) == sorted_rows(safety[table]), 'safety: ' + table
    assert sorted_rows(restored[table]) == sorted_rows(source[table]), 'restored: ' + table
lines = restored['journal_lines']
amounts = {k:sum(row[k] for row in lines) for k in ['debit_minor','credit_minor']}
assert amounts == {'debit_minor':44000, 'credit_minor':44000}
(out / 'cold-comparison.json').write_text(json.dumps({
    'format':fmt,'sourceAccount':ledger(source)['accountId'],
    'markerBefore':marker(prior)[0]['id'], 'markerAfter':None,
    'ledgerRate':ledger(restored)['exchangeRate'], 'journal':amounts,
    'comparedSourceAndSafetyTables':sorted(checked),'rawSnapshotTables':27,
    'integrity':'ok','foreignKeyViolations':0
},indent=2))
