import assert from "node:assert/strict";
import test from "node:test";
import { computeBalanceSheet } from "../src/erp.ts";
import type { InventoryItemRecord } from "../src/types.ts";

function item(id: string, currencyCode: string | undefined, value: number): InventoryItemRecord {
  return {id, currencyCode, ownerId: "synthetic", name: id, unit: "unit", quantity: 1, avgCost: value, warehouseId: "warehouse"};
}

test("a selected stock currency excludes carrying values denominated in other currencies", () => {
  const inventory = [item("base-stock", "ريال", 90), item("foreign-stock", "دولار", 13)];
  const r = computeBalanceSheet([], [], inventory, {currency: "دولار", baseCurrency: "ريال"});
  assert.equal(r.inventoryValue, 13);
  assert.equal(r.inventoryReconciliation?.verifiedCount, 1);
  assert.equal(r.totalAssets, 13);
});

test("an empty foreign stock scope stays empty, even with legacy rows lacking currency", () => {
  const inventory = [item("legacy", undefined, 90)];
  assert.equal(computeBalanceSheet([], [], inventory, {currency: "دولار", baseCurrency: "ريال"}).inventoryValue, 0);
  assert.equal(computeBalanceSheet([], [], inventory, {currency: "ريال", baseCurrency: "ريال"}).inventoryValue, 90);
});

test("the calculated unverified estimate uses the same selected currency", () => {
  const inventory = [
    {...item("foreign-estimate", "دولار", 10), quantityUnverified: true, computedQuantity: 2},
    {...item("base-estimate", "ريال", 90), quantityUnverified: true, computedQuantity: 2},
  ];
  const r = computeBalanceSheet([], [], inventory, {currency: "دولار", baseCurrency: "ريال", includeUnverifiedInventory: true});
  assert.equal(r.inventoryValue, 20);
  assert.equal(r.inventoryReconciliation?.unverifiedCount, 1);
});
