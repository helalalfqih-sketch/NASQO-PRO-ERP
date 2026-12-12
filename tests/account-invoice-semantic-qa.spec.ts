import { mkdirSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { expect, test, type Page } from "@playwright/test";
import { businessToday } from "../src/utils/businessSetup";
import { prepareOperationalReference } from "./reference-current-contracts";

// Independent semantic-gap tests. Do not replace or weaken the original specs.
// ONLY the Playwright-configured ephemeral SQLite database is accessed or reset.
test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, deviceScaleFactor: 1 });
test.setTimeout(100_000);

const ws = "/api/db/workspace/local-erp-workspace";
const sqlFile = "test-results/playwright-test.sqlite";
const headers = { "X-NASQO-CSRF": "1" };
const out = "qa-evidence/account-invoice-semantic";
const tables = ["ledger_entries", "invoice_lines", "journal_entries",
  "journal_entry_lines", "issued_document_numbers", "accounts", "cashboxes"];

async function getWorkspace(page: Page) {
  const response = await page.request.get(ws);
  expect(response.status()).toBe(200);
  return response.json();
}

function verifiedSqlite() {
  const db = new DatabaseSync(sqlFile, { readOnly: true });
  try {
    expect(db.prepare("PRAGMA integrity_check").all()).toEqual([{ integrity_check: "ok" }]);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    return Object.fromEntries(tables.map(t => [
      t, db.prepare("SELECT * FROM " + t + " ORDER BY 1").all(),
    ]));
  } finally { db.close(); }
}

function financialOnly(rows: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(rows).filter(([k]) => k !== "accounts"));
}

function record(caseId: string, data: unknown) {
  mkdirSync(out, { recursive: true });
  writeFileSync(out + "/" + caseId + ".json", JSON.stringify(data, null, 2) + "\n");
}

async function openHome(page: Page) {
  await page.goto("/?autostart=1", { waitUntil: "networkidle" });
  await expect(page.getByTestId("home-freshness")).toContainText("محدّث من السجلات", { timeout: 30_000 });
  await expect(page.getByTestId("dashboard-screen")).toBeVisible();
}

