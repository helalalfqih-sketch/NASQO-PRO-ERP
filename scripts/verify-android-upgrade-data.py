#!/usr/bin/env python3
"""Synthetic pre-existing accounting records seeder and post-upgrade verifier.

Seeds synthetic accounting records into the ACTUAL database created by the
baseline APK (or creates the full v10 schema for isolated self-testing), verifies
that the synthetic records exist BEFORE the candidate APK is installed, and
verifies AFTER the in-place upgrade that:
- SQLite migrations & schema tables are intact (PRAGMA user_version >= 10)
- PRAGMA integrity_check == ok and PRAGMA foreign_key_check is empty
- Historical invoices, ledger entries, and stock movements are unchanged
- Journal entries are strictly balanced (debits == credits)
- Customer, supplier, and cashbox balances reconcile
- Inventory quantities and user preferences (erp_state) are preserved
- Backup/restore compatibility metadata is intact and snapshot-exportable
- Duplicate postings or missing records fail immediately
"""
import argparse
import hashlib
import json
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path

# Support both direct CLI execution and the repository's import-based unit tests.
try:
    from scripts.upgrade_preservation import (
        COMPANY_NAME, CURRENCY_CODE, OPENING_ID, OPENING_MINOR, SCENARIOS,
        extended_canonical_snapshot, seed_additional_records, seed_archived_source,
        seed_operational_readiness,
    )
except ModuleNotFoundError as exc:
    if exc.name != "scripts":
        raise
    from upgrade_preservation import (
        COMPANY_NAME, CURRENCY_CODE, OPENING_ID, OPENING_MINOR, SCENARIOS,
        extended_canonical_snapshot, seed_additional_records, seed_archived_source,
        seed_operational_readiness,
    )


REQUIRED_V10_TABLES = {
    "accounts",
    "ledger_entries",
    "warehouses",
    "inventory_items",
    "erp_state",
    "sync_outbox",
    "bridge_idempotency_keys",
    "sync_state",
    "journal_entries",
    "journal_lines",
    "invoice_lines",
    "stock_movements",
    "sync_inbox",
    "sync_conflicts",
    "stock_posting_documents",
    "stock_posting_lines",
    "inventory_unit_settings",
    "backup_review_sources",
    "backup_review_rows",
    "backup_review_chunks",
    "backup_review_active",
    "legacy_operational_source",
    "legacy_operational_chunks",
    "legacy_operational_rows",
    "legacy_unverified_stock",
    "legacy_stock_openings",
}


