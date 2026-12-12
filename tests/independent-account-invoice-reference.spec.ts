import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { expect, test, type Page } from "@playwright/test";
import { prepareOperationalReference, verifyBrowserNoPageErrors } from "./reference-current-contracts";

// This is a NON-DESTRUCTIVE test of the real app, with a synthetic, dedicated
// Playwright SQLite workspace reset only by the existing guarded fixture.
const WS = "/api/db/workspace/local-erp-workspace";
const DB = "test-results/playwright-test.sqlite";
const financialTables = [
  "accounts", "ledger_entries", "invoice_lines", "journal_entries",
  "journal_entry_lines", "inventory_items", "cashboxes", "issued_document_numbers",
] as const;

type FinancialState = {
  integrity: string;
  foreignKeyErrors: number;
  tables: Record<string, Record<string, unknown>[]>;
  sha256: string;
};

function currentFinancialState(): FinancialState {
  const db = new DatabaseSync(DB, { readOnly: true });
  try {
    const integrity = String(db.prepare("PRAGMA integrity_check").get()?.integrity_check);
    const foreignKeyErrors = db.prepare("PRAGMA foreign_key_check").all().length;
    expect(integrity).toBe("ok");
    expect(foreignKeyErrors).toBe(0);
    const tables: Record<string, Record<string, unknown>[]> = {};
    for (const table of financialTables) {
      tables[table] = db.prepare("SELECT * FROM " + table + " ORDER BY 1,2").all()
        .map(value => JSON.parse(JSON.stringify(value)) as Record<string, unknown>);
    }
    const sha256 = createHash("sha256").update(JSON.stringify(tables)).digest("hex");
    return { integrity, foreignKeyErrors, tables, sha256 };
  } finally {
    db.close();
  }
}

async function workspace(page: Page): Promise<any> {
  const res = await page.request.get(WS);
  expect(res.status()).toBe(200);
  return res.json();
}

async function home(page: Page) {
  await page.goto("/?autostart=1", { waitUntil: "networkidle" });
  await expect(page.getByTestId("dashboard-screen")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("home-freshness")).toContainText("محدّث من السجلات");
}

async function purchases(page: Page) {
  await home(page);
  await page.getByTestId("home-module-purchases").tap();
  await expect(page.getByTestId("purchases-screen")).toBeVisible();
}

async function screenshot(page: Page, filename: string) {
  const path = test.info().outputPath(filename);
  await page.getByTestId("device-screen").screenshot({ path });
  await test.info().attach(filename, { path, contentType: "image/png" });
}

function auditState(before: FinancialState, after: FinancialState, label: string) {
  expect(after.sha256, label + " changed authoritative SQLite rows").toBe(before.sha256);
  expect(after.tables, label).toEqual(before.tables);
}

test.use({
  viewport: { width: 393, height: 852 },
  deviceScaleFactor: 1,
  hasTouch: true,
  channel: "chrome",
});

test.setTimeout(90_000);

test.beforeEach(async ({ page, baseURL }) => {
  await prepareOperationalReference(page, baseURL);
  const before = currentFinancialState();
  expect(before.tables.ledger_entries).toHaveLength(2);
});

test.afterEach(async ({ page }) => {
  await verifyBrowserNoPageErrors(page);
});

