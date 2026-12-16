"""Verify a synthetic emulator SQLite capture and the destination safety file."""
import hashlib
import json
import sqlite3
import sys
from pathlib import Path

stage, source = sys.argv[1:]
expected = {'source': 2500, 'safety': 2600, 'restored': 2500}[stage]
empty = ['ledger_entries', 'journal_entries', 'journal_lines', 'invoice_lines',
         'stock_movements', 'stock_posting_documents', 'stock_posting_lines']
if stage == 'safety':
    envelope = json.loads(Path(source).read_bytes())
    assert envelope['sha256'] == hashlib.sha256(envelope['payload'].encode()).hexdigest()
    data = json.loads(envelope['payload'])['tables']
    items, settings = data['inventory_items'], data['inventory_unit_settings']
    for table in empty:
        assert data[table] == [], table
else:
    # Copy the complete view including WAL without altering any original file.
    with sqlite3.connect('file:' + source + '/nasqo_pro_erp.db?mode=ro', uri=True) as db:
        assert db.execute('pragma integrity_check').fetchall() == [('ok',)]
        assert not db.execute('pragma foreign_key_check').fetchall()
        db.row_factory = sqlite3.Row
        items = db.execute('SELECT * FROM inventory_items').fetchall()
        settings = db.execute('SELECT * FROM inventory_unit_settings').fetchall()
        for table in empty:
            assert not db.execute('SELECT 1 FROM ' + table + ' LIMIT 1').fetchall(), table
        if stage == 'source':
            with sqlite3.connect('qa-small.sqlite') as exported:
                db.backup(exported)
assert len(items) == len(settings) == 1
item, row = items[0], settings[0]
assert item['id'] == row['item_id']
assert item['quantity'] == item['avgCost'] == 0
units = json.loads(row['settings_json'])
assert units['defaultPurchasePrice'] == expected and units['sellingPrice'] == 3500, units
assert units['currencyCode'] == 'ريال'
result = dict(id=item['id'], purchase=units['defaultPurchasePrice'], sale=units['sellingPrice'],
              currency=units['currencyCode'], quantity=item['quantity'], cost=item['avgCost'], empty=empty)
evidence = Path('device-evidence')
if stage == 'restored':
    assert result == json.loads((evidence / 'source.json').read_text())
(evidence / (stage + '.json')).write_text(json.dumps(result, ensure_ascii=False))
print(stage, result)