FULL_V10_SCHEMA = """
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  phone TEXT NOT NULL,
  creditLimit REAL NOT NULL,
  currency TEXT NOT NULL,
  isCashAccount INTEGER NOT NULL,
  note TEXT NOT NULL,
  openingBalance REAL NOT NULL,
  openingDirection TEXT NOT NULL,
  codeNumber INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ledger_entries (
  id TEXT PRIMARY KEY,
  accountId TEXT NOT NULL,
  accountName TEXT NOT NULL,
  kind TEXT NOT NULL,
  typeLabel TEXT NOT NULL,
  payment TEXT NOT NULL,
  direction TEXT NOT NULL,
  amount REAL NOT NULL,
  currency TEXT NOT NULL,
  exchangeRate REAL NOT NULL,
  details TEXT NOT NULL,
  documentNumber TEXT NOT NULL,
  warehouseId TEXT NOT NULL,
  warehouseName TEXT NOT NULL,
  expenseCategory TEXT NOT NULL,
  entryNumber INTEGER NOT NULL,
  deleted INTEGER NOT NULL,
  entryDate TEXT NOT NULL,
  counterpartAccountId TEXT NOT NULL DEFAULT '',
  counterpartAccountName TEXT NOT NULL DEFAULT '',
  invoiceContent TEXT NOT NULL DEFAULT 'none',
  postingStatus TEXT
);
CREATE TABLE IF NOT EXISTS warehouses (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  details TEXT NOT NULL,
  isDefault INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS inventory_items (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  unit TEXT NOT NULL,
  quantity REAL NOT NULL,
  avgCost REAL NOT NULL,
  warehouseId TEXT NOT NULL,
  minThreshold REAL NOT NULL,
  sku TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS erp_state (
  stateKey TEXT PRIMARY KEY,
  payloadJson TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sync_outbox (
  operation_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  operation_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  acknowledged_at TEXT,
  server_revision TEXT
);
CREATE TABLE IF NOT EXISTS bridge_idempotency_keys (
  workspace_id TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  operation_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  result_json TEXT NOT NULL,
  PRIMARY KEY(workspace_id, operation_id)
);
CREATE TABLE IF NOT EXISTS sync_state (
  workspace_id TEXT PRIMARY KEY,
  pull_cursor TEXT,
  last_success_at TEXT
);
CREATE TABLE IF NOT EXISTS journal_entries (
  id TEXT PRIMARY KEY,
  currency TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS journal_lines (
  id TEXT PRIMARY KEY,
  journal_id TEXT NOT NULL REFERENCES journal_entries(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  debit_minor INTEGER NOT NULL CHECK(debit_minor >= 0),
  credit_minor INTEGER NOT NULL CHECK(credit_minor >= 0),
  CHECK((debit_minor > 0 AND credit_minor = 0) OR (credit_minor > 0 AND debit_minor = 0))
);
CREATE TABLE IF NOT EXISTS invoice_lines (
  id TEXT PRIMARY KEY,
  ledger_id TEXT NOT NULL REFERENCES ledger_entries(id),
  item_id TEXT,
  quantity REAL NOT NULL CHECK(quantity > 0),
  unit_price_minor INTEGER NOT NULL CHECK(unit_price_minor >= 0)
);
CREATE TABLE IF NOT EXISTS stock_movements (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES inventory_items(id),
  quantity_delta REAL NOT NULL,
  operation_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sync_inbox (
  workspace_id TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  PRIMARY KEY(workspace_id, operation_id)
);
CREATE TABLE IF NOT EXISTS sync_conflicts (
  workspace_id TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  PRIMARY KEY(workspace_id, operation_id)
);
CREATE TABLE IF NOT EXISTS stock_posting_documents (
  id TEXT PRIMARY KEY REFERENCES ledger_entries(id),
  original_id TEXT UNIQUE REFERENCES stock_posting_documents(id),
  document_json TEXT NOT NULL,
  return_original_id TEXT REFERENCES stock_posting_documents(id)
);
CREATE TABLE IF NOT EXISTS stock_posting_lines (
  id TEXT PRIMARY KEY REFERENCES invoice_lines(id),
  document_id TEXT NOT NULL REFERENCES stock_posting_documents(id),
  item_id TEXT NOT NULL REFERENCES inventory_items(id),
  quantity REAL NOT NULL CHECK(quantity > 0),
  before_quantity REAL NOT NULL,
  after_quantity REAL NOT NULL,
  before_value INTEGER NOT NULL,
  after_value INTEGER NOT NULL,
  line_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS inventory_unit_settings (
  item_id TEXT PRIMARY KEY REFERENCES inventory_items(id),
  settings_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS backup_review_sources (
  sha TEXT PRIMARY KEY,
  file_name TEXT NOT NULL,
  source_format TEXT NOT NULL,
  meta_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS backup_review_rows (
  sha TEXT NOT NULL REFERENCES backup_review_sources(sha),
  collection TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  row_json TEXT NOT NULL,
  PRIMARY KEY(sha,collection,ordinal)
);
CREATE TABLE IF NOT EXISTS backup_review_chunks (
  sha TEXT NOT NULL REFERENCES backup_review_sources(sha),
  ordinal INTEGER NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY(sha,ordinal)
);
CREATE TABLE IF NOT EXISTS backup_review_active (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  sha TEXT NOT NULL REFERENCES backup_review_sources(sha)
);
CREATE TABLE IF NOT EXISTS legacy_operational_source (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  sha TEXT NOT NULL,
  file_name TEXT NOT NULL,
  meta_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS legacy_operational_chunks (
  ordinal INTEGER PRIMARY KEY,
  data_base64 TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS legacy_operational_rows (
  collection TEXT NOT NULL,
  record_id TEXT NOT NULL,
  row_json TEXT NOT NULL,
  PRIMARY KEY(collection,record_id)
);
CREATE TABLE IF NOT EXISTS legacy_unverified_stock (
  item_id TEXT PRIMARY KEY REFERENCES inventory_items(id)
);
CREATE TABLE IF NOT EXISTS legacy_stock_openings (
  source_item_id TEXT NOT NULL REFERENCES inventory_items(id),
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  item_id TEXT NOT NULL UNIQUE REFERENCES inventory_items(id),
  quantity REAL NOT NULL CHECK(quantity>=0),
  value_minor INTEGER NOT NULL CHECK(value_minor>=0),
  inventory_account_id TEXT NOT NULL REFERENCES accounts(id),
  offset_account_id TEXT NOT NULL REFERENCES accounts(id),
  ledger_id TEXT UNIQUE REFERENCES ledger_entries(id),
  operation_id TEXT NOT NULL UNIQUE,
  entry_date TEXT NOT NULL,
  evidence TEXT NOT NULL,
  CHECK(inventory_account_id<>offset_account_id),
  CHECK((quantity=0 AND value_minor=0 AND ledger_id IS NULL) OR (quantity>0 AND value_minor>0 AND ledger_id IS NOT NULL)),
  PRIMARY KEY(source_item_id,warehouse_id)
);
"""