test("third-reference-qa:29 / independent invoice selection groups and no posting", async ({ page }) => {
  test.info().annotations.push({ type: "nasqo-independent-review", description: "third-reference-qa:29/invoice" });
  const before = currentFinancialState();
  await home(page);
  await page.getByTestId("home-nav-center-fab").tap();
  await page.getByTestId("home-quick-invoice").tap();
  const modal = page.getByTestId("invoice-modal");
  await expect(modal).toBeVisible();
  await expect(modal.getByRole("radio", { name: "أصناف", exact: true })).toBeChecked();
  // The current operational invoice defaults to a purchase; historical mock
  // originally expected sale. Record, do not rewrite that acceptance contract.
  await expect(modal.getByRole("radio", { name: "فاتورة شراء", exact: true })).toBeChecked();
  const observed = await modal.locator('input[type="radio"]:checked').evaluateAll(nodes =>
    nodes.map(n => ({ group: (n as HTMLInputElement).name, value: n.closest("label")?.textContent?.trim() })));
  await test.info().attach("actual-invoice-defaults.json", {
    body: Buffer.from(JSON.stringify(observed, null, 2)),
    contentType: "application/json",
  });
  await screenshot(page, "invoice-defaults.png");

  await modal.getByRole("radio", { name: "حرة", exact: true }).check();
  await modal.getByRole("radio", { name: "نقدي", exact: true }).check();
  await modal.getByRole("radio", { name: "فاتورة بيع", exact: true }).check();
  await expect(modal.getByRole("radio", { name: "حرة", exact: true })).toBeChecked();
  await expect(modal.getByRole("radio", { name: "نقدي", exact: true })).toBeChecked();
  await expect(modal.getByRole("radio", { name: "فاتورة بيع", exact: true })).toBeChecked();
  for (const name of ["invoice-content", "invoice-payment", "invoice-kind"]) {
    await expect(modal.locator('input[type="radio"][name="' + name + '"]:checked')).toHaveCount(1);
  }
  await screenshot(page, "invoice-independent-selection.png");
  auditState(before, currentFinancialState(), "unsaved invoice selection");
});

test("third-reference-qa:29 / account opening defaults, stored metadata and restart", async ({ page }) => {
  test.info().annotations.push({ type: "nasqo-independent-review", description: "third-reference-qa:29/opening" });
  await purchases(page);
  await page.getByRole("button", { name: "إضافة مورد أو عملية", exact: true }).tap();
  const menu = page.getByTestId("purchase-create-menu");
  await menu.getByRole("menuitem", { name: "حساب جديد", exact: true }).tap();
  const form = page.getByTestId("account-form-extended");
  await expect(form).toBeVisible();
  await expect(form.getByRole("radio", { name: "SMS", exact: true })).toBeChecked();
  await expect(form.getByRole("radio", { name: "لا ترسل", exact: true })).toBeChecked();
  await expect(form.getByTestId("opening-balance-toggle")).not.toBeChecked();
  await expect(form.getByTestId("opening-balance-fields")).toBeHidden();

  await form.getByRole("radio", { name: "واتساب", exact: true }).check();
  await form.getByRole("radio", { name: "بعد التأكيد", exact: true }).check();
  await form.getByTestId("opening-balance-toggle").check();
  await expect(form.getByTestId("opening-balance-fields")).toBeVisible();
  await expect(form.getByRole("radio", { name: "عليه", exact: true })).toBeChecked();
  await expect(form.getByLabel("عملة الرصيد الافتتاحي")).toHaveValue("ريال");
  const name = "QA Contract Opening";
  await form.getByLabel("اسم الحساب", { exact: true }).fill(name);
  await form.getByTestId("opening-balance-amount").fill("١٢٥٠");
  await form.getByRole("radio", { name: "له", exact: true }).check();
  await screenshot(page, "account-opening-before-save.png");
  const before = currentFinancialState();
  await form.getByRole("button", { name: "حفظ", exact: true }).tap();
  await expect(form).toBeHidden();
  const saved = await workspace(page);
  const account = saved.accounts.find((item: any) => item.name === name);
  expect(account).toMatchObject({
    name, category: "purchases", currency: "ريال", openingBalance: 1250,
    openingDirection: "credit", messageMethod: "whatsapp", sendMode: "confirm",
  });
  const after = currentFinancialState();
  expect(after.tables.accounts).toHaveLength(before.tables.accounts.length + 1);
  for (const table of financialTables.filter(t => t !== "accounts")) {
    expect(after.tables[table], table + " changed during account-card creation").toEqual(before.tables[table]);
  }
  await page.reload({ waitUntil: "networkidle" });
  expect((await workspace(page)).accounts.find((item: any) => item.id === account.id))
    .toMatchObject({ openingBalance: 1250, openingDirection: "credit" });
  expect(currentFinancialState().sha256).toBe(after.sha256);
  // Historical reference additionally demanded a distinct opening-description
  // control; no new/approved equivalent is claimed here.
});

