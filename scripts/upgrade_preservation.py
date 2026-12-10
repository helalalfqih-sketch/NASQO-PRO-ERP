"""Accounting-critical preservation fixtures and canonical records for schema v10."""
import base64
import hashlib
import json

BACKUP_FORMAT = "nasqo-unified-sqlite-export-v2"
BACKUP_FILENAME = "synthetic-upgrade-archive.back"
COMPANY_NAME = "شركة اختبار الترقية الاصطناعي"
CURRENCY_CODE = "sar"
CURRENCY_LABEL = "ريال"
SCENARIOS = ("operational", "backup-review", "local-crud")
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


def _json(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True)


def seed_archived_source(conn, scenario):
    """Persist one supported unified-backup source without activating live review."""
    workspace = {"companyName": COMPANY_NAME, "defaultCurrency": CURRENCY_LABEL}
    payload = {
        "format": BACKUP_FORMAT, "version": 2, "workspace": workspace,
        "accounts": [
            {"id": "legacy-acc-1", "name": "QA Archived Supplier",
             "category": "purchases", "currency": CURRENCY_LABEL,
             "creditLimit": 0, "openingBalance": 0, "openingDirection": "credit"},
        ],
        "warehouses": [
            {"id": "wh_main", "name": "QA Main Warehouse", "isDefault": True},
        ],
        "inventory": [
            {"id": item, "name": name, "warehouseId": "wh_main", "unit": "حبة",
             "quantity": 0, "avgCost": 0, "currencyCode": CURRENCY_LABEL,
             "quantityUnverified": True}
            for item, name in (("item_legacy", "QA Approved Opening"),
                               ("item_legacy_unverified", "QA Unverified Stock"))
        ],
        "ledger": [
            {"id": "legacy-inv-1", "kind": "invoice", "accountId": "legacy-acc-1",
             "entryDate": "2026-11-19", "direction": "credit", "amount": 1500,
             "currency": CURRENCY_LABEL, "warehouseId": "wh_main", "lineCount": 0, "lines": []},
        ],
        "stockTransfers": [],
    }
    data = _json(payload).encode("utf-8")
    sha = hashlib.sha256(data).hexdigest()
    # Metadata used by the native unified source and the read-only review adapter.
    meta = _json({"workspace": workspace, "unifiedSource": True, "historicalReview": True,
                  "unifiedTransferEvidence": True,
                  "sourceExtraCounts": {"store_trans": 0, "trans_details": 0},
                  "missingReferences": 0, "invoiceLines": 0})
    conn.execute("INSERT INTO legacy_operational_source VALUES (1, ?, ?, ?)",
                 (sha, BACKUP_FILENAME, meta))
    conn.execute("INSERT INTO backup_review_sources VALUES (?, ?, ?, ?)",
                 (sha, BACKUP_FILENAME, BACKUP_FORMAT, meta))
    for n, chunk in enumerate((data[:64], data[64:])):
        conn.execute("INSERT INTO legacy_operational_chunks VALUES (?, ?)",
                     (n, base64.b64encode(chunk).decode("ascii")))
        conn.execute("INSERT INTO backup_review_chunks VALUES (?, ?, ?)", (sha, n, chunk))
    for collection in ("accounts", "warehouses", "inventory", "ledger"):
        for n, row in enumerate(payload[collection]):
            conn.execute("INSERT INTO legacy_operational_rows VALUES (?, ?, ?)",
                         (collection, row["id"], _json(row)))
            conn.execute("INSERT INTO backup_review_rows VALUES (?, ?, ?, ?)",
                         (sha, collection, n, _json(row)))
    if scenario == "backup-review":
        conn.execute("INSERT INTO backup_review_active VALUES (1, ?)", (sha,))
    return sha


def seed_operational_readiness(conn, source_sha):
    """A baseline with completed startup configuration, not a first-run database."""
    # Mirrors LocalInvoiceRoles / AutomaticPostingSetup; fixture hydration checks
    # that the production defaults consider these records already configured.
    roles = {"revenue": "acc_sales_1", "inventory": "acc_inv_1", "cash": "acc_cash_1",
             "opening": "acc_opening_1", "cashbox:1": "acc_cash_1"}
    for code, role in enumerate(("cost", "expense", "outputTax", "inputTax",
                                 "balanceVoucher", "adjustment"), start=602):
        account_id = f"nasqo-system-{CURRENCY_CODE}-{role}"
        roles[role] = account_id
        conn.execute("INSERT INTO accounts VALUES (?,?,?,?,?,?,?,?,?,?,?)", (
            account_id, f"QA {role}", "shop", "", 0, CURRENCY_CODE, 0,
            f"nasqo:system:{role}", 0, "debit", code,
        ))
    created = OPENING_DATE + "T12:00:00Z"
    state = {
        "master:cashboxes": [{"id": 1, "name": "QA Cashbox Main",
                              "currencyCode": CURRENCY_LABEL, "isActive": True,
                              "state": 1, "accountId": "acc_cash_1"}],
        "workspace_settings_v1": {
            "companyName": COMPANY_NAME, "defaultCurrency": CURRENCY_LABEL,
            "referenceDefaults": {
                "warehouseId": "wh_main", "accountId": "acc_cust_1",
                "systemCashboxes": {CURRENCY_LABEL: 1},
                "accountCashboxes": {}, "groupCashboxes": {},
            },
        },
        "invoice_posting_roles_v1": {CURRENCY_CODE: roles},
        "automatic_reference_defaults_v1": source_sha,
        "automatic_stock_readiness_v1": source_sha,
    }
    conn.executemany("INSERT INTO erp_state VALUES (?, ?, ?)",
                     [(key, _json(value), created) for key, value in state.items()])