def seed_db(db_path: Path, manifest_path: Path, allow_create: bool = False, *,
            scenario: str = "operational") -> None:
    """Seed synthetic records into an existing baseline DB (or a fresh v10 DB in self-test only)."""
    if scenario not in SCENARIOS:
        raise ValueError(f"Unknown fixture scenario: {scenario}")
    existing_db = db_path.exists()
    if not existing_db and not allow_create:
        raise AssertionError(f"Missing baseline SQLite database: {db_path}")
    conn = sqlite3.connect(db_path)
    conn.execute("PRAGMA foreign_keys = ON")

    if existing_db:
        existing_tables = {
            r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
        }
        missing = REQUIRED_V10_TABLES - existing_tables
        if missing:
            conn.close()
            raise AssertionError(f"Baseline DB missing expected schema tables: {sorted(missing)}")
        current_version = conn.execute("PRAGMA user_version").fetchone()[0]
        if current_version < 10:
            conn.close()
            raise AssertionError(f"Baseline DB user_version {current_version} < 10")
        for tbl in (
            "journal_lines",
            "journal_entries",
            "stock_posting_lines",
            "stock_posting_documents",
            "invoice_lines",
            "stock_movements",
            "legacy_stock_openings",
            "ledger_entries",
            "bridge_idempotency_keys",
            "sync_outbox",
            "sync_inbox",
            "sync_conflicts",
            "sync_state",
            "legacy_unverified_stock",
            "inventory_unit_settings",
            "inventory_items",
            "warehouses",
            "accounts",
            "erp_state",
            "legacy_operational_rows",
            "legacy_operational_chunks",
            "legacy_operational_source",
            "backup_review_active",
            "backup_review_chunks",
            "backup_review_rows",
            "backup_review_sources",
        ):
            conn.execute(f"DELETE FROM {tbl}")
    else:
        conn.executescript(FULL_V10_SCHEMA)
        conn.execute("PRAGMA user_version = 10")

    accounts = [
        ("acc_cust_1", "QA Customer 1", "clients", "770000001", 50000.0, CURRENCY_CODE, 0, "Synthetic customer", 1500.0, "debit", 101),
        ("acc_supp_1", "QA Supplier 1", "purchases", "770000002", 80000.0, CURRENCY_CODE, 0, "Synthetic supplier", 2500.0, "credit", 201),
        ("acc_cash_1", "QA Cashbox Main", "shop", "", 0.0, CURRENCY_CODE, 1, "nasqo:system:cashbox", 10000.0, "debit", 301),
        ("acc_inv_1", "QA Inventory Asset", "shop", "", 0.0, CURRENCY_CODE, 0, "nasqo:system:inventory", 0.0, "debit", 401),
        ("acc_sales_1", "QA Sales Revenue", "sales", "", 0.0, CURRENCY_CODE, 0, "nasqo:system:sales", 0.0, "credit", 501),
    ]
    conn.executemany("INSERT INTO accounts VALUES (?,?,?,?,?,?,?,?,?,?,?)", accounts)

    conn.execute(
        "INSERT INTO warehouses VALUES (?,?,?,?)",
        ("wh_main", "QA Main Warehouse", "Synthetic main warehouse", 1),
    )

    items = [
        ("item_1", "QA Upgrade Item A", "حبة", 12.5, 400.0, "wh_main", 2.0, "QA-UPG-A"),
        ("item_2", "QA Upgrade Item B", "كرتون", 8.0, 1250.0, "wh_main", 1.0, "QA-UPG-B"),
    ]
    conn.executemany("INSERT INTO inventory_items VALUES (?,?,?,?,?,?,?,?)", items)

    ledger_rows = [
        (
            "inv_sale_1", "acc_cust_1", "QA Customer 1", "invoice", "فاتورة بيع", "credit", "debit",
            2000.0, CURRENCY_CODE, 1.0, "Synthetic pre-upgrade sale", "SAL-1001", "wh_main", "QA Main Warehouse",
            "", 1001, 0, "2026-11-20T10:00:00Z", "acc_sales_1", "QA Sales Revenue", "items", "posted",
        ),
        (
            "inv_pur_1", "acc_supp_1", "QA Supplier 1", "invoice", "فاتورة شراء", "credit", "credit",
            5000.0, CURRENCY_CODE, 1.0, "Synthetic pre-upgrade purchase", "PUR-1002", "wh_main", "QA Main Warehouse",
            "", 1002, 0, "2026-11-21T11:00:00Z", "acc_inv_1", "QA Inventory Asset", "items", "posted",
        ),
        (
            "rcpt_cash_1", "acc_cust_1", "QA Customer 1", "receipt", "سند قبض", "cash", "credit",
            500.0, CURRENCY_CODE, 1.0, "Synthetic cash receipt", "REC-1003", "", "",
            "", 1003, 0, "2026-11-22T12:00:00Z", "acc_cash_1", "QA Cashbox Main", "none", "posted",
        ),
    ]
    conn.executemany(
        "INSERT INTO ledger_entries VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        ledger_rows,
    )

    conn.executemany(
        "INSERT INTO invoice_lines VALUES (?,?,?,?,?)",
        [
            ("il_1", "inv_sale_1", "item_1", 5.0, 40000),
            ("il_2", "inv_pur_1", "item_2", 4.0, 125000),
        ],
    )

    conn.executemany(
        "INSERT INTO stock_movements VALUES (?,?,?,?)",
        [
            ("sm_1", "item_1", -5.0, "op_sale_1001"),
            ("sm_2", "item_2", 4.0, "op_pur_1002"),
        ],
    )

    conn.executemany(
        "INSERT INTO journal_entries VALUES (?,?,?)",
        [
            ("inv_sale_1", CURRENCY_CODE, "2026-11-20T10:00:00Z"),
            ("inv_pur_1", CURRENCY_CODE, "2026-11-21T11:00:00Z"),
            ("rcpt_cash_1", CURRENCY_CODE, "2026-11-22T12:00:00Z"),
        ],
    )
    source_sha = seed_archived_source(conn, scenario)
    seed_additional_records(conn, sync_history=scenario != "local-crud")
    seed_operational_readiness(conn, source_sha)
    conn.executemany(
        "INSERT INTO journal_lines VALUES (?,?,?,?,?)",
        [
            ("jl_1", "inv_sale_1", "acc_cust_1", 200000, 0),
            ("jl_2", "inv_sale_1", "acc_sales_1", 0, 200000),
            ("jl_3", "inv_pur_1", "acc_inv_1", 500000, 0),
            ("jl_4", "inv_pur_1", "acc_supp_1", 0, 500000),
            ("jl_5", "rcpt_cash_1", "acc_cash_1", 50000, 0),
            ("jl_6", "rcpt_cash_1", "acc_cust_1", 0, 50000),
            ("jl_7", "inv_sale_1", "nasqo-system-sar-cost", 200000, 0),
            ("jl_8", "inv_sale_1", "acc_inv_1", 0, 200000),
        ],
    )

    conn.executemany(
        "INSERT INTO erp_state VALUES (?,?,?)",
        [
            ("companyName", json.dumps(COMPANY_NAME), "2026-11-22T12:00:00Z"),
            ("isDarkMode", json.dumps(False), "2026-11-22T12:00:00Z"),
            ("nextEntryNumber", json.dumps(1005), "2026-11-22T12:00:00Z"),
        ],
    )

    # Store the same JSON shape consumed by the native snapshot and return
    # services (StockInvoiceCommands). Amounts and COGS are in minor units.
    for i, (sale, units, unit_price, before, after) in enumerate((
        (True, 5.0, 40000, 17.5, 12.5),
        (False, 4.0, 125000, 4.0, 8.0),
    )):
        doc, account, _, _, label, _, _, _, _, _, details, number, wh, _, _, entry_number, _, date, counter, *_ = ledger_rows[i]
        item, item_name, unit, *_ = items[i]
        total = int(units * unit_price)
        line = {
            "item_id": item, "sold_quantity": units, "unit_num": 1,
            "price_minor": unit_price, "discount_minor": 0, "net_minor": total,
        }
        header = {
            "id": doc, "accountId": account, "counterpartAccountId": counter,
            "warehouseId": wh, "sale": sale, "currency": CURRENCY_CODE,
            "payment": "credit", "inventoryAccountId": "acc_inv_1",
            "costAccountId": "nasqo-system-sar-cost" if sale else None,
            "taxAccountId": None, "taxMinor": 0, "taxRateBps": 0,
            "netMinor": total, "totalMinor": total, "entryNumber": entry_number,
            "entryDate": date[:10], "typeLabel": label, "documentNumber": number,
            "details": details, "lines": [line],
        }
        conn.execute("INSERT INTO stock_posting_documents VALUES (?,?,?,?)",
                     (doc, None, json.dumps(header, ensure_ascii=False), None))
        detail = {**line, "quantity": units, "unit_factor": 1,
                  "itemName": item_name, "unit": unit, "cost_minor": total}
        conn.execute("INSERT INTO stock_posting_lines VALUES (?,?,?,?,?,?,?,?,?)",
                     (f"il_{i+1}", doc, item, units, before, after,
                      int(before * unit_price), int(after * unit_price),
                      json.dumps(detail, ensure_ascii=False)))
    conn.executemany(
        "INSERT INTO inventory_unit_settings VALUES (?,?)",
        [
            ("item_1", json.dumps({"defaultUnit": "حبة"}, ensure_ascii=False)),
            ("item_2", json.dumps({"defaultUnit": "كرتون", "unit2": "حبة", "count2": 12}, ensure_ascii=False)),
        ],
    )

    conn.commit()
    conn.row_factory = sqlite3.Row
    canonical = _canonical_snapshot(conn)
    canonical_sha = hashlib.sha256(
        json.dumps(canonical, sort_keys=True, ensure_ascii=False).encode("utf-8")
    ).hexdigest()
    conn.close()

    manifest = {
        "sourceSha": source_sha,
        "scenario": scenario,
        "minUserVersion": 10,
        "accountIds": [a[0] for a in accounts] + ["acc_opening_1"],
        "expectedBalances": {
            "acc_cust_1": 3000.0,   # 1500 opening debit + 2000 sale debit - 500 receipt credit
            "acc_supp_1": -7500.0,  # -2500 opening credit - 5000 purchase credit
            "acc_cash_1": 10500.0,  # 10000 opening debit + 500 cash receipt debit
            "acc_inv_1": 5000.0 + OPENING_MINOR / 100,
            "acc_sales_1": -2000.0,
            "acc_opening_1": -OPENING_MINOR / 100,
        },
        "expectedLedgerIds": ["inv_sale_1", "inv_pur_1", "rcpt_cash_1", OPENING_ID],
        "expectedInvoiceIds": ["inv_sale_1", "inv_pur_1"],
        "invoiceLinesCount": 2,
        "expectedJournalIds": ["inv_sale_1", "inv_pur_1", "rcpt_cash_1", OPENING_ID],
        "journalTotalMinor": 950000 + OPENING_MINOR,
        "inventory": {"item_1": 12.5, "item_2": 8.0, "item_legacy": 2.5, "item_legacy_unverified": 0.0},
        "companyName": COMPANY_NAME,
        "isDarkMode": False,
        "nextEntryNumber": 1005,
        "canonicalSha256": canonical_sha,
        "canonicalRecords": canonical,
    }
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")