test("fourth-reference-qa:33 / quick menu, account picker/edit and durable metadata", async ({ page }) => {
  test.info().annotations.push({ type: "nasqo-independent-review", description: "fourth-reference-qa:33" });
  await home(page);
  await page.getByTestId("home-nav-center-fab").tap();
  const quick = page.getByTestId("home-quick-sheet");
  await expect(quick).toBeVisible();
  for (const action of ["transfer", "barcode", "invoice", "voucher"]) {
    await expect(quick.getByTestId("home-quick-" + action)).toBeVisible();
  }
  await screenshot(page, "current-quick-actions.png");
  await page.getByTestId("home-quick-sheet-backdrop").tap();
  await page.getByTestId("home-module-purchases").tap();
  await expect(page.getByTestId("purchases-screen")).toBeVisible();
  await page.getByRole("button", { name: "إضافة مورد أو عملية", exact: true }).tap();
  await expect(page.getByTestId("purchase-create-menu").getByRole("menuitem")).toHaveText([
    "حساب جديد", "سند جديد", "حوالة جديدة", "فاتورة جديدة",
    "قيد بسيط", "صرف عملات", "عرض سعر", "طلبية جديدة",
  ]);
  await screenshot(page, "supported-purchases-add-actions.png");
  await page.getByLabel("رجوع", { exact: true }).tap();

  await home(page);
  await page.getByTestId("home-module-purchases").tap();
  await page.getByRole("button", { name: "بحث", exact: true }).tap();
  const picker = page.getByTestId("account-picker-modal");
  await expect(picker).toBeVisible();
  await picker.getByTestId("account-picker-search-input").fill("Copper");
  const option = picker.getByRole("option").filter({ hasText: "QA Copper" });
  await expect(option).toHaveCount(1);
  await option.tap();
  await picker.getByRole("button", { name: "موافق", exact: true }).tap();
  await expect(picker).toBeHidden();
  await expect(page.getByTestId("flow-fixed-header")).toContainText("QA Copper");

  await home(page);
  await page.getByTestId("home-module-purchases").tap();
  await page.getByRole("button", { name: "تعديل QA Copper", exact: true }).tap();
  const edit = page.getByTestId("account-form-extended");
  await expect(edit).toBeVisible();
  await expect(edit.getByLabel("اسم الحساب", { exact: true })).toHaveValue("QA Copper");
  const before = currentFinancialState();
  await edit.getByLabel("ملاحظة الحساب", { exact: true }).fill("QA-METADATA-ONLY");
  await expect(edit.getByLabel("ملاحظة الحساب", { exact: true })).toHaveValue("QA-METADATA-ONLY");
  await screenshot(page, "account-edit-metadata.png");
  await edit.getByRole("button", { name: "حفظ", exact: true }).tap();
  await expect(edit).toBeHidden();
  const after = currentFinancialState();
  for (const table of financialTables.filter(t => t !== "accounts")) {
    expect(after.tables[table], table + " changed during account metadata edit").toEqual(before.tables[table]);
  }
  expect(after.tables.accounts).toHaveLength(before.tables.accounts.length);
  const saved = (await workspace(page)).accounts.find((item: any) => item.name === "QA Copper");
  await page.reload({ waitUntil: "networkidle" });
  const reopenedSaved = (await workspace(page)).accounts.find((item: any) => item.id === saved?.id);
  const originalRow = before.tables.accounts.find(row => row.id === saved?.id);
  const updatedRow = after.tables.accounts.find(row => row.id === saved?.id);
  const observed = { originalRow, updatedRow, apiImmediatelyAfterSave: saved, apiAfterReload: reopenedSaved };
  await test.info().attach("account-edit-source-of-truth.json", {
    body: Buffer.from(JSON.stringify(observed, null, 2)), contentType: "application/json",
  });
  console.info("ACCOUNT_EDIT_SOURCE_OF_TRUTH", JSON.stringify({
    originalNote: originalRow?.note, persistedNote: updatedRow?.note,
    apiNote: saved?.note, reloadedApiNote: reopenedSaved?.note,
  }));
  expect(updatedRow?.note, "SQLite account note must persist after UI Save").toBe("QA-METADATA-ONLY");
  expect(saved?.note, "immediate GET /workspace account note").toBe("QA-METADATA-ONLY");
  expect(reopenedSaved?.note, "account note after real browser reload").toBe("QA-METADATA-ONLY");
  // The obsolete nine-item dashboard overlay does not map 1:1 to today's
  // quick/secondary navigation; final retirement requires owner authorization.
});

