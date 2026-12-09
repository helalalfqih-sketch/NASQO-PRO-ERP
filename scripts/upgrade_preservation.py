"""Accounting-critical preservation fixtures and canonical records for schema v10."""
import hashlib
import json

BACKUP_BYTES = b"synthetic-upgrade-backup-compat\x00\xff"
OPENING_ID = "legacy-opening-" + hashlib.sha256(b"item_legacy|wh_main").hexdigest()
OPENING_MINOR = 12500
OPENING_DATE = "2026-11-23"
QA_WORKSPACE = "synthetic-upgrade-workspace"


def extended_canonical_snapshot(conn):
    queries = {
        "legacy_stock_openings": "SELECT * FROM legacy_stock_openings ORDER BY source_item_id, warehouse_id",
        "legacy_unverified_stock": "SELECT * FROM legacy_unverified_stock ORDER BY item_id",
        "backup_review_chunks": "SELECT sha, ordinal, typeof(data) AS storage_type, hex(data) AS data_hex FROM backup_review_chunks ORDER BY sha, ordinal",
        "bridge_idempotency_keys": "SELECT * FROM bridge_idempotency_keys ORDER BY workspace_id, operation_id",
        "sync_outbox": "SELECT * FROM sync_outbox ORDER BY operation_id",
        "sync_inbox": "SELECT * FROM sync_inbox ORDER BY workspace_id, operation_id",
        "sync_conflicts": "SELECT * FROM sync_conflicts ORDER BY workspace_id, operation_id",
        "sync_state": "SELECT * FROM sync_state ORDER BY workspace_id",
    }
    result = {}
    for table, sql in queries.items():
        cursor = conn.execute(sql)
        names = [column[0] for column in cursor.description]
        result[table] = [dict(zip(names, row)) for row in cursor]
    return result


def seed_additional_records(conn, source_sha):
    """Populate positive legacy stock opening and replay/backup records in synthetic DB only."""
    date = OPENING_DATE + "T12:00:00Z"
    conn.execute("INSERT INTO accounts VALUES (?,?,?,?,?,?,?,?,?,?,?)", (
        "acc_opening_1", "QA Opening Equity", "حقوق الملكية", "", 0.0, "YER", 0,
        "Synthetic stock opening offset", 0.0, "credit", 601,
    ))
    conn.executemany("INSERT INTO inventory_items VALUES (?,?,?,?,?,?,?,?)", [
        ("item_legacy", "QA Approved Opening", "حبة", 2.5, 50.0, "wh_main", 0.0, "QA-OPENING"),
        ("item_legacy_unverified", "QA Unverified Stock", "حبة", 1.0, 0.0, "wh_main", 0.0, "QA-UNVERIFIED"),
    ])
    conn.execute("INSERT INTO ledger_entries VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", (
        OPENING_ID, "acc_inv_1", "QA Inventory Asset", "opening", "افتتاح مخزون معتمد",
        "balance", "debit", OPENING_MINOR / 100, "YER", 1.0, "Synthetic counted opening", "",
        "wh_main", "QA Main Warehouse", "", 1004, 0, OPENING_DATE,
        "acc_opening_1", "QA Opening Equity", "none", "posted",
    ))
    conn.execute("INSERT INTO journal_entries VALUES (?,?,?)", (OPENING_ID, "YER", date))
    conn.executemany("INSERT INTO journal_lines VALUES (?,?,?,?,?)", [
        (OPENING_ID + ":0", OPENING_ID, "acc_inv_1", OPENING_MINOR, 0),
        (OPENING_ID + ":1", OPENING_ID, "acc_opening_1", 0, OPENING_MINOR),
    ])
    conn.execute("INSERT INTO stock_movements VALUES (?,?,?,?)", (OPENING_ID, "item_legacy", 2.5, OPENING_ID))
    conn.executemany("INSERT INTO legacy_operational_rows VALUES (?,?,?)", [
        ("inventory", item, json.dumps({"id": item, "currencyCode": "ريال", "quantityUnverified": True}, ensure_ascii=False))
        for item in ("item_legacy", "item_legacy_unverified")
    ])
    conn.execute("INSERT INTO legacy_stock_openings VALUES (?,?,?,?,?,?,?,?,?,?,?)", (
        "item_legacy", "wh_main", "item_legacy", 2.5, OPENING_MINOR, "acc_inv_1", "acc_opening_1",
        OPENING_ID, OPENING_ID, OPENING_DATE, "Synthetic counted opening",
    ))
    conn.execute("INSERT INTO legacy_unverified_stock VALUES (?)", ("item_legacy_unverified",))
    conn.executemany("INSERT INTO backup_review_chunks VALUES (?,?,?)", [
        (source_sha, 0, BACKUP_BYTES[:12]), (source_sha, 1, BACKUP_BYTES[12:]),
    ])
    payload = json.dumps({"sourceItemId": "item_legacy", "warehouseId": "wh_main", "quantity": 2.5,
                          "valueMinor": OPENING_MINOR, "inventoryAccountId": "acc_inv_1",
                          "offsetAccountId": "acc_opening_1", "entryDate": OPENING_DATE,
                          "evidence": "Synthetic counted opening"}, ensure_ascii=False, sort_keys=True)
    conn.execute("INSERT INTO sync_outbox (operation_id,workspace_id,operation_type,payload_json,created_at,acknowledged_at,server_revision) VALUES (?,?,?,?,?,?,?)",
                 (OPENING_ID, QA_WORKSPACE, "legacy.stock.opening", payload, date, None, None))
    conn.execute("INSERT INTO bridge_idempotency_keys (workspace_id,operation_id,operation_type,payload_json,result_json) VALUES (?,?,?,?,?)",
                 (QA_WORKSPACE, OPENING_ID, "legacy.stock.opening", payload, json.dumps({"id": "item_legacy"})))
    conn.execute("INSERT INTO sync_inbox VALUES (?,?)", (QA_WORKSPACE, "qa-previously-applied"))
    conn.execute("INSERT INTO sync_conflicts VALUES (?,?,?)", (QA_WORKSPACE, "qa-conflict", "Synthetic conflict"))
    conn.execute("INSERT INTO sync_state (workspace_id,pull_cursor,last_success_at) VALUES (?,?,?)", (QA_WORKSPACE, "qa-cursor-1", date))
    conn.execute("UPDATE erp_state SET payloadJson='1005' WHERE stateKey='nextEntryNumber'")