def _canonical_snapshot(conn: sqlite3.Connection) -> dict:
    queries = {
        "accounts": "SELECT * FROM accounts ORDER BY id",
        "warehouses": "SELECT * FROM warehouses ORDER BY id",
        "inventory_items": "SELECT * FROM inventory_items ORDER BY id",
        "inventory_unit_settings": "SELECT * FROM inventory_unit_settings ORDER BY item_id",
        "ledger_entries": "SELECT * FROM ledger_entries ORDER BY id",
        "invoice_lines": "SELECT * FROM invoice_lines ORDER BY id",
        "stock_movements": "SELECT * FROM stock_movements ORDER BY id",
        "stock_posting_documents": "SELECT * FROM stock_posting_documents ORDER BY id",
        "stock_posting_lines": "SELECT * FROM stock_posting_lines ORDER BY id",
        "journal_entries": "SELECT * FROM journal_entries ORDER BY id",
        "journal_lines": "SELECT * FROM journal_lines ORDER BY id",
        "erp_state": "SELECT stateKey, payloadJson FROM erp_state ORDER BY stateKey",
        "legacy_operational_source": "SELECT singleton, sha, file_name, meta_json FROM legacy_operational_source ORDER BY singleton",
        "legacy_operational_chunks": "SELECT ordinal, data_base64 FROM legacy_operational_chunks ORDER BY ordinal",
        "legacy_operational_rows": "SELECT collection, record_id, row_json FROM legacy_operational_rows ORDER BY collection, record_id",
        "backup_review_sources": "SELECT sha, file_name, source_format, meta_json FROM backup_review_sources ORDER BY sha",
        "backup_review_rows": "SELECT sha, collection, ordinal, row_json FROM backup_review_rows ORDER BY sha, collection, ordinal",
        "backup_review_active": "SELECT singleton, sha FROM backup_review_active ORDER BY singleton",
    }
    snapshot = {
        table: [dict(r) for r in conn.execute(sql).fetchall()]
        for table, sql in queries.items()
    }
    snapshot.update(extended_canonical_snapshot(conn))
    return snapshot