test("seventh-reference-qa:192 / searches, swap, invalid rejection and balanced actual posting", async ({ page }) => {
  test.info().annotations.push({ type: "nasqo-independent-review", description: "seventh-reference-qa:192" });
  await home(page);
  await page.getByTestId("home-action-journal").tap();
  const form = page.getByTestId("simple-entry-screen");
  await expect(form).toBeVisible();
  const before = currentFinancialState();

  for (const [side, name] of [["from", "QA Indigo"], ["to", "QA Copper"]] as const) {
    await form.getByTestId("simple-entry-" + side + "-account").tap();
    await form.getByTestId("simple-entry-" + side + "-search").fill(name);
    await page.getByRole("option").filter({ hasText: name }).tap();
  }
  await form.getByTestId("simple-entry-swap").tap();
  await expect(form.getByTestId("simple-entry-from-account")).toContainText("QA Copper");
  await expect(form.getByTestId("simple-entry-to-account")).toContainText("QA Indigo");

  for (const bad of ["٠", "-1", "1,23", ""]) {
    await form.getByTestId("simple-entry-amount").fill(bad);
    await form.getByTestId("simple-entry-save").tap();
    await expect(form.getByRole("alert")).toContainText(/مبلغ|المبلغ/);
    auditState(before, currentFinancialState(), "invalid simple-entry " + bad);
  }
  await screenshot(page, "invalid-journal-unchanged-ledger.png");

  await form.getByTestId("simple-entry-amount").fill("٢٥٫٥٠");
  await form.getByTestId("simple-entry-note").fill("QA real source-linked transfer");
  await form.getByTestId("simple-entry-document").fill("QA-ENTRY-001");
  await form.getByTestId("simple-entry-save").tap();
  await expect(form).toBeHidden({ timeout: 30_000 });
  const after = currentFinancialState();
  expect(after.tables.ledger_entries.length).toBe(before.tables.ledger_entries.length + 1);
  expect(after.tables.journal_entries.length).toBe(before.tables.journal_entries.length + 1);
  expect(after.tables.journal_entry_lines.length).toBe(before.tables.journal_entry_lines.length + 2);
  const newLedger = after.tables.ledger_entries.filter(row =>
    !before.tables.ledger_entries.some(prev => prev.id === row.id));
  expect(newLedger).toHaveLength(1);
  expect(newLedger[0].amount).toBe(25.5);
  expect(newLedger[0].kind).toBe("simple-entry");
  // Journal line rows are identified by journal_id, not a global row "id".
  // Amounts are stored as exact integer minor units: 25.50 = 2550.
  const priorJournals = new Set(before.tables.journal_entries.map(row => row.id));
  const newJournal = after.tables.journal_entries.filter(row => !priorJournals.has(row.id));
  expect(newJournal).toHaveLength(1);
  expect(newJournal[0].source_ledger_id).toBe(newLedger[0].id);
  const newLines = after.tables.journal_entry_lines.filter(row =>
    row.journal_id === newJournal[0].id);
  expect(newLines).toHaveLength(2);
  const debitMinor = newLines.reduce((sum, row) => sum + Number(row.debit_minor ?? 0), 0);
  const creditMinor = newLines.reduce((sum, row) => sum + Number(row.credit_minor ?? 0), 0);
  expect(debitMinor).toBe(2550);
  expect(creditMinor).toBe(2550);
  await page.reload({ waitUntil: "networkidle" });
  expect(currentFinancialState().sha256).toBe(after.sha256);
  await test.info().attach("journal-sqlite-acceptance.json", {
    body: Buffer.from(JSON.stringify({ beforeSha256: before.sha256, afterSha256: after.sha256, ledger: newLedger, journalLines: newLines }, null, 2)),
    contentType: "application/json",
  });
  // The historical preview-only model was superseded by live SQLite posting.
  // The change must still be accepted by the original contract owner.
});

