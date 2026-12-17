import { test, expect } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { prepareOperationalReference, verifyBrowserNoPageErrors } from "./reference-current-contracts";

test.use({
  viewport: { width: 393, height: 852 },
  deviceScaleFactor: 1,
  hasTouch: true,
});

const API = "/api/db/workspace/local-erp-workspace";

function buildBrowserFixtureSqliteBase64(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nasqo-e2e-curr-"));
  const p = path.join(dir, "legacy.sqlite");
  try {
    const db = new DatabaseSync(p);
    db.exec(`
      CREATE TABLE currencies (id INTEGER PRIMARY KEY, name TEXT, sympol TEXT, amount REAL, amount2 REAL, name2 TEXT);
      CREATE TABLE boxes (id INTEGER PRIMARY KEY, name TEXT, cur INTEGER);
      CREATE TABLE customers (
        id INTEGER PRIMARY KEY, name TEXT, details TEXT, type INTEGER, phone TEXT,
        lim REAL, phon TEXT, msg INTEGER, msgway INTEGER, cur INTEGER
      );
      CREATE TABLE stores (id INTEGER PRIMARY KEY, name TEXT, details TEXT, state INTEGER);
      CREATE TABLE cboxes (id INTEGER PRIMARY KEY, name TEXT, details TEXT, cur INTEGER, state INTEGER);
      CREATE TABLE products (
        id INTEGER PRIMARY KEY, name TEXT, unit TEXT, cost REAL, price REAL, price2 REAL,
        barcode TEXT, bstate INTEGER, cur_id INTEGER, defunit INTEGER
      );
      CREATE TABLE input_move (
        id INTEGER PRIMARY KEY, per_id INTEGER, bill_type INTEGER, dain REAL, madin REAL,
        cur INTEGER, curprice REAL, details TEXT, bill TEXT, date TEXT, cboxid INTEGER,
        bstate INTEGER, sender TEXT, recever TEXT, comp TEXT, discount REAL, bonus REAL
      );
      CREATE TABLE bill_details (
        id INTEGER PRIMARY KEY, bill_id INTEGER, prod_id INTEGER, store_id INTEGER,
        amount REAL, price REAL, total REAL, unit TEXT, unitnum INTEGER, bstate INTEGER
      );
      CREATE TABLE users (id INTEGER PRIMARY KEY, uname TEXT, pass TEXT);
    `);

    db.prepare("INSERT INTO currencies VALUES (1, 'ريال', 'YER', 1, 1, 'YER')").run();
    db.prepare("INSERT INTO currencies VALUES (4, 'سعودي', 'SAR', 140, 140, 'SAR')").run();
    db.prepare("INSERT INTO currencies VALUES (5, 'دولار', 'USD', 530, 530, 'USD')").run();
    db.prepare("INSERT INTO currencies VALUES (6, 'درهم', 'AED', 1, 1, 'AED')").run();

    db.prepare("INSERT INTO boxes VALUES (1, 'المبيعات', 1)").run();
    db.prepare("INSERT INTO boxes VALUES (2, 'الموردون', 1)").run();

    const insP = db.prepare("INSERT INTO customers VALUES (?, ?, '', ?, ?, 0, ?, 0, 0, 1)");
    insP.run(101, "مورد تاريخي متعدد", 2, "777100101", "777100101");
    insP.run(102, "مشتريات نقدية تاريخية", 2, "777100102", "777100102");
    insP.run(103, "مبيعات المعرض", 1, "777100103", "777100103");

    db.prepare("INSERT INTO stores VALUES (1, 'المخزن الرئيسي', '', 1)").run();
    db.prepare("INSERT INTO cboxes VALUES (1, 'الصندوق الرئيسي', '', 1, 1)").run();
    db.prepare("INSERT INTO users VALUES (1, 'admin', '1')").run();

    const insM = db.prepare("INSERT INTO input_move VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, '', '', '', 0, 0)");
    let id = 1;
    // Supplier 101: 100 YER + 10 SAR (curprice=142) + 10 SAR (curprice=0 -> catalog 140) + 20 AED (unverified rate=1) + 4 rows undefined ID 2
    insM.run(id, 101, 3, 0, 100, 1, 1, "توريد بالريال", "B1", "2026-10-10", 0); id++;
    insM.run(id, 101, 3, 0, 10, 4, 142, "توريد سعودي موثق بالمستند", "B2", "2026-10-11", 0); id++;
    insM.run(id, 101, 3, 0, 10, 4, 0, "توريد سعودي بسعر الدليل", "B3", "2026-10-12", 0); id++;
    insM.run(id, 101, 3, 0, 20, 6, 0, "توريد درهم بدون سعر صرف", "B4", "2026-10-13", 0); id++;
    for (let k = 0; k < 4; k += 1) {
      insM.run(id, 101, 3, 0, 250, 2, 0, `عملة غير معرفة 2 #${k + 1}`, `U2-${k}`, "2026-10-14", 0);
      id++;
    }
    // Cash Supplier 102: USD 10*535 + 3 rows undefined ID 3
    insM.run(id, 102, 3, 10, 10, 5, 535, "نقدي دولار", "C1", "2026-10-15", 1); id++;
    for (let k = 0; k < 3; k += 1) {
      insM.run(id, 102, 3, 100, 0, 3, 0, `عملة غير معرفة 3 #${k + 1}`, `U3-${k}`, "2026-10-16", 0);
      id++;
    }
    // Sales 103: 500 YER + 5 USD (535)
    insM.run(id, 103, 2, 500, 0, 1, 1, "مبيعات محلية", "S1", "2026-10-17", 0); id++;
    insM.run(id, 103, 2, 5, 0, 5, 535, "مبيعات دولار", "S2", "2026-10-18", 0); id++;

    db.close();
    return Buffer.from(fs.readFileSync(p)).toString("base64");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("Historical currency filtering, local-currency reconciliation, and undefined IDs 2 & 3 across Web UI", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  await prepareOperationalReference(page, baseURL);

  const b64 = buildBrowserFixtureSqliteBase64();
  const headers = { "content-type": "application/json", "x-nasqo-csrf": "1" };
  const prepRes = await page.request.post(`${API}/restore/prepare`, { headers, data: {} });
  expect(prepRes.ok()).toBe(true);
  const { token } = (await prepRes.json()) as { token: string };

  const importRes = await page.request.post(`${API}/import/sqlite-legacy`, {
    headers,
    data: {
      base64: b64,
      fileName: "legacy-curr.sqlite",
      mode: "restore",
      replaceExisting: true,
      restoreToken: token,
      groupCategories: { "1": "sales", "2": "purchases" },
    },
  });
  expect(importRes.ok()).toBe(true);
  const importPayload = await importRes.json();
  expect(importPayload.bundle.ledger).toHaveLength(14);

  // 1. Home screen exposes unresolved historical currencies alert
  await page.goto("/?autostart=1", { waitUntil: "networkidle" });
  await expect(page.getByTestId("home-freshness")).toContainText("محدّث من السجلات", { timeout: 30_000 });
  await expect(page.getByTestId("home-alerts")).toContainText("غير معرّفة");

  // 2. Purchases screen: unresolved banner + all 3 modes without summing incompatible currencies
  await page.getByTestId("home-module-purchases").tap();
  await expect(page.getByTestId("purchases-screen")).toBeVisible();
  await expect(page.getByTestId("purchases-unresolved-banner")).toContainText("عملة غير معرّفة (2)");
  await expect(page.getByTestId("purchases-unresolved-banner")).toContainText("عملة غير معرّفة (3)");

  await page.getByTestId("purchases-toggle-filters").tap();
  const purCurrSelect = page.getByTestId("purchases-currency-select");
  await purCurrSelect.selectOption("مصارفة الكل بعملة ريال");
  // Expected credit for supplier 101: 100 + 10*142 (1420) + 10*140 (1400) = 2,920 YER (AED 20 & ID2 excluded safely)
  await expect(page.getByRole("button", { name: "فتح كشف مورد تاريخي متعدد", exact: true })).toContainText("2,920 ريال");

  // 3. Credit Supplier statement: switch specific / all / reconciliation + unresolved disclosure
  await page.getByRole("button", { name: "فتح كشف مورد تاريخي متعدد", exact: true }).tap();
  await expect(page.getByTestId("supplier-screen")).toBeVisible();

  await page.getByTestId("supplier-toggle-filters").tap();
  const supSelect = page.getByTestId("supplier-currency-select");
  await supSelect.selectOption("جميع العملات بدون مصارفة");
  await expect(page.getByTestId("supplier-currency-disclosure")).toContainText("عملة غير معرّفة (2)");

  await supSelect.selectOption("مصارفة الكل بعملة ريال");
  await expect(page.getByTestId("supplier-currency-disclosure")).toContainText("درهم");
  await expect(page.getByTestId("supplier-currency-disclosure")).toContainText("عملة غير معرّفة (2)");
  await expect(page.getByTestId("supplier-screen")).toContainText("2,920");

  await supSelect.selectOption("عملة غير معرّفة (2)");
  await expect(page.getByTestId("supplier-screen").locator(".transaction-card")).toHaveCount(4);

  // 4. Cash Supplier statement: reconciliation active + unresolved ID 3 disclosure
  await page.getByRole("button", { name: "رجوع", exact: true }).first().tap();
  await page.getByRole("button", { name: "فتح كشف مشتريات نقدية تاريخية", exact: true }).tap();
  await expect(page.getByTestId("cash-statement-screen")).toBeVisible();
  await expect(page.getByTestId("cash-currency-disclosure")).toContainText("عملة غير معرّفة (3)");

  const cashTrigger = page.getByTestId("cash-currency-trigger");
  await cashTrigger.tap();
  await page.getByTestId("cash-currency-menu").getByRole("option", { name: "مصارفة الكل بعملة ريال", exact: true }).tap();
  await expect(cashTrigger).toHaveText("مصارفة الكل بعملة ريال");
  await expect(page.getByTestId("cash-statement-screen")).toContainText("5,350");

  await verifyBrowserNoPageErrors(page);
});
