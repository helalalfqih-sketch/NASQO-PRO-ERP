# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: third-reference-qa.spec.ts >> warehouse creation and inventory report export reference states
- Location: tests/third-reference-qa.spec.ts:23:1

# Error details

```
Test timeout of 60000ms exceeded.
```

```
Error: page.waitForResponse: Test timeout of 60000ms exceeded.
```

# Page snapshot

```yaml
- generic [ref=e6]:
  - heading "تعذر عرض هذه الشاشة مؤقتًا" [level=1] [ref=e7]
  - paragraph [ref=e8]: حدث خلل غير متوقع أثناء معالجة البيانات. يمكنك إعادة تحميل الواجهة للمتابعة بأمان.
  - button "إعادة تحميل التطبيق" [ref=e9] [cursor=pointer]
```

# Test source

```ts
  307 |     await openPurchases(page);
  308 |     await page.getByRole("button", { name: "فتح كشف " + name, exact: true }).tap();
  309 |     await expect(page.getByTestId("cash-statement-screen")).toHaveCount(0);
  310 |     const rows = page.getByTestId("supplier-screen").locator(".transaction-card");
  311 |     await expect(rows).toHaveCount(1);
  312 |     await expect(rows).toContainText("FLOW-VIOLET");
  313 |     await expect(rows.locator(".transaction-amount")).toHaveText("42");
  314 |     await expect(rows.locator(".transaction-balance")).toHaveText("42");
  315 |     const cash = await openCash(page);
  316 |     await expect(cash.filter({ hasText: "FLOW-VIOLET" })).toHaveCount(0);
  317 |     await expect(cash.locator(".cash-statement-balance")).toHaveText(["0", "0"]);
  318 | }
  319 | 
  320 | // Current authoritative OP-08; source tests/operational-browser.spec.ts @ original owner HEAD.
  321 | export async function verifyOP08(page: Page) {
  322 |     const before = await workspace(page);
  323 |     await openPurchases(page);
  324 |     await page.getByRole("button", { name: "عمليات " + cashName, exact: true }).tap();
  325 |     const menu = page.getByTestId("vendor-operations-menu");
  326 |     await expect(menu.getByRole("menuitem")).toHaveText([
  327 |       "فاتورة جديدة", "مردود جديد", "سند جديد", "حوالة جديدة", "قيد بسيط", "صرف عملات", "عرض سعر", "طلبية جديدة",
  328 |     ]);
  329 |     await menu.getByRole("menuitem", { name: "فاتورة جديدة", exact: true }).tap();
  330 |     const invoice = page.getByTestId("invoice-modal");
  331 |     await expect(invoice.getByTestId("invoice-account-trigger")).toContainText(cashName);
  332 |     await expect(invoice.getByRole("radio", { name: "فاتورة شراء", exact: true })).toBeChecked();
  333 |     expect((await workspace(page)).ledger).toEqual(before.ledger);
  334 | }
  335 | 
  336 | // Current authoritative OP-09; source tests/operational-browser.spec.ts @ original owner HEAD.
  337 | export async function verifyOP09(page: Page) {
  338 |     await openPurchases(page);
  339 |     await page.getByRole("button", { name: "تصدير المشتريات", exact: true }).tap();
  340 |     const menu = page.getByTestId("export-menu");
  341 |     await expect(menu.getByRole("button").filter({ hasText: /\S/ })).toHaveText([
  342 |       "طباعة / حفظ PDF", "مشاركة ملخص الرصيد", "تصدير إلى ملف Excel", "استيراد الحسابات من ملف",
  343 |     ]);
  344 |     const downloadPromise = page.waitForEvent("download");
  345 |     await menu.getByRole("button", { name: "تصدير إلى ملف Excel", exact: true }).tap();
  346 |     const download = await downloadPromise;
  347 |     expect(await download.failure()).toBeNull();
  348 |     expect(download.suggestedFilename()).toMatch(/\.xlsx$/i);
  349 |     const book = XLSX.readFile((await download.path())!);
  350 |     const rows = book.SheetNames.flatMap(sheet =>
  351 |       XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[sheet], { header: 1 }));
  352 |     const vendorRows = rows.filter(row => row.includes(cashName));
  353 |     expect(vendorRows).toHaveLength(1);
  354 |     expect(vendorRows[0]).toContain("ريال");
  355 |     expect(rows.some(row => row.includes(otherName))).toBe(false);
  356 | }
  357 | 
  358 | // Current authoritative OP-10; source tests/operational-browser.spec.ts @ original owner HEAD.
  359 | export async function verifyOP10(page: Page) {
  360 |     const before = await workspace(page);
  361 |     await openDashboard(page);
  362 |     await page.getByLabel("فتح القائمة", { exact: true }).tap();
  363 |     const drawer = page.getByLabel("قائمة نسقو", { exact: true });
  364 |     await expect(drawer).toContainText("QA Shop");
  365 |     const logout = drawer.getByRole("button", { name: "تسجيل الخروج", exact: true });
  366 |     await logout.scrollIntoViewIfNeeded();
  367 |     await expect(logout).toBeInViewport();
  368 |     await drawer.getByRole("button", { name: "الإعدادات", exact: true }).tap();
  369 |     const database = page.getByTestId("settings-tab-database");
  370 |     await database.tap();
  371 |     await expect(database).toHaveAttribute("aria-selected", "true");
  372 |     await expect(page.getByTestId("settings-restore-backup-btn")).toBeEnabled();
  373 |     await page.getByTestId("settings-backup-modal-btn").tap();
  374 |     const modal = page.getByTestId("backup-name-modal");
  375 |     await modal.getByTestId("backup-name-input").fill("QA snapshot");
  376 |     await expect(modal.getByTestId("backup-save-local-btn")).toBeEnabled();
  377 |     await modal.getByRole("button", { name: "إغلاق", exact: true }).tap();
  378 |     await expect(modal).toBeHidden();
  379 |     const after = await workspace(page);
  380 |     expect(after.ledger).toEqual(before.ledger);
  381 |     expect(after.accounts).toEqual(before.accounts);
  382 | }
  383 | 
  384 | // Current authoritative OP-17; source tests/operational-browser.spec.ts @ original owner HEAD.
  385 | export async function verifyOP17(page: Page) {
  386 |     const setup = await workspace(page);
  387 |     const warehouseId = setup.workspace.userPreferences.defaultWarehouseId;
  388 |     const supplier = setup.accounts.find((a: { category: string }) => a.category === "purchases");
  389 |     const { warehouse: other } = await post(page, "/warehouses", { warehouse: { name: "QA West" } });
  390 |     const { item } = await post(page, "/inventory", { item: {
  391 |       name: "QA East stock", warehouseId, unit: "حبة", quantity: 10, avgCost: 100,
  392 |     } });
  393 |     await post(page, "/inventory", { item: {
  394 |       name: "QA West stock", warehouseId: other.id, unit: "حبة", quantity: 70, avgCost: 80,
  395 |     } });
  396 |     await post(page, "/ledger", { entry: {
  397 |       accountId: supplier.id, accountName: supplier.name, warehouseId, kind: "invoice", invoiceContent: "items",
  398 |       entryDate: businessToday("Asia/Aden"), payment: "credit", direction: "credit", amount: 450, currency: "ريال",
  399 |       lines: [{ itemName: item.name, inventoryItemId: item.id, unit: "حبة", warehouseId,
  400 |         unitNum: 1, quantity: 3, price: 150, discount: 0, total: 450 }],
  401 |     } });
  402 |     await openDashboard(page);
  403 |     const before = readFinancialState();
  404 |     await page.getByLabel("فتح القائمة", { exact: true }).tap();
  405 |     await page.getByLabel("قائمة نسقو", { exact: true }).getByRole("button", { name: "المخازن", exact: true }).tap();
  406 |     const [report] = await Promise.all([
> 407 |       page.waitForResponse(response => {
      |            ^ Error: page.waitForResponse: Test timeout of 60000ms exceeded.
  408 |         const url = new URL(response.url());
  409 |         return url.pathname === ws + "/inventory/report" && url.searchParams.get("warehouseId") === warehouseId;
  410 |       }),
  411 |       page.getByRole("button", { name: "تقرير حركة QA East", exact: true }).tap(),
  412 |     ]);
  413 |     expect(report.status()).toBe(200);
  414 |     expect((await report.json()).itemRows).toEqual([expect.objectContaining({
  415 |       id: item.id, buyQty: 3, availableQty: 13, buyTotal: 450, remainingValue: 1450,
  416 |     })]);
  417 |     const table = page.getByTestId("inventory-movements-table");
  418 |     await expect(table).toContainText(item.name);
  419 |     await expect(table).not.toContainText("QA West stock");
  420 |     await page.getByRole("button", { name: "خيارات حركة المخازن", exact: true }).tap();
  421 |     await page.getByTestId("movement-export-excel-btn").tap();
  422 |     const menu = page.getByLabel("خيارات التصدير", { exact: true });
  423 |     await expect(menu.getByRole("button")).toHaveText(["طباعة / حفظ PDF", "مشاركة ملخص الرصيد", "تصدير إلى ملف Excel"]);
  424 |     const [download] = await Promise.all([
  425 |       page.waitForEvent("download"),
  426 |       menu.getByRole("button", { name: "تصدير إلى ملف Excel", exact: true }).tap(),
  427 |     ]);
  428 |     expect(await download.failure()).toBeNull();
  429 |     expect(download.suggestedFilename()).toMatch(/\.xlsx$/i);
  430 |     const book = XLSX.readFile((await download.path())!);
  431 |     const sheet = (name: string) => XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[name], { header: 1 });
  432 |     expect(sheet("نطاق التقرير")).toContainEqual(["warehouse", "QA East"]);
  433 |     const rows = sheet("التقرير");
  434 |     expect(rows).toHaveLength(2);
  435 |     expect(rows[1].slice(1, 9)).toEqual([item.name, "حبة", 13, 450, 0, 1450, 0, "ريال"]);
  436 |     expect(sheet("الأرصدة")[1]).toEqual(["ريال", 450, 0, 1450]);
  437 |     expect(JSON.stringify(sheet("بطاقات الأصناف"))).toContain(item.name);
  438 |     expect(JSON.stringify(book.SheetNames.map(sheet))).not.toContain("QA West stock");
  439 |     await page.getByRole("button", { name: "رجوع", exact: true }).last().tap();
  440 |     await expect(page.getByTestId("flow-current").getByTestId("warehouses-screen")).toBeVisible();
  441 |     expect(readFinancialState()).toEqual(before);
  442 | }
  443 | 
  444 | // Current authoritative OP-18; source tests/operational-browser.spec.ts @ original owner HEAD.
  445 | export async function verifyOP18(page: Page) {
  446 |     const setup = await workspace(page);
  447 |     const account = setup.accounts.find((a: { name: string }) => a.name === clientName);
  448 |     const { entry } = await post(page, "/ledger", { entry: {
  449 |       accountId: account.id, accountName: account.name, kind: "voucher", entryDate: businessToday("Asia/Aden"),
  450 |       cashboxId: setup.workspace.userPreferences.defaultCashboxId, payment: "cash", direction: "credit",
  451 |       amount: 126.75, currency: "ريال", exchangeRate: 1, details: "QA receipt backup",
  452 |     } });
  453 |     await openDashboard(page);
  454 |     const before = readFinancialState();
  455 |     expect(before.issued_document_numbers.length).toBeGreaterThan(0);
  456 |     await page.getByTestId("home-nav-profile").tap();
  457 |     await page.getByTestId("settings-tab-database").tap();
  458 |     await page.getByTestId("settings-backup-modal-btn").tap();
  459 |     await page.getByTestId("backup-name-input").fill("QA-copy");
  460 |     const [download] = await Promise.all([
  461 |       page.waitForEvent("download"),
  462 |       page.getByTestId("backup-save-local-btn").tap(),
  463 |     ]);
  464 |     expect(await download.failure()).toBeNull();
  465 |     expect(download.suggestedFilename()).toBe("QA-copy.back");
  466 |     const exported = JSON.parse(readFileSync((await download.path())!, "utf8").replace(/^\uFEFF/, ""));
  467 |     expect(exported.name).toBe("QA-copy");
  468 |     const { sha256, ...manifest } = exported.sqliteSnapshot;
  469 |     expect(manifest.format).toBe("nasqo-workspace-tables-v1");
  470 |     expect(createHash("sha256").update(JSON.stringify(manifest)).digest("hex")).toBe(sha256);
  471 |     expect(manifest.tables.ledger_entries).toEqual(before.ledger_entries);
  472 |     expect(manifest.tables.journal_entries).toEqual([expect.objectContaining({
  473 |       source_ledger_id: entry.id, total_debit_minor: 12675, total_credit_minor: 12675,
  474 |     })]);
  475 |     expect(manifest.tables.journal_entry_lines).toHaveLength(2);
  476 |     expect(manifest.tables.journal_entry_lines).toEqual(expect.arrayContaining(before.journal_entry_lines));
  477 |     expect(manifest.issuedNumbers).toEqual(expect.arrayContaining(before.issued_document_numbers.map(
  478 |       ({ workspace_id, book, number }) => ({ workspace_id, book, number }),
  479 |     )));
  480 |     expect(readFinancialState()).toEqual(before);
  481 | }
  482 | 
  483 | // Current authoritative OP-19; source tests/operational-browser.spec.ts @ original owner HEAD.
  484 | export async function verifyOP19(page: Page) {
  485 |   const context = page.context();
  486 |     await openDashboard(page);
  487 |     const before = await workspace(page);
  488 |     const external: string[] = [];
  489 |     await context.route(/^https?:\/\//, route => {
  490 |       const url = new URL(route.request().url());
  491 |       if (url.hostname === "127.0.0.1") return route.continue();
  492 |       external.push(url.origin);
  493 |       return route.abort();
  494 |     });
  495 |     const openSettings = async () => {
  496 |       await page.getByLabel("فتح القائمة", { exact: true }).tap();
  497 |       const drawer = page.getByLabel("قائمة نسقو", { exact: true });
  498 |       await drawer.getByRole("button", { name: "الرسائل الفورية واتساب", exact: true }).tap();
  499 |       await expect(drawer).toBeHidden();
  500 |       const settings = page.getByTestId("whatsapp-settings-screen");
  501 |       await expect(settings).toContainText("QA validation");
  502 |       await expect(settings.getByRole("checkbox")).not.toBeChecked();
  503 |       return settings;
  504 |     };
  505 |     const settings = await openSettings();
  506 |     const phone = settings.getByTestId("whatsapp-phone");
  507 |     await phone.tap();
```