test("third-reference-qa:29 / invoice content/payment/type and real opening balance", async ({ page, baseURL }) => {
  await prepareOperationalReference(page, baseURL);
  const before = verifiedSqlite();
  const config = await getWorkspace(page);
  await openHome(page);
  await page.getByTestId("home-nav-center-fab").tap();
  await page.getByTestId("home-quick-invoice").tap();
  const invoice = page.getByTestId("invoice-modal");
  await expect(invoice).toBeVisible();
  await expect(invoice.getByRole("radio", { name: "أصناف", exact: true })).toBeChecked();
  await expect(invoice.getByRole("radio", { name: "فاتورة شراء", exact: true })).toBeChecked();
  const expectedPayment = config.workspace.businessProfile.purchasePayment === "cash" ? "نقدي" : "آجل";
  await expect(invoice.getByRole("radio", { name: expectedPayment, exact: true })).toBeChecked();
  await invoice.getByRole("radio", { name: "حرة", exact: true }).check();
  await expect(invoice.getByRole("radio", { name: "أصناف", exact: true })).not.toBeChecked();
  await invoice.getByRole("radio", { name: "نقدي", exact: true }).check();
  await invoice.getByRole("radio", { name: "فاتورة بيع", exact: true }).check();
  await expect(invoice.getByRole("radio", { name: "فاتورة شراء", exact: true })).not.toBeChecked();
  await expect(invoice.getByRole("radio", { name: "نقدي", exact: true })).toBeChecked();
  await test.info().attach("invoice-groups", { body: await page.screenshot(), contentType: "image/png" });
  // A selection is a draft, never a posted financial transaction.
  expect(financialOnly(verifiedSqlite())).toEqual(financialOnly(before));
  await invoice.getByRole("button", { name: "إلغاء", exact: true }).tap();
  const unsaved = page.getByTestId("invoice-unsaved-dialog");
  await expect(unsaved).toBeVisible();
  await unsaved.getByRole("button", { name: "تجاهل التعديلات", exact: true }).tap();
  await expect(invoice).toBeHidden();
  expect(financialOnly(verifiedSqlite())).toEqual(financialOnly(before));
  await prepareOperationalReference(page, baseURL);
  await openHome(page);
  await page.getByTestId("home-module-purchases").tap();
  await page.getByRole("button", { name: "إضافة مورد أو عملية", exact: true }).tap();
  await page.getByTestId("purchase-create-menu").getByRole("menuitem", { name: "حساب جديد", exact: true }).tap();
  const form = page.getByTestId("account-form-extended");
  await expect(form).toBeVisible();
  await expect(form.getByRole("radio", { name: "SMS", exact: true })).toBeChecked();
  await expect(form.getByRole("radio", { name: "لا ترسل", exact: true })).toBeChecked();
  await expect(form.getByTestId("opening-balance-toggle")).not.toBeChecked();
  await expect(form.getByTestId("opening-balance-fields")).toBeHidden();
  await form.getByLabel("اسم الحساب", { exact: true }).fill("QA Opening 1250");
  await form.getByTestId("opening-balance-toggle").check();
  await expect(form.getByRole("radio", { name: "عليه", exact: true })).toBeChecked();
  await form.getByTestId("opening-balance-amount").fill("١٢٥٠");
  await form.getByRole("radio", { name: "له", exact: true }).check();
  await form.getByRole("button", { name: "حفظ", exact: true }).tap();
  await expect(form).toBeHidden();
  const account = (await getWorkspace(page)).accounts.filter((a: {name:string}) => a.name === "QA Opening 1250");
  expect(account).toEqual([expect.objectContaining({
    openingBalance: 1250, openingDirection: "credit", currency: "ريال", category: "purchases"
  })]);
  await page.reload({ waitUntil: "networkidle" });
  expect((await getWorkspace(page)).accounts.filter((a: {name:string}) => a.name === "QA Opening 1250")).toHaveLength(1);
  const persisted = verifiedSqlite();
  expect(JSON.stringify(persisted.accounts)).toContain("QA Opening 1250");
  record("third-29", {source: "integrated candidate 7bbc553", selectedDraftNotPosted: true,
    accountId: account[0].id, openingBalance: account[0].openingBalance,
    openingDirection: account[0].openingDirection, integrity: "ok", foreignKeys: 0});
});

test("fourth-reference-qa:33 / real account search, context edit, add-menu successor", async ({ page, baseURL }) => {
  await prepareOperationalReference(page, baseURL);
  const before = verifiedSqlite();
  const original = (await getWorkspace(page)).accounts.find((a: {name:string}) => a.name === "QA Indigo");
  expect(original?.id).toBeTruthy();
  await openHome(page);
  await page.getByTestId("home-nav-center-fab").tap();
  const sheet = page.getByTestId("home-quick-sheet");
  await expect(sheet.getByTestId("home-quick-invoice")).toBeInViewport();
  await sheet.getByTestId("home-quick-invoice").tap();
  const invoice = page.getByTestId("invoice-modal");
  await invoice.getByTestId("invoice-account-trigger").tap();
  const search = page.getByTestId("invoice-account-search");
  const options = page.getByTestId("invoice-account-list").getByRole("option");
  await search.fill("missing account 991");
  await expect(options).toHaveCount(0);
  await search.fill("QA Indigo");
  await expect(options).toHaveCount(1);
  await options.tap();
  await expect(invoice.getByTestId("invoice-account-trigger")).toContainText("QA Indigo");
  await invoice.getByTestId("invoice-account-trigger").tap();
  await page.getByTestId("invoice-account-add").tap();
  const manager = page.getByTestId("reference-account-manager");
  await expect(manager).toBeVisible();
  await manager.getByRole("button", { name: "تعديل QA Indigo", exact: true }).tap();
  const edit = page.getByTestId("account-form-extended");
  await expect(edit.getByRole("heading", { name: "تعديل بيانات حساب" })).toBeVisible();
  await edit.getByLabel("اسم الحساب", { exact: true }).fill("QA Indigo Reviewed");
  await edit.getByRole("button", { name: "حفظ", exact: true }).tap();
  await expect(edit).toBeHidden();
  await expect.poll(async () => (await getWorkspace(page)).accounts.find((a:{id:string}) => a.id === original.id)?.name)
    .toBe("QA Indigo Reviewed");
  expect(financialOnly(verifiedSqlite())).toEqual(financialOnly(before));
  const accountRows = verifiedSqlite().accounts as Record<string,unknown>[];
  expect(JSON.stringify(accountRows)).toContain("QA Indigo Reviewed");
  await test.info().attach("account-picker-editor", { body: await page.screenshot(), contentType: "image/png" });
  record("fourth-33", {source: "integrated candidate 7bbc553", originalId: original.id,
    savedId: original.id, savedName: "QA Indigo Reviewed", noFinancialPosting: true,
    accountSqlRows: accountRows.length, integrity: "ok", foreignKeys: 0});
});