def _signed_account_balance(conn: sqlite3.Connection, account: dict) -> float:
    opening = float(account["openingBalance"])
    net = opening if account["openingDirection"] == "debit" else -opening
    for row in conn.execute(
        "SELECT direction, amount FROM ledger_entries WHERE accountId=? AND deleted=0",
        (account["id"],),
    ):
        net += float(row["amount"]) if row["direction"] == "debit" else -float(row["amount"])
    for row in conn.execute(
        "SELECT direction, amount FROM ledger_entries WHERE counterpartAccountId=? AND deleted=0",
        (account["id"],),
    ):
        # Counterpart receives the opposite side of the entry.
        net += -float(row["amount"]) if row["direction"] == "debit" else float(row["amount"])
    return round(net, 4)


def verify_db(db_path: Path, manifest_path: Path) -> dict:
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row

    integrity = [r[0] for r in conn.execute("PRAGMA integrity_check").fetchall()]
    assert integrity == ["ok"], f"SQLite integrity_check failed: {integrity}"

    fk_errors = conn.execute("PRAGMA foreign_key_check").fetchall()
    assert not fk_errors, f"Foreign key errors detected: {[tuple(r) for r in fk_errors]}"

    user_version = conn.execute("PRAGMA user_version").fetchone()[0]
    assert user_version >= manifest["minUserVersion"], f"Failed migration user_version: {user_version}"

    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    missing_tables = REQUIRED_V10_TABLES - tables
    assert not missing_tables, f"Failed migration: missing tables {sorted(missing_tables)}"

    accounts = {r["id"]: dict(r) for r in conn.execute("SELECT * FROM accounts")}
    for acc_id in manifest["accountIds"]:
        assert acc_id in accounts, f"Missing account: {acc_id}"
    assert accounts["acc_cash_1"]["isCashAccount"] == 1

    for acc_id, expected_bal in manifest["expectedBalances"].items():
        actual_bal = _signed_account_balance(conn, accounts[acc_id])
        assert actual_bal == expected_bal, (
            f"Balance mismatch for {acc_id}: {actual_bal} != {expected_bal}"
        )

    ledger = [dict(r) for r in conn.execute("SELECT * FROM ledger_entries WHERE deleted=0")]
    ledger_ids = [r["id"] for r in ledger]
    assert len(ledger_ids) == len(manifest["expectedLedgerIds"]), (
        f"Unexpected ledger count (possible missing/duplicate posting): {len(ledger_ids)}"
    )
    assert set(ledger_ids) == set(manifest["expectedLedgerIds"]), "Historical ledger records altered"

    invoices = [r for r in ledger if r["kind"] == "invoice"]
    assert {r["id"] for r in invoices} == set(manifest["expectedInvoiceIds"]), "Invoices altered"

    inv_lines = conn.execute("SELECT COUNT(*) FROM invoice_lines").fetchone()[0]
    assert inv_lines == manifest["invoiceLinesCount"], f"Invoice lines count mismatch: {inv_lines}"

    je_rows = conn.execute("SELECT id FROM journal_entries").fetchall()
    je_ids = [r["id"] for r in je_rows]
    assert len(je_ids) == len(manifest["expectedJournalIds"]), (
        f"Unexpected journal count (possible missing/duplicate posting): {len(je_ids)}"
    )
    assert set(je_ids) == set(manifest["expectedJournalIds"]), "Journal entries altered"

    per_journal = conn.execute(
        "SELECT journal_id, SUM(debit_minor) AS d, SUM(credit_minor) AS c FROM journal_lines GROUP BY journal_id"
    ).fetchall()
    for row in per_journal:
        assert row["d"] == row["c"] and row["d"] > 0, (
            f"Unbalanced journal {row['journal_id']}: debit={row['d']} credit={row['c']}"
        )

    totals = conn.execute(
        "SELECT COALESCE(SUM(debit_minor), 0) AS d, COALESCE(SUM(credit_minor), 0) AS c FROM journal_lines"
    ).fetchone()
    assert totals["d"] == totals["c"] == manifest["journalTotalMinor"], (
        f"Journal totals mismatch: debit={totals['d']}, credit={totals['c']}"
    )

    items = {r["id"]: dict(r) for r in conn.execute("SELECT * FROM inventory_items")}
    for item_id, expected_qty in manifest["inventory"].items():
        assert item_id in items, f"Missing inventory item: {item_id}"
        assert items[item_id]["quantity"] == expected_qty, (
            f"Inventory quantity mismatch for {item_id}: {items[item_id]['quantity']} != {expected_qty}"
        )

    state = {r["stateKey"]: json.loads(r["payloadJson"]) for r in conn.execute("SELECT stateKey, payloadJson FROM erp_state")}
    assert state.get("companyName") == manifest["companyName"]
    assert state.get("isDarkMode") == manifest["isDarkMode"]
    assert state.get("nextEntryNumber") == manifest["nextEntryNumber"]

    backup_src = conn.execute("SELECT sha, file_name, meta_json FROM legacy_operational_source WHERE singleton=1").fetchone()
    assert backup_src and backup_src["sha"] == manifest["sourceSha"], "Backup provenance lost after upgrade"
    backup_snapshot = {
        "accounts": list(accounts.values()),
        "ledger": ledger,
        "inventory": list(items.values()),
        "state": state,
    }
    encoded = json.dumps(backup_snapshot, ensure_ascii=False)
    assert len(encoded) > 0 and json.loads(encoded)["state"]["companyName"] == manifest["companyName"]

    actual_canonical = _canonical_snapshot(conn)
    scenario = manifest.get("scenario")
    assert scenario in SCENARIOS, "Missing or invalid fixture scenario"
    expected_review = [{"singleton": 1, "sha": manifest["sourceSha"]}] if scenario == "backup-review" else []
    assert actual_canonical["backup_review_active"] == expected_review, (
        f"Unexpected backup review state for {scenario} fixture"
    )
    expected_canonical = manifest["canonicalRecords"]
    assert set(actual_canonical) == set(expected_canonical) == REQUIRED_V10_TABLES, (
        "Canonical manifest does not cover all 26 v10 tables"
    )
    for table, expected_rows in expected_canonical.items():
        actual_rows = actual_canonical[table]
        assert actual_rows == expected_rows, (
            f"Canonical historical records altered in {table} (possible compensating edit)"
        )
    actual_sha = hashlib.sha256(
        json.dumps(actual_canonical, sort_keys=True, ensure_ascii=False).encode("utf-8")
    ).hexdigest()
    assert actual_sha == manifest["canonicalSha256"], (
        f"Canonical accounting digest mismatch: {actual_sha} != {manifest['canonicalSha256']}"
    )

    upgrade_mode = (
        "cross-schema-migration"
        if user_version > manifest["minUserVersion"]
        else "same-schema-preservation"
    )
    conn.close()
    return {
        "result": "PASS",
        "upgradeMode": upgrade_mode,
        "fixtureScenario": scenario,
        "canonicalSha256": actual_sha,
        "integrity": "ok",
        "foreignKeyErrors": 0,
        "userVersion": user_version,
        "invoicesVerified": len(invoices),
        "journalBalancedMinor": totals["d"],
        "balancesVerified": manifest["expectedBalances"],
        "inventoryVerified": list(manifest["inventory"].keys()),
        "backupSourcePreserved": True,
    }