test("eighth-reference-qa:189 / bilingual preview, exact totals, zoom and unchanged SQLite", async ({ page }) => {
  test.info().annotations.push({ type: "nasqo-independent-review", description: "eighth-reference-qa:189" });
  const before = currentFinancialState();
  const downloads: string[] = [];
  page.on("download", d => downloads.push(d.suggestedFilename()));
  await purchases(page);
  await page.getByRole("button", { name: "فتح كشف QA Copper", exact: true }).tap();
  const cash = page.getByTestId("cash-statement-screen");
  await expect(cash).toBeVisible();
  await cash.locator(".cash-statement-row").filter({ hasText: "FLOW-COPPER" })
    .locator(".cash-statement-pdf").tap();
  const doc = page.getByTestId("cash-invoice-document");
  await expect(doc).toBeVisible();
  await expect(doc).toContainText("QA Shop");
  await expect(doc).toContainText("NASQO PRO");
  await expect(doc.locator(".cash-invoice-merchant.english")).toHaveAttribute("dir", "ltr");
  await expect(doc.locator(".cash-invoice-merchant.arabic")).toContainText("إدارة الحسابات والفواتير");
  await expect(doc.locator("thead th")).toHaveText([
    "الصنف", "الوحدة", "سعر الوحدة", "الكمية", "المجموع",
  ]);
  await expect(doc.locator("tbody tr")).toHaveCount(1);
  await expect(doc.locator("tbody tr")).toContainText("FLOW-COPPER");
  await expect(page.getByTestId("cash-invoice-quantity-total")).toHaveText("3");
  await expect(page.getByTestId("cash-invoice-grand-total")).toHaveText("75");
  await expect(page.getByTestId("cash-invoice-tafqeet")).not.toBeEmpty();
  const source = await workspace(page);
  expect(source.ledger.find((e: any) => e.details === "FLOW-COPPER")?.amount).toBe(75);
  await screenshot(page, "bilingual-current-invoice-preview.png");

  const pan = page.getByTestId("cash-invoice-pan");
  await page.getByTestId("cash-invoice-actual-size").tap();
  await expect(page.getByTestId("cash-invoice-zoom-value")).toHaveText("100%");
  await expect.poll(() => pan.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  await page.getByTestId("cash-invoice-reset").tap();
  await expect.poll(() => pan.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await expect(page.getByTestId("cash-invoice-grand-total")).toHaveText("75");
  auditState(before, currentFinancialState(), "invoice view and zoom");
  expect(downloads).toEqual([]);
  await screenshot(page, "invoice-fit-without-financial-write.png");
  // New live PDF/export controls are deliberately not invoked by this review.
  // Their authorized behavior is distinct from the old preview-only contract.
});
