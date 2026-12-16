"""Independently reconcile Android live and safety copies of a posted fixture."""
from pathlib import Path
import hashlib
import json
import sqlite3
import sys

stage, source = sys.argv[1:]
assert stage in ('source', 'restored', 'safety')
safety = stage == 'safety'
evidence = Path('device-evidence')
tables = ['inventory_items', 'inventory_unit_settings', 'ledger_entries', 'journal_entries',
          'journal_lines', 'stock_movements', 'stock_posting_documents', 'stock_posting_lines']
if safety:
    envelope = json.loads(Path(source).read_bytes())
    assert envelope['sha256'] == hashlib.sha256(envelope['payload'].encode()).hexdigest()
    data = json.loads(envelope['payload'])['tables']
else:
    with sqlite3.connect('file:' + source + '/nasqo_pro_erp.db?mode=ro', uri=True) as db:
        assert db.execute('pragma integrity_check').fetchall() == [('ok',)]
        assert not db.execute('pragma foreign_key_check').fetchall()
        db.row_factory = sqlite3.Row
        data = {t: [dict(r) for r in db.execute('SELECT * FROM ' + t)] for t in tables}
        if stage == 'source':
            with sqlite3.connect('qa-small.sqlite') as exported:
                db.backup(exported)
item, = data['inventory_items']
row, = data['inventory_unit_settings']
assert item['id'] == row['item_id'] and item['warehouseId']
assert item['quantity'] == (89 if safety else 90) and item['avgCost'] == 2400
units = json.loads(row['settings_json'])
assert units['defaultPurchasePrice'] == (2600 if safety else 2500)
assert units['sellingPrice'] == 3500 and units['currencyCode'] == 'ريال'
events = {'qa303-buy': (240000, 24000000, [(24000000, 0), (0, 24000000)]),
          'qa303-sale': (32000, 21600000, [(3200000, 0), (0, 3200000), (2400000, 0), (0, 2400000)])}
if safety:
    events['qa303-destination'] = (3200, 21360000, [(320000, 0), (0, 320000), (240000, 0), (0, 240000)])
for table in ['ledger_entries', 'journal_entries', 'stock_posting_documents', 'stock_movements', 'stock_posting_lines']:
    assert len(data[table]) == len(events), table
assert len(data['journal_lines']) == sum(len(e[2]) for e in events.values())
journal = {}
for doc, (amount, remaining, expected) in events.items():
    entry, = [r for r in data['ledger_entries'] if r['id'] == doc]
    assert entry['amount'] == amount and entry['postingStatus'] == 'posted'
    stock, = [r for r in data['stock_posting_lines'] if r['document_id'] == doc]
    assert stock['after_value'] == remaining and stock['item_id'] == item['id']
    legs = [r for r in data['journal_lines'] if r['journal_id'] == doc]
    assert sorted((r['debit_minor'], r['credit_minor']) for r in legs) == sorted(expected)
    assert sum(r['debit_minor'] - r['credit_minor'] for r in legs) == 0
    assert any(r['account_id'] == entry['accountId'] and
               r['credit_minor' if doc == 'qa303-buy' else 'debit_minor'] == amount * 100 for r in legs)
    journal[doc] = dict(after=remaining, amount=amount, debit=sum(r['debit_minor'] for r in legs),
                        credit=sum(r['credit_minor'] for r in legs))
fingerprints = {t: hashlib.sha256(json.dumps(sorted(json.dumps(r, sort_keys=True)
                for r in data[t])).encode()).hexdigest() for t in tables}
result = dict(id=item['id'], purchase=units['defaultPurchasePrice'], sale=units['sellingPrice'],
              quantity=item['quantity'], cost=item['avgCost'], journal=journal, hashes=fingerprints)
if stage == 'restored':
    before = json.loads((evidence / 'source.json').read_text())
    assert result == before, [k for k in tables if fingerprints[k] != before['hashes'][k]]
(evidence / (stage + '.json')).write_text(json.dumps(result, ensure_ascii=False))
print(stage, journal)