def _require_v11(conn: sqlite3.Connection) -> None:
    """A version stamp alone does not prove that the v11 table rebuild ran."""
    assert conn.execute("PRAGMA user_version").fetchone()[0] == 11, "Expected database version 11"
    for table, expected in (
        ("ledger_entries", {("accountId", "accounts", "id")}),
        ("invoice_lines", {("item_id", "inventory_items", "id"), ("ledger_id", "ledger_entries", "id")}),
    ):
        links = {(r[3], r[2], r[4]) for r in conn.execute(f"PRAGMA foreign_key_list({table})")}
        assert expected <= links, f"Missing v11 foreign keys on {table}"
    objects = set(map(tuple, conn.execute(
        "SELECT type, name FROM sqlite_master WHERE tbl_name='ledger_entries'"
    )))
    assert {("index", "idx_local_ledger_number"), ("trigger", "guard_local_number_INSERT"),
            ("trigger", "guard_local_number_UPDATE")} <= objects, "Missing v11 numbering guards"


def verify_migration(db_path: Path, manifest_path: Path) -> dict:
    if not __debug__:
        raise RuntimeError("Upgrade checks require Python assertions")
    report = verify_db(db_path, manifest_path)
    assert report["userVersion"] == 11 and report["upgradeMode"] == "cross-schema-migration", (
        "Current signed acceptance requires an actual v10 to v11 migration"
    )
    assert report["fixtureScenario"] == "operational"
    assert json.loads(manifest_path.read_text(encoding="utf-8"))["minUserVersion"] == 10
    with closing(sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)) as conn:
        _require_v11(conn)
    return {**report, "schemaVerified": True}


