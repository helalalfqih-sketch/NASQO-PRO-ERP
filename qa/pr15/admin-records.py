"""Read only the isolated emulator's administrative records and protected tables."""
import hashlib
import json
import sqlite3
import subprocess
import tempfile
from pathlib import Path

package = 'com.indexesstore.nasqo_pro_erp'
assert subprocess.check_output(['adb', 'get-serialno']).decode().strip().startswith('emulator-')
name = 'nasqo_pro_erp.db'
with tempfile.TemporaryDirectory() as directory:
    root = Path(directory)
    names = subprocess.check_output(['adb','shell','run-as',package,'ls','databases']).decode().split()
    assert name in names
    for file in (name, name+'-wal', name+'-journal'):
        if file in names:
            (root/file).write_bytes(subprocess.check_output(['adb','exec-out','run-as',package,'cat','databases/'+file]))
    with sqlite3.connect(root/name) as db:
        employees = dict(db.execute("SELECT stateKey,payloadJson FROM erp_state WHERE stateKey LIKE 'erp-record:employees:%'"))
        protected={}
        counts = {}
        for table in ('accounts','warehouses','inventory_items','ledger_entries','invoice_lines','journal_entries','journal_lines','stock_movements','stock_posting_documents','stock_posting_lines'):
            rows=list(db.execute('SELECT * FROM '+table+' ORDER BY rowid'))
            counts[table] = len(rows)
            protected[table]=hashlib.sha256(json.dumps(rows,sort_keys=True,default=str).encode()).hexdigest()
        invoice = 'qa-admin-protected-purchase'
        purchase = db.execute("""
            SELECT e.amount, l.quantity, l.unit_price_minor, i.quantity, p.after_value,
                   (SELECT sum(debit_minor) FROM journal_lines WHERE journal_id=e.id),
                   (SELECT sum(credit_minor) FROM journal_lines WHERE journal_id=e.id)
            FROM ledger_entries e
            JOIN invoice_lines l ON l.ledger_id=e.id
            JOIN inventory_items i ON i.id=l.item_id
            JOIN stock_posting_lines p ON p.document_id=e.id AND p.item_id=i.id
            WHERE e.id=?""", (invoice,)).fetchall()
        assert len(purchase) == 1
        fields = ('amount', 'units', 'unitPriceMinor', 'stockQuantity', 'inventoryValueMinor', 'debitMinor', 'creditMinor')
        assert db.execute('PRAGMA integrity_check').fetchone()==('ok',)
        assert not db.execute('PRAGMA foreign_key_check').fetchall()
        print(json.dumps({'employees':{k:json.loads(v) for k,v in employees.items()},'protected':protected,
                          'tableCounts':counts, 'purchase':dict(zip(fields, purchase[0]))}))
