import assert from "node:assert/strict";
import test from "node:test";
import {
  closeSqliteDb, ensureEmptyWorkspace, getInventoryMovementsReport, getSqliteDb,
} from "../server/sqliteDb.ts";
import { captureWorkspaceSnapshot } from "../server/workspaceSnapshot.ts";

const ws = "inventory-grouping";
const january = { fromDate: "2026-01-01", toDate: "2026-01-31", currency: "ريال" };

function fixture(t, warehouses, items) {
  const db = getSqliteDb(":memory:");
  t.after(() => closeSqliteDb());
  ensureEmptyWorkspace(db, ws);
  db.prepare(`INSERT INTO accounts(id,workspace_id,name,category,created_at,updated_at)
    VALUES ('party',?,'اختبار','shop','','')`).run(ws);
  for (const id of warehouses) {
    db.prepare(`INSERT INTO warehouses(id,workspace_id,name,created_at,updated_at)
      VALUES (?,?,?,'','')`).run(id,ws,id);
  }
  for (const id of items) {
    db.prepare(`INSERT INTO inventory_items(id,workspace_id,name,warehouse_id,quantity_unverified,avg_cost,created_at,updated_at)
      VALUES (?,?,?,?,1,10,'','')`).run(id,ws,id,warehouses[0]);
  }
  let number = 0;
  // Historical lines may reference more than one warehouse for the same item.
  function document(item, warehouse, date, type, qty) {
    const price = [2,4].includes(type) ? 15 : 10;
    const id = "doc-" + (++number);
    db.prepare(`INSERT INTO ledger_entries
      (id,workspace_id,account_id,account_name,kind,type_label,payment,direction,amount,warehouse_id,
       invoice_content,entry_number,entry_date,doc_type,source_origin,created_at_ms)
      VALUES (?,?,'party','اختبار',?,'اختبار','credit',?,?,?,'items',?,?,?,'legacy',?)`)
      .run(id,ws,type<4?"invoice":"return",[2,5].includes(type)?"debit":"credit",
        price*qty,warehouse,number,date,type,Date.parse(date));
    db.prepare(`INSERT INTO invoice_lines(workspace_id,entry_id,inventory_item_id,warehouse_id,item_name,quantity,price,total)
      VALUES (?,?,?,?,?,?,?,?)`).run(ws,id,item,warehouse,item,qty,price,qty*price);
  }
  function transfer(item, from, to, date, qty) {
    const tx = db.prepare(`INSERT INTO stock_transfers(workspace_id,from_warehouse_id,to_warehouse_id,transfer_date)
      VALUES (?,?,?,?)`).run(ws,from,to,date);
    db.prepare(`INSERT INTO stock_transfer_lines(workspace_id,transfer_id,inventory_item_id,quantity)
      VALUES (?,?,?,?)`).run(ws,tx.lastInsertRowid,item,qty);
  }
  return { db, document, transfer, report: options => getInventoryMovementsReport(db,ws,options) };
}

test("inventory report preserves row order and rolls prior transfers, dates and returns into exact warehouse totals", t => {
  const { db, document, transfer, report } = fixture(t, ["main","branch","alt"], ["A","B","C","D"]);
  document("A","main","2025-12-29",3,10);
  document("B","branch","2025-12-29",3,5);
  document("C","branch","2025-12-29",3,4);
  transfer("A","main","branch","2025-12-31",3);
  document("A","branch","2026-01-01",2,2);
  document("B","main","2026-01-01",3,2);
  transfer("A","main","alt","2026-01-14",2);
  transfer("C","branch","main","2026-01-14",1);
  document("A","branch","2026-01-31",4,1);
  document("B","main","2026-01-31",5,1);
  document("A","main","2026-02-01",3,20);

  const before = captureWorkspaceSnapshot(db,ws).sha256;
  const all = report(january);
  assert.deepEqual(all.warehouseStocks.map(s => [s.inventoryItemId,s.warehouseId,s.netComputedQty]), [
    ["A","branch",-1], ["B","main",1], ["A","alt",2], ["C","main",1], ["A","main",-2], ["C","branch",-1],
  ]);
  assert.deepEqual(all.itemRows.map(r => [r.id,r.openingQty,r.buyQty,r.sellQty,r.availableQty,r.remainingValue]), [
    ["D",0,0,0,0,0], ["C",4,0,0,4,40], ["B",5,1,0,6,60], ["A",10,0,1,9,90],
  ]);
  assert.equal(all.totals.totalRemainingValue,190);
  assert.equal(all.totals.totalSales,15);
  assert.equal(all.totals.totalPurchases,10);
  assert.equal(all.totals.totalProfit,5);
  const warehouse = warehouseId => report({ ...january,warehouseId });
  assert.deepEqual(warehouse("main").itemRows.map(r => r.availableQty),[0,1,1,5]);
  assert.deepEqual(warehouse("branch").itemRows.map(r => r.availableQty),[0,3,5,2]);
  assert.deepEqual(warehouse("alt").itemRows.map(r => r.availableQty),[0,0,0,2]);
  assert.equal(report().totals.totalRemainingValue,390);
  assert.equal(captureWorkspaceSnapshot(db,ws).sha256,before);
});

test("historical item and warehouse IDs containing separators retain independent opening and current quantities", t => {
  const { document,report } = fixture(t, ["main","lot::main"], ["A","A::lot"]);
  document("A","lot::main","2025-12-31",3,6);
  document("A::lot","main","2025-12-31",3,4);
  document("A","lot::main","2026-01-01",2,2);
  document("A::lot","main","2026-01-01",2,1);
  const all = report(january);
  assert.deepEqual(all.itemRows.map(r => [r.id,r.openingQty,r.sellQty,r.availableQty]), [
    ["A::lot",4,1,3], ["A",6,2,4],
  ]);
  assert.equal(all.warehouseStocks.length,2);
  assert.equal(report({ ...january,warehouseId:"main" }).totals.totalRemainingValue,30);
  assert.equal(report({ ...january,warehouseId:"lot::main" }).totals.totalRemainingValue,40);
});

test("warehouse HTTP projection excludes foreign catalogue rows without losing prior or current movement", t => {
  const { db, document, transfer, report } = fixture(t, ["main", "branch"], ["A", "B", "C", "D"]);
  db.prepare("UPDATE inventory_items SET warehouse_id='branch' WHERE id='D'").run();
  document("A", "main", "2025-11-27", 3, 4);
  transfer("A", "main", "branch", "2025-12-02", 1);
  document("B", "branch", "2026-01-15", 3, 3);
  const scope = { ...january, warehouseId: "branch" };
  const before = captureWorkspaceSnapshot(db, ws).sha256;
  const projection = report({ ...scope, catalogScope: "warehouse" });
  assert.deepEqual(projection.itemRows.map(row => [row.id, row.availableQty]), [["D", 0], ["B", 3], ["A", 1]]);
  assert.equal(projection.anomalies.unverifiedItemsCount, 3);
  assert.equal(report(scope).itemRows.length, 4); // internal full matrix for reconciliation
  assert.equal(captureWorkspaceSnapshot(db, ws).sha256, before);
});
