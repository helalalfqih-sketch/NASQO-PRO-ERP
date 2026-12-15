import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { importLegacySqliteIntoUnifiedDb } from "../server/legacySqliteImporter.ts";
import { closeSqliteDb, DEFAULT_WORKSPACE_ID, fetchInvoiceDetail, getDbStats, getSqliteDb } from "../server/sqliteDb.ts";
import { syntheticLegacy } from "./fixtures/synthetic-legacy.ts";

test("synthetic legacy SQLite: replace twice and reopen without multiplying historical amounts or lines", () => {
  const dir = mkdtempSync(join(tmpdir(), "nasqo-reopen-"));
  const destination = join(dir, "isolated.sqlite");
  try {
    const source = syntheticLegacy();
    const sourceHash = createHash("sha256").update(source).digest("hex");
    let original;
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = importLegacySqliteIntoUnifiedDb(getSqliteDb(destination), source, {
        replaceExisting: true, fileName: "synthetic.back",
      });
      assert.equal(result.integrity, "ok");
      assert.equal(result.sha256, sourceHash);
      closeSqliteDb();

      const db = getSqliteDb(destination);
      assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
      assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
      const stats = getDbStats(db, DEFAULT_WORKSPACE_ID);
      assert.equal(stats.imports.length, 1);
      assert.equal(stats.imports[0].sourceSha256, sourceHash);
      assert.equal(stats.imports[0].tablesCount, 22);
      assert.equal(stats.imports[0].totalRows, 26001);
      assert.equal(stats.ledgerCount, 8703);
      assert.equal(stats.invoiceLinesCount, 13794);
      const totals = db.prepare(`
        SELECT SUM(raw_dain) AS credits, SUM(raw_madin) AS debits
        FROM ledger_entries WHERE workspace_id = ?
      `).get(DEFAULT_WORKSPACE_ID);
      // Original raw amounts include ambiguous movements. Do not convert them to new postings.
      assert.equal(db.prepare("SELECT COUNT(*) AS posted FROM journal_entries").get().posted, 0);
      assert.equal(totals.credits, 204150);
      assert.equal(totals.debits, 2483);
      assert.deepEqual(result.anomalies.missingCurrencyIds, {"2": 7});
      const rows = db.prepare(`
        SELECT posting_status, currency, COUNT(*) AS n, SUM(raw_dain) AS dain, SUM(raw_madin) AS madin
        FROM ledger_entries WHERE workspace_id = ? GROUP BY posting_status, currency ORDER BY posting_status
      `).all(DEFAULT_WORKSPACE_ID);
      assert.deepEqual(rows.map(r => [r.posting_status, r.currency, r.n, r.dain, r.madin]), [
        ["historical_unposted", "عملة غير معرّفة (2)", 7, 140, 0],
        ["posted", "ريال", 8696, 204010, 2483],
      ]);
      const detail = fetchInvoiceDetail(db, DEFAULT_WORKSPACE_ID, "1");
      assert.equal(detail.entry.accountName, "عميل تجريبي 1");
      assert.equal(detail.entry.amount, 35);
      assert.deepEqual(detail.lines.map(line => line.total), [10, 10, 10, 5]);
      const snapshot = { totals, entry: detail.entry, lines: detail.lines.map(({ id, ...line }) => line) };
      if (attempt === 0) original = snapshot;
      else assert.deepEqual(snapshot, original);
    }
  } finally {
    closeSqliteDb();
    rmSync(dir, { recursive: true, force: true });
  }
});
