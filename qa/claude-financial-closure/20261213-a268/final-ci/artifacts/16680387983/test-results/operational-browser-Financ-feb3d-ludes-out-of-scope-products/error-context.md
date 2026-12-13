# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: operational-browser.spec.ts >> Financial controls and first rendered frames >> OP-17 warehouse export reconciles the posted movement and excludes out-of-scope products
- Location: tests/operational-browser.spec.ts:714:3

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
  636 |         await expect(field).toHaveValue(raw);
  637 |         await expect(invoice.getByTestId("invoice-account-trigger")).toContainText(clientName);
  638 |         expect(await page.locator(".app-toast").filter({ hasText: /تم (حفظ|تعديل)/ }).count()).toBe(0);
  639 |         expect(writes).toEqual([]);
  640 |         expect(readFinancialState()).toEqual(before);
  641 |       }
  642 |       await field.fill(restored);
  643 |     };
  644 |     await reject(qty, ["٠", "1,2", "1.00001"], "2");
  645 |     await reject(discount, ["1,2", "0.001", "-1", "301"], "5");
  646 |     await reject(tax, ["1,2", "100.01"], "5");
  647 |     await mode.selectOption("amount");
  648 |     await reject(tax, ["٠٫٠٠١", "-1"], "10");
  649 |     await reject(fx, ["٠", "1,2"], "1");
  650 |     const { entry } = await submitLedger(page, save, 201);
  651 |     await expect(invoice).toBeHidden();
  652 |     expect(writes).toEqual(["POST " + ws + "/ledger"]);
  653 |     expect(entry).toMatchObject({ amount: 305, exchangeRate: 1, taxAmount: 10 });
  654 |     const after = readFinancialState();
  655 |     expect(after.invoice_lines).toEqual([expect.objectContaining({ quantity: 2, price: 150, discount: 5 })]);
  656 |     expect(after.inventory_items).toEqual([expect.objectContaining({ id: item.id, quantity: 8 })]);
  657 |     expect(before.journal_entries).toEqual([expect.objectContaining({
  658 |       source_ledger_id: null, total_debit_minor: 100000, total_credit_minor: 100000,
  659 |     })]);
  660 |     expect(after.journal_entries).toHaveLength(2);
  661 |     expect(after.journal_entries).toContainEqual(before.journal_entries[0]);
  662 |     expect(after.journal_entries.filter(row => row.source_ledger_id != null)).toEqual([expect.objectContaining({
  663 |       source_ledger_id: entry.id, total_debit_minor: 50500, total_credit_minor: 50500,
  664 |     })]);
  665 |   });
  666 | 
  667 |   test("OP-16 reduced motion has no displaced first frame on Home detail push or Back at 427px", async ({ page }, info) => {
  668 |     await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  669 |     await openDashboard(page);
  670 |     expect(await page.evaluate(() => ({
  671 |       width: innerWidth, height: innerHeight, reduce: matchMedia("(prefers-reduced-motion: reduce)").matches,
  672 |       dark: document.documentElement.dataset.theme, rtl: document.documentElement.dir,
  673 |     }))).toEqual({ width: 427, height: 952, reduce: true, dark: "dark", rtl: "rtl" });
  674 |     const before = readFinancialState();
  675 |     for (const target of ["home-detail", "dashboard-screen"]) {
  676 |       await page.evaluate(target => {
  677 |         const root = document.querySelector(".nasqo-app .flow-scenes")!;
  678 |         const samples: object[] = [];
  679 |         (window as any).__qaMotion = samples;
  680 |         const snapshot = () => {
  681 |           const active = root.querySelectorAll<HTMLElement>('.flow-screen[data-flow-current="true"]');
  682 |           const box = active[0].getBoundingClientRect();
  683 |           const css = getComputedStyle(active[0]);
  684 |           samples.push({
  685 |             active: active.length, x: box.x, right: box.right, opacity: css.opacity, visibility: css.visibility,
  686 |             target: Boolean(active[0].querySelector('[data-testid="' + target + '"]')),
  687 |           });
  688 |         };
  689 |         const observer = new MutationObserver(() => {
  690 |           if (!root.querySelector('.flow-screen[data-flow-current="true"] [data-testid="' + target + '"]')) return;
  691 |           observer.disconnect();
  692 |           snapshot();
  693 |           const frame = () => { snapshot(); if (samples.length < 12) requestAnimationFrame(frame); };
  694 |           requestAnimationFrame(frame);
  695 |         });
  696 |         observer.observe(root, { childList: true, subtree: true, attributes: true });
  697 |       }, target);
  698 |       const button = target === "home-detail"
  699 |         ? page.getByTestId("home-kpi-sales") : page.getByRole("button", { name: "رجوع", exact: true }).last();
  700 |       await button.press("Enter");
  701 |       await expect(page.getByTestId("flow-current").getByTestId(target)).toBeVisible();
  702 |       await expect.poll(() => page.evaluate(() => (window as any).__qaMotion.length)).toBe(12);
  703 |       const frames = await page.evaluate(() => (window as any).__qaMotion);
  704 |       await info.attach(target + "-frames", { body: JSON.stringify(frames), contentType: "application/json" });
  705 |       for (const frame of frames) {
  706 |         expect(frame).toMatchObject({ active: 1, target: true, opacity: "1", visibility: "visible" });
  707 |         expect(Math.abs(frame.x)).toBeLessThanOrEqual(1);
  708 |         expect(Math.abs(frame.right - 427)).toBeLessThanOrEqual(1);
  709 |       }
  710 |     }
  711 |     expect(readFinancialState()).toEqual(before);
  712 |   });
  713 | 
  714 |   test("OP-17 warehouse export reconciles the posted movement and excludes out-of-scope products", async ({ page }) => {
  715 |     const setup = await workspace(page);
  716 |     const warehouseId = setup.workspace.userPreferences.defaultWarehouseId;
  717 |     const supplier = setup.accounts.find((a: { category: string }) => a.category === "purchases");
  718 |     const { warehouse: other } = await post(page, "/warehouses", { warehouse: { name: "QA West" } });
  719 |     const { item } = await post(page, "/inventory", { item: {
  720 |       name: "QA East stock", warehouseId, unit: "حبة", quantity: 10, avgCost: 100,
  721 |     } });
  722 |     await post(page, "/inventory", { item: {
  723 |       name: "QA West stock", warehouseId: other.id, unit: "حبة", quantity: 70, avgCost: 80,
  724 |     } });
  725 |     await post(page, "/ledger", { entry: {
  726 |       accountId: supplier.id, accountName: supplier.name, warehouseId, kind: "invoice", invoiceContent: "items",
  727 |       entryDate: businessToday("Asia/Aden"), payment: "credit", direction: "credit", amount: 450, currency: "ريال",
  728 |       lines: [{ itemName: item.name, inventoryItemId: item.id, unit: "حبة", warehouseId,
  729 |         unitNum: 1, quantity: 3, price: 150, discount: 0, total: 450 }],
  730 |     } });
  731 |     await openDashboard(page);
  732 |     const before = readFinancialState();
  733 |     await page.getByLabel("فتح القائمة", { exact: true }).tap();
  734 |     await page.getByLabel("قائمة نسقو", { exact: true }).getByRole("button", { name: "المخازن", exact: true }).tap();
  735 |     const [report] = await Promise.all([
> 736 |       page.waitForResponse(response => {
      |            ^ Error: page.waitForResponse: Test timeout of 60000ms exceeded.
  737 |         const url = new URL(response.url());
  738 |         return url.pathname === ws + "/inventory/report" && url.searchParams.get("warehouseId") === warehouseId;
  739 |       }),
  740 |       page.getByRole("button", { name: "تقرير حركة QA East", exact: true }).tap(),
  741 |     ]);
  742 |     expect(report.status()).toBe(200);
  743 |     expect((await report.json()).itemRows).toEqual([expect.objectContaining({
  744 |       id: item.id, buyQty: 3, availableQty: 13, buyTotal: 450, remainingValue: 1450,
  745 |     })]);
  746 |     const table = page.getByTestId("inventory-movements-table");
  747 |     await expect(table).toContainText(item.name);
  748 |     await expect(table).not.toContainText("QA West stock");
  749 |     await page.getByRole("button", { name: "خيارات حركة المخازن", exact: true }).tap();
  750 |     await page.getByTestId("movement-export-excel-btn").tap();
  751 |     const menu = page.getByLabel("خيارات التصدير", { exact: true });
  752 |     await expect(menu.getByRole("button")).toHaveText(["طباعة / حفظ PDF", "مشاركة ملخص الرصيد", "تصدير إلى ملف Excel"]);
  753 |     const [download] = await Promise.all([
  754 |       page.waitForEvent("download"),
  755 |       menu.getByRole("button", { name: "تصدير إلى ملف Excel", exact: true }).tap(),
  756 |     ]);
  757 |     expect(await download.failure()).toBeNull();
  758 |     expect(download.suggestedFilename()).toMatch(/\.xlsx$/i);
  759 |     const book = XLSX.readFile((await download.path())!);
  760 |     const sheet = (name: string) => XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[name], { header: 1 });
  761 |     expect(sheet("نطاق التقرير")).toContainEqual(["warehouse", "QA East"]);
  762 |     const rows = sheet("التقرير");
  763 |     expect(rows).toHaveLength(2);
  764 |     expect(rows[1].slice(1, 9)).toEqual([item.name, "حبة", 13, 450, 0, 1450, 0, "ريال"]);
  765 |     expect(sheet("الأرصدة")[1]).toEqual(["ريال", 450, 0, 1450]);
  766 |     expect(JSON.stringify(sheet("بطاقات الأصناف"))).toContain(item.name);
  767 |     expect(JSON.stringify(book.SheetNames.map(sheet))).not.toContain("QA West stock");
  768 |     await page.getByRole("button", { name: "رجوع", exact: true }).last().tap();
  769 |     await expect(page.getByTestId("flow-current").getByTestId("warehouses-screen")).toBeVisible();
  770 |     expect(readFinancialState()).toEqual(before);
  771 |   });
  772 | 
  773 |   test("OP-18 named local backup preserves the posted voucher, journal, numbering and manifest checksum", async ({ page }) => {
  774 |     const setup = await workspace(page);
  775 |     const account = setup.accounts.find((a: { name: string }) => a.name === clientName);
  776 |     const { entry } = await post(page, "/ledger", { entry: {
  777 |       accountId: account.id, accountName: account.name, kind: "voucher", entryDate: businessToday("Asia/Aden"),
  778 |       cashboxId: setup.workspace.userPreferences.defaultCashboxId, payment: "cash", direction: "credit",
  779 |       amount: 126.75, currency: "ريال", exchangeRate: 1, details: "QA receipt backup",
  780 |     } });
  781 |     await openDashboard(page);
  782 |     const before = readFinancialState();
  783 |     expect(before.issued_document_numbers.length).toBeGreaterThan(0);
  784 |     await page.getByTestId("home-nav-profile").tap();
  785 |     await page.getByTestId("settings-tab-database").tap();
  786 |     await page.getByTestId("settings-backup-modal-btn").tap();
  787 |     await page.getByTestId("backup-name-input").fill("QA-copy");
  788 |     const [download] = await Promise.all([
  789 |       page.waitForEvent("download"),
  790 |       page.getByTestId("backup-save-local-btn").tap(),
  791 |     ]);
  792 |     expect(await download.failure()).toBeNull();
  793 |     expect(download.suggestedFilename()).toBe("QA-copy.back");
  794 |     const exported = JSON.parse(readFileSync((await download.path())!, "utf8").replace(/^\uFEFF/, ""));
  795 |     expect(exported.name).toBe("QA-copy");
  796 |     const { sha256, ...manifest } = exported.sqliteSnapshot;
  797 |     expect(manifest.format).toBe("nasqo-workspace-tables-v1");
  798 |     expect(createHash("sha256").update(JSON.stringify(manifest)).digest("hex")).toBe(sha256);
  799 |     expect(manifest.tables.ledger_entries).toEqual(before.ledger_entries);
  800 |     expect(manifest.tables.journal_entries).toEqual([expect.objectContaining({
  801 |       source_ledger_id: entry.id, total_debit_minor: 12675, total_credit_minor: 12675,
  802 |     })]);
  803 |     expect(manifest.tables.journal_entry_lines).toHaveLength(2);
  804 |     expect(manifest.tables.journal_entry_lines).toEqual(expect.arrayContaining(before.journal_entry_lines));
  805 |     expect(manifest.issuedNumbers).toEqual(expect.arrayContaining(before.issued_document_numbers.map(
  806 |       ({ workspace_id, book, number }) => ({ workspace_id, book, number }),
  807 |     )));
  808 |     expect(readFinancialState()).toEqual(before);
  809 |   });
  810 | 
  811 |   test("OP-19 drawer opens WhatsApp settings locally and Back discards an unsaved phone edit", async ({ page, context }) => {
  812 |     await openDashboard(page);
  813 |     const before = await workspace(page);
  814 |     const external: string[] = [];
  815 |     await context.route(/^https?:\/\//, route => {
  816 |       const url = new URL(route.request().url());
  817 |       if (url.hostname === "127.0.0.1") return route.continue();
  818 |       external.push(url.origin);
  819 |       return route.abort();
  820 |     });
  821 |     const openSettings = async () => {
  822 |       await page.getByLabel("فتح القائمة", { exact: true }).tap();
  823 |       const drawer = page.getByLabel("قائمة نسقو", { exact: true });
  824 |       await drawer.getByRole("button", { name: "الرسائل الفورية واتساب", exact: true }).tap();
  825 |       await expect(drawer).toBeHidden();
  826 |       const settings = page.getByTestId("whatsapp-settings-screen");
  827 |       await expect(settings).toContainText("QA validation");
  828 |       await expect(settings.getByRole("checkbox")).not.toBeChecked();
  829 |       return settings;
  830 |     };
  831 |     const settings = await openSettings();
  832 |     const phone = settings.getByTestId("whatsapp-phone");
  833 |     await phone.tap();
  834 |     await expect(phone).toBeFocused();
  835 |     await phone.fill("000000");
  836 |     await phone.press("Tab");
```