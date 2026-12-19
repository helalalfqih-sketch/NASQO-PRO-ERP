import assert from "node:assert/strict";
import test from "node:test";
import { closeSqliteDb, ensureEmptyWorkspace, getSqliteDb, upsertAccountRow } from "../server/sqliteDb.ts";
import {
  ensureSystemFxAccounts,
  postServerForeignObligation,
  returnServerForeignObligation,
  reverseServerFxSettlement,
  settleServerForeignObligation,
} from "../server/realizedFx.ts";

const ws = "qa-journal001-realized-fx";

test("JOURNAL-001 Policy A (Web/Server SQLite): Case A gain, Case B partial settlements, Case C returns & settlement reversals", () => {
  const db = getSqliteDb(":memory:");
  try {
    ensureEmptyWorkspace(db, ws);
    const fxRoles = ensureSystemFxAccounts(db, ws);
    // Idempotent provisioning
    assert.deepEqual(ensureSystemFxAccounts(db, ws), fxRoles);

    const cash = upsertAccountRow(db, ws, { name: "صندوق ريال", category: "shop", currency: "ريال", isCashAccount: true });
    const cust = upsertAccountRow(db, ws, { name: "عميل دولار", category: "clients", currency: "ريال" });
    const supp = upsertAccountRow(db, ws, { name: "مورد دولار", category: "purchases", currency: "ريال" });

    // Case A: 100 USD x 530 = 53,000 -> settle 100 USD x 540 = 54,000 -> FX Gain 1,000
    postServerForeignObligation(db, ws, {
      id: "srv-caseA", idempotencyKey: "k-srv-A", accountId: cust.id, direction: "debit",
      currency: "دولار", amount: 100, exchangeRate: 530, entryDate: "2026-02-01",
    });
    const stA = settleServerForeignObligation(db, ws, {
      id: "srv-caseA-s1", idempotencyKey: "k-srv-A-s1", obligationId: "srv-caseA",
      currency: "دولار", amount: 100, exchangeRate: 540, cashAccountId: cash.id, entryDate: "2026-02-05",
    });
    assert.equal(stA.settlement.settledFunctionalMinor, 5400000);
    assert.equal(stA.settlement.carryingRelievedMinor, 5300000);
    assert.equal(stA.settlement.fxGainMinor, 100000);
    assert.equal(stA.settlement.fxLossMinor, 0);
    assert.equal(stA.obligation.remainingForeignMinor, 0);

    // Case B: 100 USD x 530 -> 60 USD x 540 (Loss 600) + 40 USD x 525 (Gain 200) -> 0 remaining
    postServerForeignObligation(db, ws, {
      id: "srv-caseB", accountId: supp.id, direction: "credit",
      currency: "دولار", amount: 100, exchangeRate: 530, entryDate: "2026-02-01",
    });
    const stB1 = settleServerForeignObligation(db, ws, {
      id: "srv-caseB-s1", obligationId: "srv-caseB", currency: "دولار",
      amount: 60, exchangeRate: 540, cashAccountId: cash.id, entryDate: "2026-02-03",
    });
    assert.equal(stB1.settlement.carryingRelievedMinor, 3180000);
    assert.equal(stB1.settlement.fxLossMinor, 60000);
    assert.equal(stB1.obligation.remainingForeignMinor, 4000);

    const stB2 = settleServerForeignObligation(db, ws, {
      id: "srv-caseB-s2", obligationId: "srv-caseB", currency: "دولار",
      amount: 40, exchangeRate: 525, cashAccountId: cash.id, entryDate: "2026-02-07",
    });
    assert.equal(stB2.settlement.carryingRelievedMinor, 2120000);
    assert.equal(stB2.settlement.settledFunctionalMinor, 2100000);
    assert.equal(stB2.settlement.fxGainMinor, 20000);
    assert.equal(stB2.obligation.remainingForeignMinor, 0);
    assert.equal(stB2.obligation.remainingCarryingMinor, 0);

    // Case C: Return at historical rate (zero FX) + settlement reversal
    postServerForeignObligation(db, ws, {
      id: "srv-caseC", accountId: cust.id, direction: "debit",
      currency: "دولار", amount: 100, exchangeRate: 530, entryDate: "2026-02-08",
    });
    assert.throws(() =>
      returnServerForeignObligation(db, ws, {
        id: "srv-caseC-bad", obligationId: "srv-caseC", amount: 100, exchangeRate: 540, entryDate: "2026-02-09",
      }),
    );
    const retC = returnServerForeignObligation(db, ws, {
      id: "srv-caseC-ret", obligationId: "srv-caseC", amount: 100, entryDate: "2026-02-09",
    });
    assert.equal(retC.historicalRate, 530);
    assert.equal(retC.carryingReversedMinor, 5300000);
    assert.equal(retC.obligation.remainingForeignMinor, 0);

    const revA = reverseServerFxSettlement(db, ws, {
      id: "srv-rev-A", settlementId: "srv-caseA-s1", entryDate: "2026-02-10",
    });
    assert.equal(revA.obligation.remainingForeignMinor, 10000);
    assert.equal(revA.obligation.remainingCarryingMinor, 5300000);
    assert.throws(() =>
      reverseServerFxSettlement(db, ws, {
        id: "srv-rev-A-dup", settlementId: "srv-caseA-s1", entryDate: "2026-02-10",
      }),
    );

    // Closed fiscal period rejection
    db.prepare("UPDATE workspaces SET closed_until_date = ? WHERE id = ?").run("2026-01-31", ws);
    assert.throws(() =>
      postServerForeignObligation(db, ws, {
        id: "srv-closed", accountId: cust.id, direction: "debit",
        currency: "دولار", amount: 10, exchangeRate: 530, entryDate: "2026-01-31",
      }),
    );

    // Global balance + SQLite integrity
    const headers = db
      .prepare("SELECT id, total_debit_minor, total_credit_minor FROM journal_entries WHERE workspace_id = ?")
      .all(ws) as Array<{ id: string; total_debit_minor: number; total_credit_minor: number }>;
    assert.equal(headers.length, 8);
    for (const h of headers) {
      assert.equal(h.total_debit_minor, h.total_credit_minor);
    }
    assert.equal((db.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check, "ok");
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    closeSqliteDb(db);
  }
});