def seed_additional_records(conn, *, sync_history=True):
    """Populate positive legacy stock opening and replay/backup records in synthetic DB only."""
    date = OPENING_DATE + "T12:00:00Z"
    conn.execute("INSERT INTO accounts VALUES (?,?,?,?,?,?,?,?,?,?,?)", (
        "acc_opening_1", "QA Opening Equity", "shop", "", 0.0, CURRENCY_CODE, 0,
        "Synthetic stock opening offset", 0.0, "credit", 601,
    ))
    conn.executemany("INSERT INTO inventory_items VALUES (?,?,?,?,?,?,?,?)", [
        ("item_legacy", "QA Approved Opening", "حبة", 2.5, 50.0, "wh_main", 0.0, "QA-OPENING"),
        ("item_legacy_unverified", "QA Unverified Stock", "حبة", 0.0, 0.0, "wh_main", 0.0, "QA-UNVERIFIED"),
    ])
    conn.execute("INSERT INTO ledger_entries VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", (
        OPENING_ID, "acc_inv_1", "QA Inventory Asset", "opening", "افتتاح مخزون معتمد",
        "balance", "debit", OPENING_MINOR / 100, CURRENCY_CODE, 1.0, "Synthetic counted opening", "",
        "wh_main", "QA Main Warehouse", "", 1004, 0, OPENING_DATE,
        "acc_opening_1", "QA Opening Equity", "none", "posted",
    ))
    conn.execute("INSERT INTO journal_entries VALUES (?,?,?)", (OPENING_ID, CURRENCY_CODE, date))
    conn.executemany("INSERT INTO journal_lines VALUES (?,?,?,?,?)", [
        (OPENING_ID + ":0", OPENING_ID, "acc_inv_1", OPENING_MINOR, 0),
        (OPENING_ID + ":1", OPENING_ID, "acc_opening_1", 0, OPENING_MINOR),
    ])
    conn.execute("INSERT INTO stock_movements VALUES (?,?,?,?)", (OPENING_ID, "item_legacy", 2.5, OPENING_ID))
    conn.execute("INSERT INTO legacy_stock_openings VALUES (?,?,?,?,?,?,?,?,?,?,?)", (
        "item_legacy", "wh_main", "item_legacy", 2.5, OPENING_MINOR, "acc_inv_1", "acc_opening_1",
        OPENING_ID, OPENING_ID, OPENING_DATE, "Synthetic counted opening",
    ))
    conn.execute("INSERT INTO legacy_unverified_stock VALUES (?)", ("item_legacy_unverified",))
    payload = json.dumps({"sourceItemId": "item_legacy", "warehouseId": "wh_main", "quantity": 2.5,
                          "valueMinor": OPENING_MINOR, "inventoryAccountId": "acc_inv_1",
                          "offsetAccountId": "acc_opening_1", "entryDate": OPENING_DATE,
                          "evidence": "Synthetic counted opening"}, ensure_ascii=False, sort_keys=True)
    conn.execute("INSERT INTO sync_outbox (operation_id,workspace_id,operation_type,payload_json,created_at,acknowledged_at,server_revision) VALUES (?,?,?,?,?,?,?)",
                 (OPENING_ID, QA_WORKSPACE, "legacy.stock.opening", payload, date, None, None))
    conn.execute("INSERT INTO bridge_idempotency_keys (workspace_id,operation_id,operation_type,payload_json,result_json) VALUES (?,?,?,?,?)",
                 (QA_WORKSPACE, OPENING_ID, "legacy.stock.opening", payload, json.dumps({"id": "item_legacy"})))
    if sync_history:
        conn.execute("INSERT INTO sync_inbox VALUES (?,?)", (QA_WORKSPACE, "qa-previously-applied"))
        conn.execute("INSERT INTO sync_conflicts VALUES (?,?,?)", (QA_WORKSPACE, "qa-conflict", "Synthetic conflict"))
        conn.execute("INSERT INTO sync_state (workspace_id,pull_cursor,last_success_at) VALUES (?,?,?)", (QA_WORKSPACE, "qa-cursor-1", date))