test("seventh-reference-qa:192 / search, swap, invalid journaling never mutates SQLite", async ({ page, baseURL }) => {
  await prepareOperationalReference(page, baseURL);
  const before = verifiedSqlite();
  const initial = (await getWorkspace(page)).ledger;
  expect(initial).toHaveLength(2);
  await openHome(page);
  await page.getByTestId("home-action-journal").tap();
  const form = page.getByTestId("simple-entry-screen");
  await expect(form).toBeVisible();
  const choose = async (side:string, name:string) => {
    await form.getByTestId("simple-entry-" + side + "-account").tap();
    await page.getByTestId("simple-entry-" + side + "-search").fill(name);
    await page.getByRole("option").filter({ hasText:name }).tap();
  };
  await choose("from", "QA Indigo");
  await choose("to", "QA Copper");
  await form.getByTestId("simple-entry-swap").tap();
  await expect(form.getByTestId("simple-entry-from-account")).toContainText("QA Copper");
  await expect(form.getByTestId("simple-entry-to-account")).toContainText("QA Indigo");
  const amount = form.getByTestId("simple-entry-amount");
  const save = form.getByTestId("simple-entry-save");
  for (const invalid of ["٠", "-1"]) {
    await amount.fill(invalid);
    await save.tap();
    await expect(form.getByRole("alert")).toContainText("أدخل مبلغًا أكبر من صفر");
    expect(verifiedSqlite()).toEqual(before);
  }
  await choose("to", "QA Copper");
  await amount.fill("25");
  await save.tap();
  await expect(form.getByRole("alert")).toContainText("اختر حسابين مختلفين");
  expect(verifiedSqlite()).toEqual(before);
  await form.getByTestId("simple-entry-from-clear").tap();
  await save.tap();
  await expect(form.getByRole("alert")).toContainText("اختر حساب المصدر");
  expect(verifiedSqlite()).toEqual(before);
  await test.info().attach("journal-rejections", { body: await page.screenshot(), contentType: "image/png" });
  await page.reload({ waitUntil: "networkidle" });
  expect(verifiedSqlite()).toEqual(before);
  expect((await getWorkspace(page)).ledger).toEqual(initial);
  record("seventh-192", {source: "integrated candidate 7bbc553",
    attempts: ["arabic-zero", "negative-one", "same-account", "missing-source"],
    rejectedMutations: 0, ledgerRows: initial.length, integrity: "ok", foreignKeys: 0,
    persistedAfterReload: true});
});

