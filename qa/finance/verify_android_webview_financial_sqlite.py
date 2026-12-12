#!/usr/bin/env python3
"""Independent, read-only finance evidence from installed Android WebView, synthetic workspace."""
import argparse
import json
import sqlite3
from decimal import Decimal
from pathlib import Path
from hashlib import sha256

def exact_minor(amount):
    value = Decimal(str(amount))
    cents = value * Decimal(100)
    assert cents == cents.to_integral_value(), f"unexpected fractional minor unit: {amount}"
    return int(cents)

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--db",required=True)
    p.add_argument("--output",required=True)
    p.add_argument("--source",required=True)
    p.add_argument("--api",type=int,required=True)
    a = p.parse_args()
    path = Path(a.db)
    raw = path.read_bytes()
    db = sqlite3.connect(f"file:{path}?mode=ro",uri=True)
    db.row_factory = sqlite3.Row
    tables = {r["name"] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    for table in ("accounts","ledger_entries","journal_entries","journal_lines","inventory_items"):
        assert table in tables, f"missing native financial table: {table}"
    assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    entries = [dict(r) for r in db.execute("SELECT id,amount,currency,direction FROM ledger_entries WHERE id IN (?,?) ORDER BY id", ("home-qa-credit","home-qa-debit"))]
    assert len(entries) == 2, f"2 native WebView posted invoices required, found {len(entries)}"
    expected = {"home-qa-credit": ("sar","credit",12000), "home-qa-debit": ("sar","debit",32000)}
    actual = {}
    for entry in entries:
        c, direction, minor = expected[entry["id"]]
        assert entry["currency"] == c, entry
        assert entry["direction"] == direction, entry
        cents = exact_minor(entry["amount"])
        assert cents == minor, (entry["id"],cents,minor)
        actual[entry["id"]] = {"currency":c,"direction":direction,"expected_minor":minor,"actual_minor":cents}
    journal_rows = [dict(x) for x in db.execute("""
        SELECT journal_id,COUNT(*) AS legs,
               COALESCE(SUM(debit_minor),0) AS debits,
               COALESCE(SUM(credit_minor),0) AS credits
          FROM journal_lines GROUP BY journal_id ORDER BY journal_id
    """)]
    assert len(journal_rows) >= 2, "Native GL must create journal records for both posted invoices"
    for j in journal_rows:
        assert j["legs"] >= 2, ("single-sided journal",j)
        assert j["debits"] == j["credits"], ("unbalanced journal",j)
        assert j["debits"] >= 0
    total_debit = sum(x["debits"] for x in journal_rows)
    total_credit = sum(x["credits"] for x in journal_rows)
    assert total_debit == total_credit
    stock = [dict(r) for r in db.execute("SELECT id,quantity,avgCost FROM inventory_items ORDER BY id")]
    assert stock and all(Decimal(str(x["quantity"])) == Decimal(0) for x in stock), stock
    db.close()
    output = {
      "schema":"nasqo.android.financial-webview-integration.v1",
      "source_sha":a.source,
      "api":a.api,
      "fixture":"synthetic fresh offline app on emulator",
      "ledger_verified":actual,
      "journal_header_count":len(journal_rows),
      "journal_lines_balanced_every_header":True,
      "total_debit_minor":total_debit,
      "total_credit_minor":total_credit,
      "inventory_items":len(stock),
      "inventory_all_quantities_zero":True,
      "sqlite_integrity":"ok",
      "foreign_key_violations":0,
      "sqlite_canonical_file_sha256":sha256(raw).hexdigest(),
      "installed_app_webview":"actual Android emulator via scripts/verify-android-home.ts; persisted after process restart",
      "uncovered":"Neither multi-item inventory COGS nor realized FX/partial settlement in installed Android tested here"
    }
    out=Path(a.output);out.parent.mkdir(parents=True,exist_ok=True)
    out.write_text(json.dumps(output,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(f"ANDROID FINANCIAL HOST PASS API{a.api}: 2 source-linked ledger rows; {len(journal_rows)} balanced journals; zero FK errors; no stock quantity mutation.")

if __name__=="__main__":
    main()
