import assert from "node:assert/strict";
import test from "node:test";
import * as server from "../server/moneyMath.ts";
import * as client from "../src/utils/moneyMath.ts";

for (const [name, math] of [["server", server], ["client", client]]) {
  test(`${name}: exact safe minor-unit boundary in both signs`, () => {
    assert.equal(math.toMinorUnits("90071992547409.91"), Number.MAX_SAFE_INTEGER);
    assert.equal(math.toMinorUnits("-90071992547409.91"), -Number.MAX_SAFE_INTEGER);
    for (const raw of ["90071992547409.92", "90071992547409.93", "-90071992547409.92", "-90071992547409.93"]) {
      assert.throws(() => math.toMinorUnits(raw), RangeError);
    }
  });
  test(`${name}: reject unsafe arithmetic results`, () => {
    assert.throws(() => math.roundMoney("90071992547409.93"), RangeError);
    assert.throws(() => math.mulMoney("90071992547409.93", 1), RangeError);
    assert.throws(() => math.divMoney("90071992547409.93", 1), RangeError);
    assert.throws(() => math.computeWeightedAverageCost(1, 1e14, 1, 1e14), RangeError);
    assert.throws(() => math.addMoney(6e13, 6e13), RangeError);
    assert.throws(() => math.subMoney(-6e13, 6e13), RangeError);
    assert.throws(() => math.fromMinorUnits(Number.MAX_SAFE_INTEGER + 1), RangeError);
    assert.throws(() => math.fromMinorUnits(Infinity), RangeError);
  });
  test(`${name}: reject lossy major-unit representation even for safe minor integers`, () => {
    assert.throws(() => math.roundMoney("90071992547409.91"), RangeError);
    assert.throws(() => math.fromMinorUnits(-Number.MAX_SAFE_INTEGER), RangeError);
    const representable = 9007199254740990;
    assert.equal(math.toMinorUnits(math.fromMinorUnits(representable)), representable);
  });
  test(`${name}: preserve normal rounding and financial operations`, () => {
    assert.equal(math.roundMoney(1.005), 1.01);
    assert.equal(math.roundMoney(-1.005), -1.01);
    assert.equal(math.toMinorUnits("١٬٢٣٤٫٥٦"), 123456);
    assert.equal(math.addMoney(0.1, 0.2), 0.3);
    assert.equal(math.subMoney(10, 0.01), 9.99);
    assert.equal(math.mulMoney(2.5, 3.05), 7.63);
    assert.equal(math.divMoney(1, 3), 0.33);
    assert.equal(math.computeExactLineNet(2, 5, 1.25), 8.75);
    assert.equal(math.computeWeightedAverageCost(2, 10, 2, 12), 11);
    assert.equal(math.fromMinorUnits(1234), 12.34);
  });
}

test("client: exact aggregation rejects unsafe totals", () => {
  assert.equal(client.sumMoney([0.1, 0.2, 0.3]), 0.6);
  assert.throws(() => client.sumMoney([6e13, 6e13]), RangeError);
});

test("server: journal precision rejection retains the domain error contract and all stored rows", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { getSqliteDb, closeSqliteDb, ensureEmptyWorkspace, upsertAccountRow,
    insertJournalEntryRow, reverseJournalEntryRow, exportWorkspaceJsonBackup,
    SqliteValidationError, DEFAULT_WORKSPACE_ID: w } = await import("../server/sqliteDb.ts");
  const dir = mkdtempSync(join(tmpdir(), "nasqo-journal-precision-"));
  try {
    const db = getSqliteDb(join(dir, "qa.sqlite"));
    ensureEmptyWorkspace(db, w);
    const debit = upsertAccountRow(db, w, { name: "QA Debit", category: "shop", currency: "ريال" });
    const credit = upsertAccountRow(db, w, { name: "QA Credit", category: "shop", currency: "ريال" });
    const before = exportWorkspaceJsonBackup(db, w).sqliteSnapshot;
    const post = (lines) => insertJournalEntryRow(db, w, { entryDate: "2026-11-01", currency: "ريال", lines });
    const rejects = (lines, message) => {
      assert.throws(() => post(lines), error =>
        error instanceof SqliteValidationError && error.status === 400 && message.test(error.message));
      assert.deepEqual(exportWorkspaceJsonBackup(db, w).sqliteSnapshot, before);
    };
    for (const amount of [100_000_000_000_000, "90071992547409.93", "90071992547409.91"]) {
      rejects([{ accountId: debit.id, debit: amount }, { accountId: credit.id, credit: amount }], /الدقة النقدية/);
    }
    rejects([
      { accountId: debit.id, debit: 50_000_000_000_000 }, { accountId: debit.id, debit: 50_000_000_000_000 },
      { accountId: credit.id, credit: 50_000_000_000_000 }, { accountId: credit.id, credit: 50_000_000_000_000 },
    ], /إجمالي القيد اليومي/);
    const saved = post([{ accountId: debit.id, debit: 0.1 }, { accountId: debit.id, debit: 0.2 },
      { accountId: credit.id, credit: 0.3 }]);
    assert.equal(saved.totalDebit, 0.3);
    assert.equal(reverseJournalEntryRow(db, w, saved.id).reversal.totalCredit, 0.3);
  } finally {
    closeSqliteDb();
    rmSync(dir, { recursive: true, force: true });
  }
});