test("eighth-reference-qa:189 / persisted two-line invoice, bilingual proof and zoom integrity", async ({ page, baseURL }) => {
  await prepareOperationalReference(page, baseURL);
  const seeded = await getWorkspace(page);
  const account = seeded.accounts.find((a:{name:string})=>a.name==="QA Copper");
  const warehouseId = seeded.workspace.userPreferences.defaultWarehouseId;
  expect(account?.id).toBeTruthy();
  expect(warehouseId).toBeTruthy();
  const post = await page.request.post(ws + "/ledger", {headers, data:{entry:{
    warehouseId, accountId: account.id, accountName:account.name,
    kind:"invoice",typeLabel:"فاتورة شراء نقدي",invoiceContent:"free",
    payment:"cash",direction:"credit",currency:"ريال",details:"QA-2LINE-MULTI",
    amount:3000,entryDate:businessToday("Asia/Aden"),
    lines:[
      {lineKind:"free",itemName:"QA ITEM ALPHA",quantity:1,price:1500,unit:"حبة",total:1500},
      {lineKind:"free",itemName:"QA ITEM BETA",quantity:1,price:1500,unit:"حبة",total:1500}
    ]
  }}});
  expect(post.status(), await post.text()).toBe(201);
  const state = await getWorkspace(page);
  const entry = state.ledger.find((e:{details:string})=>e.details==="QA-2LINE-MULTI");
  expect(entry).toEqual(expect.objectContaining({amount:3000,currency:"ريال",kind:"invoice"}));
  const before = verifiedSqlite();
  expect(JSON.stringify(before.invoice_lines)).toContain("QA ITEM ALPHA");
  expect(JSON.stringify(before.invoice_lines)).toContain("QA ITEM BETA");
  expect(JSON.stringify(before.ledger_entries)).toContain("QA-2LINE-MULTI");
  await openHome(page);
  await page.getByTestId("home-module-purchases").tap();
  await page.getByRole("button", {name:"فتح كشف QA Copper",exact:true}).tap();
  const statement = page.getByTestId("cash-statement-screen");
  await expect(statement).toBeVisible();
  const matchingRow = statement.locator(".cash-statement-row").filter({hasText:"QA-2LINE-MULTI"});
  await expect(matchingRow).toHaveCount(1);
  await matchingRow.locator(".cash-statement-pdf").tap();
  const doc = page.getByTestId("cash-invoice-document");
  await expect(doc).toBeVisible();
  await expect(doc.locator("tbody tr")).toHaveCount(2);
  await expect(doc.locator("tbody tr").first().locator("td")).toHaveText([
    /QA ITEM ALPHA/, "حبة", "1,500", "1", "1,500"
  ]);
  await expect(doc.locator("tbody tr").last().locator("td")).toHaveText([
    /QA ITEM BETA/, "حبة", "1,500", "1", "1,500"
  ]);
  await expect(page.getByTestId("cash-invoice-quantity-total")).toHaveText("2");
  await expect(page.getByTestId("cash-invoice-grand-total")).toHaveText("3,000");
  await expect(page.getByTestId("cash-invoice-tafqeet")).toContainText(/ثلاثة.*آلاف.*ريال|ثلاثة.*ألف.*ريال/);
  await expect(doc.locator(".cash-invoice-merchant.english")).toContainText("NASQO PRO");
  await expect(doc.locator(".cash-invoice-merchant.arabic")).toContainText("إدارة الحسابات والفواتير");
  await test.info().attach("invoice-bilingual-fit", {body:await page.screenshot(),contentType:"image/png"});
  const pan=page.getByTestId("cash-invoice-pan");
  await page.getByTestId("cash-invoice-zoom-in").tap();
  await expect.poll(async()=>pan.evaluate(el=>el.scrollWidth>el.clientWidth)).toBe(true);
  await page.getByTestId("cash-invoice-actual-size").tap();
  await expect(page.getByTestId("cash-invoice-zoom-value")).toHaveText("100%");
  await page.getByTestId("cash-invoice-reset").tap();
  await expect.poll(async()=>pan.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await expect(page.getByTestId("cash-invoice-grand-total")).toHaveText("3,000");
  expect(verifiedSqlite()).toEqual(before);
  record("eighth-189", {source:"integrated candidate 7bbc553", persistedEntryId:entry.id,
    expectedAmount:3000, expectedQuantity:2, lineCount:2,bilingual:true,
    previewFinancialMutation:0,integrity:"ok",foreignKeys:0});
});
