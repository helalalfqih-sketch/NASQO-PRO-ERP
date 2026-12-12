"""Read persisted proof from one fresh offline GitHub emulator. No app writes."""
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile


def adb(*args):
    return subprocess.check_output(["adb", *args], timeout=20)


def snapshot(db):
    integrity = db.execute("PRAGMA integrity_check").fetchall()
    fk = db.execute("PRAGMA foreign_key_check").fetchall()
    assert integrity == [("ok",)] and not fk, (integrity, fk)
    assert db.execute("PRAGMA user_version").fetchone()[0] == 11
    assert db.execute("SELECT sku FROM inventory_items").fetchall() == [("QA-TRADE",)]
    hashes = {}
    for table, in db.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"):
        query = 'SELECT * FROM "' + table.replace('"', '""') + '"'
        if table == "erp_state":
            # Appearance can autosave on navigation. Compare everything else,
            # including the number reservations and the posting map.
            query += " WHERE stateKey != 'hybridUiPreferences'"
        values = sorted(json.dumps(row, default=str) for row in db.execute(query))
        hashes[table] = hashlib.sha256(json.dumps(values).encode()).hexdigest()
    docs = {}
    for d, number, kind, direction, payment, status, amount, currency, party, day, rate in db.execute(
        "SELECT id,entryNumber,kind,direction,payment,postingStatus,amount,currency,accountId,entryDate,exchangeRate "
        "FROM ledger_entries ORDER BY entryNumber"
    ):
        assert status == "posted" and currency == "sar" and rate == 1, (d, status, currency, rate)
        legs = db.execute("SELECT account_id,debit_minor,credit_minor FROM journal_lines "
                          "WHERE journal_id=? ORDER BY id", (d,)).fetchall()
        assert legs and sum(x[1] for x in legs) == sum(x[2] for x in legs) > 0, (d, legs)
        assert db.execute("SELECT currency FROM journal_entries WHERE id=?", (d,)).fetchall() == [("sar",)]
        docs[d] = dict(number=number, kind=kind, direction=direction, payment=payment, amount=amount,
                       account=party, day=day, legs=legs)
    assert len(docs) == db.execute("SELECT COUNT(*) FROM journal_entries").fetchone()[0]
    stock = {}
    for d, item, before, after, opening, closing, line, delta, operation, qty, price, original in db.execute("""
        SELECT p.document_id,p.item_id,p.before_quantity,p.after_quantity,p.before_value,p.after_value,
               p.line_json,m.quantity_delta,m.operation_id,i.quantity,i.unit_price_minor,h.return_original_id
        FROM stock_posting_lines p
        JOIN stock_posting_documents h ON h.id=p.document_id
        JOIN stock_movements m ON m.id=p.id AND m.item_id=p.item_id
        JOIN invoice_lines i ON i.id=p.id AND i.ledger_id=p.document_id AND i.item_id=p.item_id
    """):
        assert d not in stock and before + delta == after and abs(delta) == qty
        data = json.loads(line)
        stock[d] = dict(item=item, before=before, after=after, opening=opening, closing=closing,
                        cost=data["cost_minor"], price=price, discount=data["discount_minor"],
                        delta=delta, operation=operation, original=original)
    for table in ["stock_posting_documents", "stock_movements", "invoice_lines", "stock_posting_lines"]:
        assert db.execute("SELECT COUNT(*) FROM " + table).fetchone()[0] == len(stock), table
    item, qty, cost = db.execute("SELECT id,quantity,avgCost FROM inventory_items").fetchone()
    keys = list(db.execute("SELECT operation_id FROM bridge_idempotency_keys "
                           "WHERE operation_id LIKE 'trading:%' ORDER BY 1"))
    queued = list(db.execute("SELECT operation_id FROM sync_outbox WHERE operation_id LIKE 'trading:%' ORDER BY 1"))
    assert keys == queued == sorted(("trading:" + d,) for d in docs)
    state = dict(db.execute("SELECT stateKey,payloadJson FROM erp_state"))
    roles = json.loads(state["invoice_posting_roles_v1"])["sar"]
    cashboxes = {k.split(":", 1)[1]: json.loads(v) for k, v in state.items() if k.startswith("posted_cashbox:")}
    return dict(tables=hashes, docs=docs, stock=stock, roles=roles, cashboxes=cashboxes,
                operationCount=len(keys), item=item, quantity=qty, avgCost=cost, integrity="ok", foreignKeys=fk)


if __name__ == "__main__":
    package = "com.indexesstore.nasqo_pro_erp"
    assert os.getenv("GITHUB_ACTIONS") == "true" and adb("get-serialno").strip().startswith(b"emulator-")
    name = "nasqo_pro_erp.db"
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        names = adb("shell", "run-as", package, "ls", "databases").decode().split()
        assert name in names
        for file in (name, name + "-wal", name + "-journal"):
            if file in names:
                (root / file).write_bytes(adb("exec-out", "run-as", package, "cat", "databases/" + file))
        with sqlite3.connect(root / name) as database:
            print(json.dumps(snapshot(database)))
