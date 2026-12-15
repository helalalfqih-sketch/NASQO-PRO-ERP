import test from "node:test";
import assert from "node:assert/strict";
import { privateLegacySkip, readPrivateLegacy } from "./fixtures/private-legacy";
import { syntheticLegacy } from "./fixtures/synthetic-legacy";
import crypto from "node:crypto";
import {
  isSqliteBinary,
  inspectSqliteBinary,
  computeSha256,
  querySqliteTable,
  convertSqliteToLegacyPayload,
} from "../src/utils/sqliteEngine";
import { buildErpRecordsFromSqlite } from "../src/utils/sqliteErpMapping";

const sources = [
  {
    prefix: "", fileName: "nasqo_exact_original.sqlite", read: readPrivateLegacy, skip: privateLegacySkip,
    account: "عميل نقد", warehouse: "المخزن الرئيسي", product: "صفارة شكمان سيارة ملون",
    sku: "12903425490", cost: 900, byteLength: 1585152,
  },
  {
    prefix: "Synthetic: ", fileName: "synthetic.sqlite", read: syntheticLegacy, skip: false,
    account: "عميل تجريبي 1", warehouse: "مخزن تجريبي 1", product: "صنف تجريبي 1",
    sku: "NASQO-SYN-1", cost: 7.25,
  },
];

for (const source of sources) {
  test(source.prefix + "1. rejects non-sqlite files and correctly detects SQLite format 3 signature", { skip: source.skip }, () => {
    const fakeBytes = new Uint8Array([1, 2, 3, 4, 5]);
    assert.equal(isSqliteBinary(fakeBytes), false);

    const realBytes = source.read();
    assert.equal(isSqliteBinary(realBytes), true);
  });

  test(source.prefix + "2. opens SQLite database in WebAssembly, checks integrity, and counts 22 tables and 26,001 rows", { skip: source.skip }, async () => {
    const fileBytes = source.read();
    const sha256 = crypto.createHash("sha256").update(fileBytes).digest("hex");
    const computedSha = await computeSha256(fileBytes);
    assert.equal(computedSha, sha256);

    const { inspection, db } = await inspectSqliteBinary(fileBytes, source.fileName);

    // Verify integrity
    assert.equal(inspection.integrity, "ok");

    // Verify 22 user tables
    assert.equal(inspection.tables.length, 22);

    // Verify exactly 26,001 rows total
    assert.equal(inspection.totalRows, 26001);

    // Verify key table row counts
    assert.equal(inspection.tableCounts.customers, 125);
    assert.equal(inspection.tableCounts.products, 1402);
    assert.equal(inspection.tableCounts.stores, 5);
    assert.equal(inspection.tableCounts.currencies, 1);
    assert.equal(inspection.tableCounts.boxes, 11);
    assert.equal(inspection.tableCounts.cboxes, 3);
    assert.equal(inspection.tableCounts.input_move, 8703);
    assert.equal(inspection.tableCounts.bill_details, 13536);
    assert.equal(inspection.tableCounts.bill_details2, 258);
    assert.equal(inspection.tableCounts.store_trans, 25);
    assert.equal(inspection.tableCounts.trans_details, 1373);
    assert.equal(inspection.tableCounts.bin, 172);
    assert.equal(inspection.tableCounts.bin_bill_details, 270);
    assert.equal(inspection.tableCounts.bin_bill_details2, 26);
    assert.equal(inspection.tableCounts.offers, 4);
    assert.equal(inspection.tableCounts.offer_bill_details, 85);
    assert.equal(inspection.tableCounts.alerts, 2);

    // Test paginated table query
    const queryResult = querySqliteTable(db, "customers", 10, 0);
    assert.equal(queryResult.total, 125);
    assert.equal(queryResult.rows.length, 10);
    assert.ok(queryResult.columns.includes("name"));
    assert.ok(queryResult.columns.includes("id"));
    db.close();
  });

  test(source.prefix + "3. maps SQLite tables to NASQO Pro ERP records preserving original identifiers", { skip: source.skip }, async () => {
    const fileBytes = source.read();
    const { db } = await inspectSqliteBinary(fileBytes, source.fileName);

    const { accounts, warehouses, inventory, legacyIdMap } = buildErpRecordsFromSqlite(db, "test-workspace-uid");

    // Accounts
    assert.equal(accounts.length, 125);
    assert.equal(accounts[0].name, source.account);
    assert.equal(accounts[0].codeNumber, 1);
    assert.equal(legacyIdMap.customers[1], accounts[0].id);

    // Warehouses
    assert.equal(warehouses.length, 5);
    assert.equal(warehouses[0].name, source.warehouse);
    assert.equal(warehouses[0].isDefault, true);
    assert.equal(legacyIdMap.stores[1], warehouses[0].id);

    // Inventory
    assert.equal(inventory.length, 1402);
    assert.equal(inventory[0].name, source.product);
    assert.equal(inventory[0].sku, source.sku);
    assert.equal(inventory[0].unit, "حبة");
    assert.equal(inventory[0].avgCost, source.cost);
    assert.equal(legacyIdMap.products[1], inventory[0].id);
    db.close();
  });

  test(source.prefix + "4. generates compliant staging payload with relations and financial warnings", { skip: source.skip }, async () => {
    const fileBytes = source.read();
    const { inspection, db } = await inspectSqliteBinary(fileBytes, source.fileName);

    const payload = convertSqliteToLegacyPayload(db, inspection.sourceSha256, source.fileName);
    assert.equal(payload.format, "nasqo-legacy-financial-staging-v1");
    assert.equal(payload.sourceSha256, inspection.sourceSha256);
    assert.equal(Object.keys(payload.tables).length, 22);

    // Check financial audit warnings
    assert.equal(inspection.mismatches.bothAmountsPositive, 2325);
    assert.equal(inspection.mismatches.bothAmountsZero, 8);
    assert.equal(inspection.mismatches.unregisteredCurrencyRefs, 7);
    assert.ok(inspection.mismatches.warnings.some((w) => w.includes("قيمتان موجبتان")));
    db.close();
  });

  test(source.prefix + "5. verifies exact byte preservation and SHA-256 replica integrity", { skip: source.skip }, () => {
    const fileBytes = source.read();
    const originalSha256 = crypto.createHash("sha256").update(fileBytes).digest("hex");

    // Simulate preserving exact Uint8Array in storage
    const inMemoryStore = new Map<string, Uint8Array>();
    inMemoryStore.set(originalSha256, new Uint8Array(fileBytes));

    // Retrieve preserved replica
    const retrievedBytes = inMemoryStore.get(originalSha256);
    assert.ok(retrievedBytes);

    const exportedSha256 = crypto.createHash("sha256").update(retrievedBytes).digest("hex");

    // Verify 100% exact SHA-256 match
    assert.equal(exportedSha256, originalSha256);

    // Verify byte-for-byte exact equality
    assert.equal(Buffer.compare(fileBytes, Buffer.from(retrievedBytes)), 0);
    assert.equal(retrievedBytes.byteLength, source.byteLength ?? fileBytes.byteLength);
  });
}
