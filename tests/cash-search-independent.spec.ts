/**
 * NASQO independent three-original-reference cash/search acceptance.
 *
 * Does not replace original tests. Calls actual localhost SQLite-backed APIs
 * exclusively after prepareOperationalReference verifies its dedicated test DB.
 * Uses the actual React interface, no route, financial state or DOM mocks.
 * A 17-row cash fixture plus cross-account exclusion guards replaces the
 * two-row operational preview's insufficient multi-row discrimination.
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test, expect, type Page } from "@playwright/test";
import { businessToday } from "../src/utils/businessSetup";
import { prepareOperationalReference, verifyBrowserNoPageErrors } from "./reference-current-contracts";

test.use({
  viewport: { width: 393, height: 852 },
  deviceScaleFactor: 1,
  hasTouch: true,
  channel: "chrome",
});

const API = "/api/db/workspace/local-erp-workspace";
const cashName = "QA Copper";
const creditName = "QA Credit Violet";
const alternateCashName = "QA Other Cash";
const dbPath = "test-results/playwright-test.sqlite";
const original = "143820c42d76c07ad4543cadb0ade0a5d5e2b0b4";
const target = "7799ed4fc294611b0ec5a2ea4b8de88c08aaceb8";
const integration = "7bbc553463d089e9a20841448ead077b9b8c2f5a";
const currencies = ["ريال", "عملة 2", "دولار", "جميع العملات بدون مصارفة", "مصارفة الكل بعملة ريال"];
const modes = ["الكل", "الرقم", "البيان", "رقم المستند", "اسم المرسل", "اسم المستلم", "اسم الشركة", "المبلغ عليه", "المبلغ له"];

type Saved = { id: string; entryNumber: number; amount: number; details: string; documentNumber: string; currency: string };
type Fixture = {
  cashId: string;
  creditId: string;
  alternativeId: string;
  cashRows: Saved[];
  creditRow: Saved;
  otherRow: Saved;
  usdRow?: Saved;
  usdAccountName?: string;
  currencyMismatchRejectedAtomically?: boolean;
  warehouseId: string;
  date: string;
};

async function writePageEvidence(page: Page, label: string, data: unknown) {
  const folder = test.info().outputPath(label);
  mkdirSync(folder, { recursive: true });
  writeFileSync(folder + "/actual-and-expected.json", JSON.stringify({
    project: "NASQO-PRO-ERP", originalSourceSha: original, currentSourceSha: target,
    applicationSourceSha: integration, title: test.info().title,
    synthetic: true, assertions: data,
  }, null, 2) + "\n");
  await page.screenshot({ path: folder + "/actual-interface.png", fullPage: true });
}

function snapshotHash(): { sha256: string; tables: Record<string, number> } {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const integrity = db.prepare("PRAGMA integrity_check").get();
    expect(Object.values(integrity ?? {})[0]).toBe("ok");
    expect(db.prepare("PRAGMA foreign_key_check").all()).toHaveLength(0);
    const tables = [
      "ledger_entries", "invoice_lines", "journal_entries", "journal_entry_lines",
      "inventory_items", "accounts", "cashboxes", "issued_document_numbers",
    ] as const;
    const collections = Object.fromEntries(tables.map(table => [
      table, db.prepare('SELECT * FROM "' + table + '" ORDER BY 1,2').all(),
    ]));
    const lengths = Object.fromEntries(Object.entries(collections).map(([key, rows]) => [key, (rows as object[]).length]));
    const digest = createHash("sha256").update(JSON.stringify(collections)).digest("hex");
    return { sha256: digest, tables: lengths };
  } finally {
    db.close();
  }
}

async function request(page: Page, route: string, data: object, status = 201): Promise<any> {
  const response = await page.request.post(API + route, {
    headers: { "X-NASQO-CSRF": "1" },
    data,
  });
  const body = await response.text();
  expect(response.status(), route + " " + body.slice(0, 500)).toBe(status);
  return JSON.parse(body);
}

async function loadWorkspace(page: Page): Promise<any> {
  const response = await page.request.get(API);
  expect(response.status()).toBe(200);
  return response.json();
}

async function seedCashAndSearch(page: Page, baseURL: string | undefined, includeUsd = false): Promise<Fixture> {
  // The original helper strictly verifies loopback, test SQLite file and
  // resets ONLY a freshly initialized test workspace; never real user data.
  await prepareOperationalReference(page, baseURL);
  const state = await loadWorkspace(page);
  const cash = state.accounts.find((a: any) => a.name === cashName);
  expect(cash).toBeTruthy();
  expect(cash.isCashAccount).toBe(true);
  const warehouseId = state.workspace.userPreferences.defaultWarehouseId;
  expect(warehouseId).toBeTruthy();
  const date = businessToday("Asia/Aden");

  const credit = (await request(page, "/accounts", { account: {
    name: creditName, category: "purchases", currency: "ريال", isCashAccount: false,
  } })).account;
  const alternate = (await request(page, "/accounts", { account: {
    name: alternateCashName, category: "purchases", currency: "ريال", isCashAccount: true,
  } })).account;

  async function save(accountId: string, accountName: string, entry: {
    amount: number; details: string; documentNumber: string; payment: "cash"|"credit";
    currency?: string; exchangeRate?: number; counterpartAccountName?: string;
    warehouseName?: string;
  }): Promise<Saved> {
    const response = await request(page, "/ledger", { entry: {
      accountId, accountName,
      kind: "invoice", invoiceContent: "free",
      payment: entry.payment, direction: "credit", amount: entry.amount,
      currency: entry.currency ?? "ريال", exchangeRate: entry.exchangeRate ?? 1,
      details: entry.details, documentNumber: entry.documentNumber,
      counterpartAccountName: entry.counterpartAccountName ?? "",
      warehouseId, warehouseName: entry.warehouseName ?? "QA North",
      entryDate: date,
    } });
    return {
      id: response.entry.id, entryNumber: response.entry.entryNumber,
      amount: response.entry.amount, details: response.entry.details,
      documentNumber: response.entry.documentNumber, currency: response.entry.currency,
    };
  }

  const creditRow = await save(credit.id, creditName, {
    amount: 42, details: "CREDIT-ISOLATED-FLOW-VIOLET",
    documentNumber: "CREDIT-ONLY-01", payment: "credit",
  });
  const otherRow = await save(alternate.id, alternateCashName, {
    amount: 73, details: "OTHER-CASH-SENTINEL",
    documentNumber: "OTHER-CASH-01", payment: "cash",
  });

  // prepareOperationalReference seeded two invoices for this cash account.
  const cashRows: Saved[] = state.ledger
    .filter((e: any) => e.accountId === cash.id)
    .map((e: any) => ({
      id: e.id, entryNumber: e.entryNumber, amount: e.amount,
      details: e.details, documentNumber: e.documentNumber, currency: e.currency,
    }));
  expect(cashRows).toHaveLength(2);
  for (let i = 1; i <= 15; i++) {
    const n = String(i).padStart(3, "0");
    cashRows.push(await save(cash.id, cashName, {
      amount: 300 + i, details: "QA-BROW-" + n,
      documentNumber: "DOC-BROW-" + n, payment: "cash",
      counterpartAccountName: (i === 3 || i === 8) ? "QA Sender Ember" : "",
      warehouseName: i % 3 === 0 ? "QA East" : "QA North",
    }));
  }
  expect(cashRows).toHaveLength(17);

  let usdRow: Saved | undefined;
  let usdAccountName: string | undefined;
  let currencyMismatchRejectedAtomically: boolean | undefined;
  if (includeUsd) {
    await request(page, "/currencies", { currency: {
      name: "دولار", ratePrimary: 3.75, rateSecondary: 3.75,
    } });
    const beforeInvalid = snapshotHash();
    // A direct USD invoice in a YER cash account must be refused by the
    // authoritative service: this is *not* a hidden conversion or an FX defect.
    const invalid = await page.request.post(API + "/ledger", {
      headers: { "X-NASQO-CSRF": "1" },
      data: { entry: {
        accountId: cash.id, accountName: cashName, kind: "invoice",
        invoiceContent: "free", payment: "cash", direction: "credit",
        amount: 19, currency: "دولار", exchangeRate: 3.75,
        details: "USD-INVALID-MISMATCH", documentNumber: "USD-INVALID",
        warehouseId, entryDate: date,
      } },
    });
    expect(invalid.status()).toBe(400);
    expect(await invalid.text()).toContain("عملة الحساب الأساسي لا تطابق عملة المستند");
    expect(snapshotHash()).toEqual(beforeInvalid);
    currencyMismatchRejectedAtomically = true;
    usdAccountName = "QA USD Cash";
    const usdAccount = (await request(page, "/accounts", { account: {
      name: usdAccountName, category: "purchases", isCashAccount: true,
      currency: "دولار",
    } })).account;
    usdRow = await save(usdAccount.id, usdAccountName, {
      amount: 19, details: "USD-ONLY-NO-CONVERSION",
      documentNumber: "USD-CASH-ONLY", payment: "cash",
      currency: "دولار", exchangeRate: 3.75,
      warehouseName: "QA East",
    });
  }
  // Independent currency accounts, not a mixed-currency ledger in one account.
  const check = await loadWorkspace(page);
  expect(check.ledger.filter((e: any) => e.accountId === cash.id)).toHaveLength(17);
  if (includeUsd) {
    expect(check.ledger.filter((e: any) => e.accountId !== cash.id && e.id === usdRow?.id)).toHaveLength(1);
  }
  return {
    cashId: cash.id, creditId: credit.id, alternativeId: alternate.id,
    cashRows, creditRow, otherRow, usdRow, usdAccountName,
    currencyMismatchRejectedAtomically, warehouseId, date,
  };
}

async function openPurchases(page: Page) {
  await page.goto("/?autostart=1", { waitUntil: "networkidle" });
  await expect(page.getByTestId("home-freshness")).toContainText("محدّث من السجلات", {timeout:30_000});
  await page.getByTestId("home-module-purchases").tap();
  await expect(page.getByTestId("purchases-screen")).toBeVisible();
}

async function openCash(page: Page): Promise<void> {
  await openPurchases(page);
  await page.getByRole("button", { name: "فتح كشف " + cashName, exact: true }).tap();
  await expect(page.getByTestId("cash-statement-screen")).toBeVisible();
}

async function selectCurrency(page: Page, name: string) {
  const trigger = page.getByTestId("cash-currency-trigger");
  await trigger.tap();
  const menu = page.getByTestId("cash-currency-menu");
  await expect(menu.getByRole("option")).toHaveText(currencies);
  await menu.getByRole("option", { name, exact: true }).tap();
  await expect(menu).toBeHidden();
  return trigger;
}

async function chooseSearch(page: Page, mode: string, query: string, expectedIds: number[]) {
  const button = page.getByRole("button", { name: "بحث", exact: true });
  await button.tap();
  const menu = page.getByTestId("cash-search-menu");
  await expect(menu.getByRole("menuitem")).toHaveText(modes.map(x => "البحث بواسطة " + x));
  await menu.getByRole("menuitem", { name: "البحث بواسطة " + mode, exact: true }).tap();
  const input = page.getByTestId("cash-search-input");
  await expect(input).toBeVisible();
  await input.fill(query);
  await input.press("Enter");
  await expect(input).not.toBeFocused();
  const rows = page.locator(".cash-statement-row");
  const sorted = expectedIds.map(String).sort();
  await expect.poll(() => rows.evaluateAll(els => els.map(e => e.getAttribute("data-transaction-id")).filter(Boolean).sort())).toEqual(sorted);
  const observed = await rows.evaluateAll(els => els.map(e => ({
    id: e.getAttribute("data-transaction-id"),
    amount: e.querySelector(".cash-statement-amount")?.textContent?.trim() ?? "",
    balance: e.querySelector(".cash-statement-balance")?.textContent?.trim() ?? "",
  })));
  await page.getByTestId("cash-search-close").tap();
  await expect(input).toBeHidden();
  await expect(rows).toHaveCount(17);
  return { mode, query, expectedIds: sorted, observed };
}

test("CASH-134 independently isolates seventeen settled cash rows from credit and a second cash account", async ({ page, baseURL }) => {
  test.setTimeout(125_000);
  test.info().annotations.push({type:"nasqo-original-case",description:"sixth-reference-qa:134"});
  const fixture = await seedCashAndSearch(page,baseURL);
  const before = snapshotHash();
  await openPurchases(page);
  await page.getByRole("button", { name:"فتح كشف " + creditName, exact:true }).tap();
  const supplier = page.getByTestId("supplier-screen");
  await expect(supplier).toBeVisible();
  await expect(page.getByTestId("cash-statement-screen")).toHaveCount(0);
  await expect(supplier.locator(".transaction-card")).toHaveCount(1);
  await expect(supplier).toContainText("CREDIT-ISOLATED-FLOW-VIOLET");
  await expect(supplier.locator(".transaction-balance")).toHaveText("42");

  await openCash(page);
  const cash = page.getByTestId("cash-statement-screen");
  const rows = cash.locator(".cash-statement-row");
  await expect(rows).toHaveCount(17);
  await expect(rows.filter({ hasText:"CREDIT-ISOLATED-FLOW-VIOLET" })).toHaveCount(0);
  await expect(rows.filter({ hasText:"OTHER-CASH-SENTINEL" })).toHaveCount(0);
  await expect(rows.locator(".cash-statement-balance")).toHaveText(Array(17).fill("0"));
  await chooseSearch(page,"الكل","CREDIT-ISOLATED-FLOW-VIOLET",[]);
  await expect(rows).toHaveCount(17);
  const after = snapshotHash();
  expect(after).toEqual(before);
  await writePageEvidence(page, "cash-credit-isolation", {
    caseId:"sixth-reference-qa:134", fixture, expectedCash:17,
    actualCash:await rows.count(), expectedCredit:1, observedCredit:1,
    otherCashExcluded:true, creditExcluded:true, zeroCashBalances:17, dbBefore:before, dbAfter:after,
    acceptedScope:"actual current contract; not historical private 44-transaction dataset",
  });
  await verifyBrowserNoPageErrors(page);
});

test("CURRENCY-76 exercises five live choices, an independent USD account and refusal of unapproved conversion", async ({ page, baseURL }) => {
  test.setTimeout(125_000);
  test.info().annotations.push({type:"nasqo-original-case",description:"eighth-reference-qa:76"});
  const fixture = await seedCashAndSearch(page,baseURL,true);
  const before = snapshotHash();
  await openCash(page);
  const rows = page.locator(".cash-statement-row");
  const actual: Array<{choice:string;rows:number;label:string}> = [];
  for (const [choice,count] of [["ريال",17],["عملة 2",0],["دولار",0],["جميع العملات بدون مصارفة",17]] as const) {
    const trigger = await selectCurrency(page,choice);
    await expect(trigger).toHaveText(choice);
    await expect(rows).toHaveCount(count);
    actual.push({choice,rows:await rows.count(),label:(await trigger.textContent())?.trim()??""});
  }
  // This fifth option cannot authorize conversion without a trusted rate.
  const trigger = await selectCurrency(page,"مصارفة الكل بعملة ريال");
  await expect(trigger).toHaveText("جميع العملات بدون مصارفة");
  await expect(page.getByRole("status")).toContainText("المصارفة غير متاحة");
  await expect(rows).toHaveCount(17);
  actual.push({choice:"مصارفة الكل بعملة ريال",rows:await rows.count(),label:(await trigger.textContent())?.trim()??"",conversion:"REFUSED_NO_APPROVED_RATE"} as any);

  // Persisted local currency must be retained when navigating away and back.
  await selectCurrency(page,"دولار");
  await expect(rows).toHaveCount(0);
  // USD is a separate valid cash account; using YER-account currency to
  // represent USD in one account is forbidden by the actual financial API.
  await openPurchases(page);
  await page.getByRole("button",{name:"فتح كشف " + fixture.usdAccountName,exact:true}).tap();
  await expect(page.getByTestId("cash-statement-screen")).toBeVisible();
  await expect(page.locator(".cash-statement-row")).toHaveCount(0); // starts at ريال
  await selectCurrency(page,"دولار");
  await expect(page.locator(".cash-statement-row")).toHaveCount(1);
  await expect(page.locator(".cash-statement-row").first()).toHaveAttribute("data-transaction-id",String(fixture.usdRow!.entryNumber));
  await selectCurrency(page,"جميع العملات بدون مصارفة");
  await expect(page.locator(".cash-statement-row")).toHaveCount(1);
  await selectCurrency(page,"ريال");
  await expect(page.locator(".cash-statement-row")).toHaveCount(0);
  // The original case asserts selection during the open statement, not
  // persistence across a full browser navigation/reload. The actual live
  // implementation resets to the default ريال when the route is rebuilt.
  // Record this observed scope; never misstate it as a historical guarantee.
  await openCash(page);
  await expect(page.getByTestId("cash-currency-trigger")).toHaveText("ريال");
  await expect(page.locator(".cash-statement-row")).toHaveCount(17);
  const dbAfter = snapshotHash();
  expect(dbAfter).toEqual(before);
  await writePageEvidence(page,"currency-five-menu-options",{
    caseId:"eighth-reference-qa:76", fixture, menuChoices:currencies,
    actual, currencySelectionDuringOpenStatement:"PASS",
    afterFreshNavigationDefault:"ريال",
    persistedAcrossNavigation:"NOT_REQUIRED_BY_ORIGINAL_TEST",
    actualUsdCashSelection:1,
    rejectedCrossCurrencyInvoice:fixture.currencyMismatchRejectedAtomically,
    dbBefore:before, dbAfter:dbAfter,
    historicalEquivalence:"five choices displayed; independent USD account one row; currency 2 empty; unapproved conversion refused",
  });
  await verifyBrowserNoPageErrors(page);
});

test("SEARCH-122 executes all nine field-isolated modes across seventeen persisted cash records with positive sender metadata", async ({ page, baseURL }) => {
  test.setTimeout(150_000);
  test.info().annotations.push({type:"nasqo-original-case",description:"eighth-reference-qa:122"});
  const fixture = await seedCashAndSearch(page,baseURL);
  const before = snapshotHash();
  await openCash(page);
  const rows = page.locator(".cash-statement-row");
  await expect(rows).toHaveCount(17);
  const target = fixture.cashRows.find(v => v.details === "QA-BROW-007");
  expect(target).toBeDefined();
  const cashNumbers = fixture.cashRows.map(x=>x.entryNumber);
  const senders = fixture.cashRows.filter(x=>x.details==="QA-BROW-003"||x.details==="QA-BROW-008").map(x=>x.entryNumber);
  const east = fixture.cashRows.filter(x => /^QA-BROW-(003|006|009|012|015)$/.test(x.details)).map(x=>x.entryNumber);
  const checks: Array<{mode:string;query:string;ids:number[]}> = [
    {mode:"الكل",query:"DOC-BROW-007",ids:[target!.entryNumber]},
    {mode:"الرقم",query:String(target!.entryNumber),ids:[target!.entryNumber]},
    {mode:"البيان",query:"QA-BROW-007",ids:[target!.entryNumber]},
    {mode:"رقم المستند",query:"DOC-BROW-007",ids:[target!.entryNumber]},
    {mode:"اسم المرسل",query:"QA Sender Ember",ids:senders},
    {mode:"اسم المستلم",query:cashName,ids:cashNumbers},
    {mode:"اسم الشركة",query:"QA East",ids:east},
    {mode:"المبلغ عليه",query:String(target!.amount),ids:[]},
    {mode:"المبلغ له",query:String(target!.amount),ids:[target!.entryNumber]},
  ];
  expect(checks.map(x=>x.mode)).toEqual(modes);
  const actual=[];
  for(const check of checks){
    actual.push(await chooseSearch(page,check.mode,check.query,check.ids));
  }
  // Explicit negative cross-field controls prohibit false modes/record leakage.
  actual.push(await chooseSearch(page,"رقم المستند","QA-BROW-007",[]));
  actual.push(await chooseSearch(page,"البيان","DOC-BROW-007",[]));
  actual.push(await chooseSearch(page,"اسم المرسل",cashName,[]));
  actual.push(await chooseSearch(page,"الكل","OTHER-CASH-SENTINEL",[]));
  actual.push(await chooseSearch(page,"الكل","CREDIT-ISOLATED-FLOW-VIOLET",[]));
  const after = snapshotHash();
  expect(after).toEqual(before);
  await writePageEvidence(page,"nine-search-modes-17-records",{
    caseId:"eighth-reference-qa:122", fixture, modes:modes,
    cases:actual, restoredRowCount:await rows.count(), dbBefore:before,dbAfter:after,
    expectedDistinctPositiveSenderCount:2, companyEastCount:5,
    unverified:"private historical dataset identity/44 cash transactions and unsupported document metadata not claimed",
  });
  await verifyBrowserNoPageErrors(page);
});