def verify_migrated_purchase(before: Path, after: Path, manifest_path: Path) -> dict:
    """Check exactly one UI-entered credit purchase against all 26 original tables."""
    prior = verify_migration(before, manifest_path)
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    with closing(sqlite3.connect(f"file:{after}?mode=ro", uri=True)) as conn:
        _require_v11(conn)
        assert conn.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
        assert not conn.execute("PRAGMA foreign_key_check").fetchall()
        conn.row_factory = sqlite3.Row
        changes = _canonical_snapshot(conn)
        totals = conn.execute("SELECT SUM(debit_minor), SUM(credit_minor) FROM journal_lines").fetchone()
        assert tuple(totals) == (1087500, 1087500), "Post-restart journal totals mismatch"
        for row in conn.execute("SELECT * FROM accounts"):
            expected = manifest["expectedBalances"].get(row["id"])
            if expected is not None:
                delta = {"acc_inv_1": 1250, "acc_supp_1": -1250}.get(row["id"], 0)
                assert _signed_account_balance(conn, dict(row)) == expected + delta, row["id"]

    digest = hashlib.sha256(json.dumps(changes, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    for table, historical in manifest["canonicalRecords"].items():
        for row in historical:
            if table == "inventory_items" and row["id"] == "item_2":
                assert row["quantity"] == 8 and row["avgCost"] == 1250
                row = {**row, "quantity": 9}
            assert row in changes[table], f"Historical record lost or modified in {table}"
            changes[table].remove(row)
    # Appearance may be saved on an ordinary UI interaction. All prior
    # settings (including accounting and the invoice role map) were checked above.
    settings = {r["stateKey"]: r["payloadJson"] for r in changes.pop("erp_state")}
    settings.pop("hybridUiPreferences", None)
    assert settings == {"issued-ledger:0000001005": "1005"}, "Missing number reservation or unexpected settings"
    expected_counts = {table: 1 for table in (
        "ledger_entries", "invoice_lines", "stock_movements", "stock_posting_documents",
        "stock_posting_lines", "journal_entries", "sync_outbox", "bridge_idempotency_keys",
    )}
    expected_counts["journal_lines"] = 2
    assert {k: len(v) for k, v in changes.items() if v} == expected_counts, "Unexpected purchase row counts"

    def require(table, **expected):
        record = changes[table][0]
        assert all(record[k] == v for k, v in expected.items()), f"Invalid migrated purchase in {table}"
        return record

    invoice = require("ledger_entries", accountId="acc_supp_1", counterpartAccountId="acc_inv_1",
                      kind="invoice", direction="credit", payment="credit", amount=1250, currency=CURRENCY_CODE,
                      exchangeRate=1, warehouseId="wh_main", entryNumber=1005, deleted=0,
                      invoiceContent="items", postingStatus="posted")
    doc_id = invoice["id"]
    assert doc_id
    line = require("invoice_lines", ledger_id=doc_id, item_id="item_2", quantity=1, unit_price_minor=125000)
    movement = require("stock_movements", id=line["id"], item_id="item_2", quantity_delta=1)
    posting = require("stock_posting_lines", id=line["id"], document_id=doc_id, item_id="item_2",
                      quantity=1, before_quantity=8, after_quantity=9, before_value=1000000, after_value=1125000)
    assert json.loads(posting["line_json"])["cost_minor"] == 125000
    document = require("stock_posting_documents", id=doc_id, original_id=None, return_original_id=None)
    payload = json.loads(document["document_json"])
    assert payload["id"] == doc_id and payload["totalMinor"] == 125000 and payload["entryNumber"] == 1005
    require("journal_entries", id=doc_id, currency=CURRENCY_CODE)
    assert {(r["journal_id"], r["account_id"], r["debit_minor"], r["credit_minor"])
            for r in changes["journal_lines"]} == {
        (doc_id, "acc_inv_1", 125000, 0), (doc_id, "acc_supp_1", 0, 125000)
    }, "Incorrect inventory / supplier postings"
    operation = movement["operation_id"]
    assert operation
    outbox = require("sync_outbox", operation_id=operation, operation_type="stock.invoice.post")
    assert json.loads(outbox["payload_json"]) == payload
    replay = require("bridge_idempotency_keys", operation_id=operation, workspace_id=outbox["workspace_id"],
                     operation_type="stock.invoice.post")
    assert json.loads(replay["result_json"]) == {"id": doc_id, "entryNumber": 1005}
    return {"result": "PASS", "userVersion": 11, "canonicalSha256": prior["canonicalSha256"],
            "postCanonicalSha256": digest, "documentId": doc_id, "operationId": operation,
            "journalBalancedMinor": 1087500, "journalBalanced": True, "stockMovements": 1,
            "quantityBefore": 8, "quantityAfter": 9, "newInvoicesAfterRestart": 1}


def backup_and_restore_roundtrip(db_path: Path, manifest_path: Path, *, migrated=False) -> dict:
    """Create a real SQLite backup and restore into an isolated database, then verify."""
    with tempfile.TemporaryDirectory(prefix="nasqo-backup-roundtrip-") as tmp:
        tmp_dir = Path(tmp)
        backup_file = tmp_dir / "nasqo-backup.sqlite"
        restored_file = tmp_dir / "nasqo-restored.sqlite"

        src = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
        bkp = sqlite3.connect(backup_file)
        with bkp:
            src.backup(bkp)
        bkp.close()
        src.close()

        bkp_ro = sqlite3.connect(f"file:{backup_file}?mode=ro", uri=True)
        dst = sqlite3.connect(restored_file)
        with dst:
            bkp_ro.backup(dst)
        dst.close()
        bkp_ro.close()

        restored_report = (verify_migration if migrated else verify_db)(restored_file, manifest_path)
        return {
            "backupBytes": backup_file.stat().st_size,
            "restoredVerified": restored_report["result"] == "PASS",
            "restoredUserVersion": restored_report["userVersion"],
            "restoredSchemaVerified": restored_report.get("schemaVerified", False),
            "restoredBalances": restored_report["balancesVerified"],
            "restoredJournalMinor": restored_report["journalBalancedMinor"],
        }


def main() -> None:
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)
    for name in ("seed", "verify-pre", "verify", "verify-upgrade"):
        p = sub.add_parser(name)
        p.add_argument("db", type=Path)
        p.add_argument("manifest", type=Path)
        if name == "seed":
            p.add_argument("--scenario", choices=SCENARIOS, default="operational")
    sub.add_parser("self-test")
    args = parser.parse_args()

    if args.cmd == "seed":
        seed_db(args.db, args.manifest, scenario=args.scenario)
    elif args.cmd == "verify-pre":
        print(json.dumps(verify_db(args.db, args.manifest), ensure_ascii=False))
    elif args.cmd in ("verify", "verify-upgrade"):
        migrated = args.cmd == "verify-upgrade"
        report = (verify_migration if migrated else verify_db)(args.db, args.manifest)
        report["backupRoundtrip"] = backup_and_restore_roundtrip(args.db, args.manifest, migrated=migrated)
        print(json.dumps(report, ensure_ascii=False))
    elif args.cmd == "self-test":
        with tempfile.TemporaryDirectory(prefix="nasqo-upgrade-selftest-") as tmp:
            tmp_dir = Path(tmp)
            db = tmp_dir / "nasqo_pro_erp.db"
            manifest = tmp_dir / "manifest.json"
            seed_db(db, manifest, allow_create=True)
            report = verify_db(db, manifest)
            report["backupRoundtrip"] = backup_and_restore_roundtrip(db, manifest)
            print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
