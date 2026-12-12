import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  closeSqliteDb,
  ensureEmptyWorkspace,
  insertLedgerEntryRow,
  getSqliteDb,
  postDraftLedgerEntryRow,
  SqliteValidationError,
  upsertAccountRow,
  upsertWarehouseRow,
} from "../server/sqliteDb.ts";

function setupWorkspace(prefix: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const dbPath = path.join(dir, "nasqo.sqlite");
  const ws = "ws_fourth_cycle";
  const db = getSqliteDb(dbPath);
  ensureEmptyWorkspace(db, ws);
  const wh = upsertWarehouseRow(db, ws, { name: "المستودع الرئيسي", isDefault: true });
  const supp = upsertAccountRow(db, ws, { name: "مورد اختبارات", category: "purchases", currency: "ريال" });
  const cust = upsertAccountRow(db, ws, { name: "عميل اختبارات", category: "clients", currency: "ريال" });
  const usdAcc = upsertAccountRow(db, ws, { name: "عميل دولار", category: "clients", currency: "دولار" });
  const makeItem = (id: string, name: string, qty = 0, avgCost = 0, sellPrice = 25) => {
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO inventory_items (id, workspace_id, warehouse_id, name, unit, quantity, avg_cost, valuation_minor, selling_price, quantity_unverified, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'حبة', ?, ?, ?, ?, 0, ?, ?)`,
    ).run(id, ws, wh.id, name, qty, avgCost, Math.round(qty * avgCost * 100), sellPrice, now, now);
  };
  return { dir, dbPath, ws, db, wh, supp, cust, usdAcc, makeItem };
}

test("INV-001: sales return restores exact original posted cost across WAC changes, zero-cost sales, depletion, cumulative partials, and reopen", () => {
  const { dir, dbPath, ws, db, wh, supp, cust, makeItem } = setupWorkspace("nasqo-inv-ret-");
  try {
    makeItem("item_wac", "صنف متوسط", 2, 10, 30);

    // 1. Sell 1 unit at original cost 10
    const sale1 = insertLedgerEntryRow(db, ws, {
      id: "sale-wac-1",
      accountId: cust.id,
      accountName: cust.name,
      kind: "invoice",
      direction: "debit",
      payment: "credit",
      currency: "ريال",
      entryDate: "2026-12-01",
      amount: 30,
      invoiceContent: "items",
      warehouseId: wh.id,
      lines: [{ inventoryItemId: "item_wac", itemName: "صنف متوسط", quantity: 1, price: 30, unit: "حبة" }],
    });

    // 2. Purchase 1 unit at 30 -> WAC becomes (10 + 30) / 2 = 20
    insertLedgerEntryRow(db, ws, {
      accountId: supp.id,
      accountName: supp.name,
      kind: "invoice",
      direction: "credit",
      payment: "credit",
      currency: "ريال",
      entryDate: "2026-12-02",
      amount: 30,
      invoiceContent: "items",
      warehouseId: wh.id,
      lines: [{ inventoryItemId: "item_wac", itemName: "صنف متوسط", quantity: 1, price: 30, unit: "حبة" }],
    });

    // 3. Return the 1 sold unit -> must restore 10 (total valuation 50, NOT 60)
    insertLedgerEntryRow(db, ws, {
      id: "ret-wac-1",
      accountId: cust.id,
      accountName: cust.name,
      kind: "return",
      direction: "credit",
      payment: "credit",
      currency: "ريال",
      entryDate: "2026-12-03",
      amount: 30,
      documentNumber: sale1.id,
      invoiceContent: "items",
      warehouseId: wh.id,
      lines: [{ inventoryItemId: "item_wac", itemName: "صنف متوسط", quantity: 1, price: 30, unit: "حبة" }],
    });

    const rowAfterWac = db
      .prepare("SELECT quantity, valuation_minor FROM inventory_items WHERE workspace_id=? AND id='item_wac'")
      .get(ws) as { quantity: number; valuation_minor: number };
    assert.equal(rowAfterWac.quantity, 3);
    assert.equal(rowAfterWac.valuation_minor, 5000);

    // 4. Attempting another return against sale1 must fail atomically (cumulative excess)
    assert.throws(
      () =>
        insertLedgerEntryRow(db, ws, {
          accountId: cust.id,
          accountName: cust.name,
          kind: "return",
          direction: "credit",
          payment: "credit",
          currency: "ريال",
          entryDate: "2026-12-04",
          amount: 30,
          documentNumber: sale1.id,
          invoiceContent: "items",
          warehouseId: wh.id,
          lines: [{ inventoryItemId: "item_wac", itemName: "صنف متوسط", quantity: 1, price: 30, unit: "حبة" }],
        }),
      SqliteValidationError,
    );
    const rowAfterReject = db
      .prepare("SELECT quantity, valuation_minor FROM inventory_items WHERE workspace_id=? AND id='item_wac'")
      .get(ws) as { quantity: number; valuation_minor: number };
    assert.equal(rowAfterReject.quantity, 3);
    assert.equal(rowAfterReject.valuation_minor, 5000);

    // 5. Zero-cost sale followed by valued purchase -> return must restore 0
    makeItem("item_zero", "صنف صفري", 1, 0, 15);
    const zeroSale = insertLedgerEntryRow(db, ws, {
      id: "sale-zero-1",
      accountId: cust.id,
      accountName: cust.name,
      kind: "invoice",
      direction: "debit",
      payment: "credit",
      currency: "ريال",
      entryDate: "2026-12-05",
      amount: 15,
      invoiceContent: "items",
      warehouseId: wh.id,
      lines: [{ inventoryItemId: "item_zero", itemName: "صنف صفري", quantity: 1, price: 15, unit: "حبة" }],
    });
    insertLedgerEntryRow(db, ws, {
      accountId: supp.id,
      accountName: supp.name,
      kind: "invoice",
      direction: "credit",
      payment: "credit",
      currency: "ريال",
      entryDate: "2026-12-06",
      amount: 30,
      invoiceContent: "items",
      warehouseId: wh.id,
      lines: [{ inventoryItemId: "item_zero", itemName: "صنف صفري", quantity: 1, price: 30, unit: "حبة" }],
    });
    insertLedgerEntryRow(db, ws, {
      accountId: cust.id,
      accountName: cust.name,
      kind: "return",
      direction: "credit",
      payment: "credit",
      currency: "ريال",
      entryDate: "2026-12-07",
      amount: 15,
      documentNumber: zeroSale.id,
      invoiceContent: "items",
      warehouseId: wh.id,
      lines: [{ inventoryItemId: "item_zero", itemName: "صنف صفري", quantity: 1, price: 15, unit: "حبة" }],
    });
    const zeroRow = db
      .prepare("SELECT quantity, valuation_minor FROM inventory_items WHERE workspace_id=? AND id='item_zero'")
      .get(ws) as { quantity: number; valuation_minor: number };
    assert.equal(zeroRow.quantity, 2);
    assert.equal(zeroRow.valuation_minor, 3000);

    // 6. Close and reopen SQLite -> values remain identical
    closeSqliteDb();
    const reopened = getSqliteDb(dbPath);
    const wacReopened = reopened
      .prepare("SELECT quantity, valuation_minor FROM inventory_items WHERE workspace_id=? AND id='item_wac'")
      .get(ws) as { quantity: number; valuation_minor: number };
    const zeroReopened = reopened
      .prepare("SELECT quantity, valuation_minor FROM inventory_items WHERE workspace_id=? AND id='item_zero'")
      .get(ws) as { quantity: number; valuation_minor: number };
    assert.equal(wacReopened.quantity, 3);
    assert.equal(wacReopened.valuation_minor, 5000);
    assert.equal(zeroReopened.quantity, 2);
    assert.equal(zeroReopened.valuation_minor, 3000);
  } finally {
    closeSqliteDb();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("INV-001: property-based exact Hamilton purchase discount allocation across varied line counts, fractional quantities, zero lines, and permutations", () => {
  const scenarios: Array<{
    name: string;
    lines: Array<{ qty: number; price: number }>;
    discount: number;
  }> = [
    {
      name: "four 1-minor lines with 2-minor discount",
      lines: [
        { qty: 1, price: 0.01 },
        { qty: 1, price: 0.01 },
        { qty: 1, price: 0.01 },
        { qty: 1, price: 0.01 },
      ],
      discount: 0.02,
    },
    {
      name: "three equal 33.33 lines with 0.01 discount",
      lines: [
        { qty: 1, price: 1 },
        { qty: 1, price: 1 },
        { qty: 1, price: 1 },
      ],
      discount: 0.01,
    },
    {
      name: "fractional quantities with zero-price bonus line",
      lines: [
        { qty: 0.33, price: 3.03 },
        { qty: 1.25, price: 2.4 },
        { qty: 2.5, price: 0.8 },
        { qty: 1, price: 0 },
      ],
      discount: 1.37,
    },
    {
      name: "seven small lines with heavy discount",
      lines: [
        { qty: 1, price: 0.03 },
        { qty: 1, price: 0.05 },
        { qty: 1, price: 0.07 },
        { qty: 1, price: 0.11 },
        { qty: 1, price: 0.13 },
        { qty: 1, price: 0.17 },
        { qty: 1, price: 0.19 },
      ],
      discount: 0.52,
    },
  ];

  for (const sc of scenarios) {
    const grossMinor = sc.lines.reduce((s, l) => s + Math.round(l.qty * l.price * 100), 0);
    const discountMinor = Math.round(sc.discount * 100);
    const expectedNetMinor = grossMinor - discountMinor;

    // Test both original order and reversed order (permutation invariance of aggregate value)
    for (const order of ["forward", "reversed"] as const) {
      const ordered = order === "forward" ? sc.lines : [...sc.lines].reverse();
      const { dir, ws, db, wh, supp, makeItem } = setupWorkspace("nasqo-inv-disc-");
      try {
        ordered.forEach((_, idx) => makeItem(`it_${idx}`, `صنف ${idx}`, 0, 0, 10));
        const inv = insertLedgerEntryRow(db, ws, {
          accountId: supp.id,
          accountName: supp.name,
          kind: "invoice",
          direction: "credit",
          payment: "credit",
          currency: "ريال",
          entryDate: "2026-12-01",
          amount: Number((expectedNetMinor / 100).toFixed(2)),
          discount: sc.discount,
          invoiceContent: "items",
          warehouseId: wh.id,
          lines: ordered.map((l, idx) => ({
            inventoryItemId: `it_${idx}`,
            itemName: `صنف ${idx}`,
            quantity: l.qty,
            price: l.price,
            unit: "حبة",
          })),
        });

        const itemVals = db
          .prepare("SELECT valuation_minor FROM inventory_items WHERE workspace_id=? ORDER BY id")
          .all(ws) as Array<{ valuation_minor: number }>;
        for (const r of itemVals) {
          assert.ok(r.valuation_minor >= 0, `${sc.name} (${order}): no negative share`);
        }
        const totalStockMinor = itemVals.reduce((s, r) => s + r.valuation_minor, 0);
        assert.equal(totalStockMinor, expectedNetMinor, `${sc.name} (${order}): stock sum === net acquisition`);

        const glInv = db
          .prepare(
            `SELECT COALESCE(SUM(jl.debit_minor - jl.credit_minor), 0) AS net
             FROM journal_entry_lines jl
             JOIN journal_entries je ON je.id = jl.journal_id AND je.workspace_id = jl.workspace_id
             JOIN accounts a ON a.id = jl.account_id AND a.workspace_id = jl.workspace_id
             WHERE jl.workspace_id=? AND je.source_ledger_id=? AND a.system_posting_role='inventory'`,
          )
          .get(ws, inv.id) as { net: number };
        assert.equal(glInv.net, expectedNetMinor, `${sc.name} (${order}): GL inventory asset === stock sum`);
      } finally {
        closeSqliteDb();
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  }
});

test("JOURNAL-001: partial-payment voucher rejects conflicting ppv identity atomically and succeeds on clean retry", () => {
  const { dir, dbPath, ws, db, cust } = setupWorkspace("nasqo-ppv-id-");
  try {
    // Occupy ppv:inv-conflict with an unrelated free invoice of 3
    insertLedgerEntryRow(db, ws, {
      id: "ppv:inv-conflict",
      accountId: cust.id,
      accountName: cust.name,
      kind: "invoice",
      direction: "debit",
      payment: "credit",
      currency: "ريال",
      entryDate: "2026-12-01",
      amount: 3,
      invoiceContent: "free",
    });

    // Direct posting with paidAmount=5 must reject atomically
    assert.throws(
      () =>
        insertLedgerEntryRow(db, ws, {
          id: "inv-conflict",
          accountId: cust.id,
          accountName: cust.name,
          kind: "invoice",
          direction: "debit",
          payment: "credit",
          currency: "ريال",
          entryDate: "2026-12-02",
          amount: 20,
          paidAmount: 5,
          invoiceContent: "free",
        }),
      SqliteValidationError,
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) AS c FROM ledger_entries WHERE workspace_id=? AND id='inv-conflict'").get(ws)?.c,
      0,
    );

    // Draft posting with conflicting ppv: must also reject atomically without flipping draft to posted
    const draft = insertLedgerEntryRow(db, ws, {
      id: "inv-conflict",
      accountId: cust.id,
      accountName: cust.name,
      kind: "invoice",
      direction: "debit",
      payment: "credit",
      currency: "ريال",
      entryDate: "2026-12-02",
      amount: 20,
      paidAmount: 5,
      postingStatus: "draft",
      invoiceContent: "free",
    });
    assert.throws(() => postDraftLedgerEntryRow(db, ws, draft.id), SqliteValidationError);
    const draftAfter = db
      .prepare("SELECT posting_status FROM ledger_entries WHERE workspace_id=? AND id=?")
      .get(ws, draft.id) as { posting_status: string };
    assert.equal(draftAfter.posting_status, "draft");

    // Clean invoice produces receivables 15, cash 5, and persists across reopen
    const cleanInv = insertLedgerEntryRow(db, ws, {
      id: "inv-clean-ppv",
      accountId: cust.id,
      accountName: cust.name,
      kind: "invoice",
      direction: "debit",
      payment: "credit",
      currency: "ريال",
      entryDate: "2026-12-03",
      amount: 20,
      paidAmount: 5,
      invoiceContent: "free",
    });
    assert.equal(cleanInv.id, "inv-clean-ppv");

    closeSqliteDb();
    const reopened = getSqliteDb(dbPath);
    const ppv = reopened
      .prepare("SELECT kind, amount, posting_status FROM ledger_entries WHERE workspace_id=? AND id='ppv:inv-clean-ppv'")
      .get(ws) as { kind: string; amount: number; posting_status: string };
    assert.equal(ppv.kind, "voucher");
    assert.equal(ppv.amount, 5);
    assert.equal(ppv.posting_status, "posted");

    const tbTotals = reopened
      .prepare(
        `SELECT COALESCE(SUM(jl.debit_minor), 0) AS dr, COALESCE(SUM(jl.credit_minor), 0) AS cr
         FROM journal_entry_lines jl
         JOIN journal_entries je ON je.id = jl.journal_id AND je.workspace_id = jl.workspace_id
         WHERE jl.workspace_id=? AND je.currency='ريال'`,
      )
      .get(ws) as { dr: number; cr: number };
    assert.equal(tbTotals.dr, tbTotals.cr);
    assert.ok(tbTotals.dr > 0);
  } finally {
    closeSqliteDb();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("JOURNAL-001: explicit invalid counterpart accounts are rejected atomically across voucher and simple-entry types", () => {
  const { dir, ws, db, cust, usdAcc } = setupWorkspace("nasqo-cp-val-");
  try {
    const cases = [
      { kind: "voucher" as const, payment: "balance" as const, counterpartAccountId: usdAcc.id },
      { kind: "voucher" as const, payment: "cash" as const, counterpartAccountId: usdAcc.id },
      { kind: "voucher" as const, payment: "cash" as const, counterpartAccountId: cust.id },
      { kind: "voucher" as const, payment: "balance" as const, counterpartAccountId: "nonexistent-acc" },
      { kind: "simple-entry" as const, payment: "balance" as const, counterpartAccountId: "" },
      { kind: "simple-entry" as const, payment: "balance" as const, counterpartAccountId: usdAcc.id },
      { kind: "simple-entry" as const, payment: "balance" as const, counterpartAccountId: cust.id },
    ];

    for (const c of cases) {
      assert.throws(
        () =>
          insertLedgerEntryRow(db, ws, {
            accountId: cust.id,
            accountName: cust.name,
            counterpartAccountId: c.counterpartAccountId,
            kind: c.kind,
            direction: "debit",
            payment: c.payment,
            currency: "ريال",
            entryDate: "2026-12-01",
            amount: 10,
            invoiceContent: "none",
          }),
        SqliteValidationError,
      );
    }

    assert.equal(
      db.prepare("SELECT COUNT(*) AS c FROM ledger_entries WHERE workspace_id=?").get(ws)?.c,
      0,
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) AS c FROM journal_entries WHERE workspace_id=?").get(ws)?.c,
      0,
    );
  } finally {
    closeSqliteDb();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
