# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: independent-accessibility-qa.spec.ts >> real UI accessibility, focus and responsive surfaces at 360px
- Location: tests/independent-accessibility-qa.spec.ts:155:3

# Error details

```
Test timeout of 480000ms exceeded.
```

```
Error: Actionable accessibility and responsive findings are in acceptance JSON/screenshots

expect(received).toEqual(expected) // deep equality

- Expected  -  1
+ Received  + 43

- Array []
+ Array [
+   "360-light-normal: expect(locator).toBeVisible() failed
+
+ Locator: getByTestId('invoice-modal').getByRole('dialog')
+ Expected: visible
+ Timeout: 5000ms
+ Error: element(s) not found
+
+ Call log:
+   - Expect \"toBeVisible\" with timeout 5000ms
+   - waiting for getByTestId('invoice-modal').getByRole('dialog')
+ ",
+   "360-light-reduced: expect(locator).toBeVisible() failed
+
+ Locator: getByRole('dialog', { name: 'تفضيلات الرئيسية' })
+ Expected: visible
+ Timeout: 5000ms
+ Error: element(s) not found
+
+ Call log:
+   - Expect \"toBeVisible\" with timeout 5000ms
+   - waiting for getByRole('dialog', { name: 'تفضيلات الرئيسية' })
+ ",
+   "360-dark-normal: expect(locator).toBeVisible() failed
+
+ Locator:  getByLabel('قائمة نسقو', { exact: true })
+ Expected: visible
+ Received: hidden
+ Timeout:  5000ms
+
+ Call log:
+   - Expect \"toBeVisible\" with timeout 5000ms
+   - waiting for getByLabel('قائمة نسقو', { exact: true })
+     14 × locator resolved to <aside class=\"app-drawer\" aria-label=\"قائمة نسقو\"></aside>
+        - unexpected value \"hidden\"
+ ",
+   "360-dark-reduced: locator.click: Test timeout of 480000ms exceeded.
+ Call log:
+   - waiting for getByTestId('erp-mod-btn-erp-finance')
+ ",
+   "360/home/light: 17 low-contrast text samples, first={\"text\":\"الفرع الرئيسي · Asia/Aden\",\"ratio\":3.98,\"minimum\":4.5,\"tag\":\"p\",\"color\":\"rgb(109, 124, 144)\",\"background\":\"rgba(0, 0, 0, 0)\"}",
+   "360/home/light: 17 low-contrast text samples, first={\"text\":\"الفرع الرئيسي · Asia/Aden\",\"ratio\":3.98,\"minimum\":4.5,\"tag\":\"p\",\"color\":\"rgb(109, 124, 144)\",\"background\":\"rgba(0, 0, 0, 0)\"}",
+ ]
```

# Page snapshot

```yaml
- generic [ref=e6]:
  - banner [ref=e7]:
    - generic [ref=e8]:
      - button "فتح القائمة" [ref=e9] [cursor=pointer]:
        - img [ref=e10]
      - strong [ref=e15]: QA Accessibility
      - generic [ref=e16]:
        - button "بحث" [ref=e17] [cursor=pointer]:
          - img [ref=e18]
        - button "التنبيهات" [ref=e20] [cursor=pointer]:
          - img [ref=e21]
          - generic [ref=e23]: "3"
  - main [ref=e29]:
    - generic [ref=e30]:
      - generic [ref=e31]:
        - heading "نظرة اليوم" [level=1] [ref=e32]
        - paragraph [ref=e33]: الفرع الرئيسي · Asia/Aden
      - button "تفضيلات الرئيسية" [ref=e34] [cursor=pointer]:
        - img [ref=e35]
    - status [ref=e37]:
      - generic [ref=e38]: محدّث من السجلات · 13‏/12‏/2026، 06:11 م
      - button "تحديث الرئيسية" [ref=e39] [cursor=pointer]:
        - img [ref=e40]
      - button "النطاق" [ref=e42] [cursor=pointer]
    - paragraph [ref=e43]:
      - text: ريال · QA Warehouse ·
      - time [ref=e44]: 2026-01-01
      - text: –
      - time [ref=e45]: 2026-12-13
    - region "المؤشرات الرئيسية" [ref=e46]:
      - button "مبيعات اليوم 0 ريال 2026-12-13 · صافي المرتجعات" [ref=e47] [cursor=pointer]:
        - generic [ref=e48]: مبيعات اليوم
        - strong [ref=e49]: 0 ريال
        - generic [ref=e50]: 2026-12-13 · صافي المرتجعات
      - button "مشتريات اليوم 0 ريال 2026-12-13 · صافي المرتجعات" [ref=e51] [cursor=pointer]:
        - generic [ref=e52]: مشتريات اليوم
        - strong [ref=e53]: 0 ريال
        - generic [ref=e54]: 2026-12-13 · صافي المرتجعات
      - button "النقد المتاح 0 ريال حتى 2026-12-13 · كل المخازن · الصناديق النشطة" [ref=e55] [cursor=pointer]:
        - generic [ref=e56]: النقد المتاح
        - strong [ref=e57]: 0 ريال
        - generic [ref=e58]: حتى 2026-12-13 · كل المخازن · الصناديق النشطة
      - button "مستحقات العملاء 0 ريال حتى 2026-12-13 · كل المخازن" [ref=e59] [cursor=pointer]:
        - generic [ref=e60]: مستحقات العملاء
        - strong [ref=e61]: 0 ريال
        - generic [ref=e62]: حتى 2026-12-13 · كل المخازن
    - generic [ref=e63]:
      - heading "إجراء سريع" [level=2] [ref=e64]
      - generic [ref=e65]:
        - button "فاتورة بيع" [ref=e66] [cursor=pointer]:
          - img [ref=e68]
          - generic [ref=e70]: فاتورة بيع
        - button "فاتورة شراء" [ref=e71] [cursor=pointer]:
          - img [ref=e73]
          - generic [ref=e75]: فاتورة شراء
        - button "سند قبض" [ref=e76] [cursor=pointer]:
          - img [ref=e78]
          - generic [ref=e80]: سند قبض
        - button "سند صرف" [ref=e81] [cursor=pointer]:
          - img [ref=e83]
          - generic [ref=e85]: سند صرف
        - button "قيد يومية" [ref=e86] [cursor=pointer]:
          - img [ref=e88]
          - generic [ref=e90]: قيد يومية
    - generic [ref=e91]:
      - generic [ref=e92]:
        - heading "وحدات العمل" [level=2] [ref=e93]
        - button "المزيد" [ref=e94] [cursor=pointer]:
          - text: المزيد
          - img [ref=e95]
      - generic [ref=e97]:
        - button "الحسابات" [ref=e98] [cursor=pointer]:
          - img [ref=e100]
          - generic [ref=e102]: الحسابات
        - button "المبيعات" [ref=e103] [cursor=pointer]:
          - img [ref=e105]
          - generic [ref=e107]: المبيعات
        - button "المشتريات" [ref=e108] [cursor=pointer]:
          - img [ref=e110]
          - generic [ref=e112]: المشتريات
        - button "المخزون" [ref=e113] [cursor=pointer]:
          - img [ref=e115]
          - generic [ref=e117]: المخزون
        - button "الصناديق" [ref=e118] [cursor=pointer]:
          - img [ref=e120]
          - generic [ref=e122]: الصناديق
        - button "العملاء" [ref=e123] [cursor=pointer]:
          - img [ref=e125]
          - generic [ref=e127]: العملاء
        - button "الموردون" [ref=e128] [cursor=pointer]:
          - img [ref=e130]
          - generic [ref=e132]: الموردون
        - button "التقارير" [ref=e133] [cursor=pointer]:
          - img [ref=e135]
          - generic [ref=e137]: التقارير
    - generic [ref=e138]:
      - heading "يحتاج انتباهك" [level=2] [ref=e139]
      - paragraph [ref=e141]:
        - img [ref=e142]
        - text: لا توجد تنبيهات ضمن هذا النطاق.
    - generic [ref=e144]:
      - heading "آخر المعاملات" [level=2] [ref=e145]
      - paragraph [ref=e147]: لا توجد معاملات مرحّلة ضمن النطاق.
  - contentinfo [ref=e148]:
    - navigation "الشريط السفلي للشاشة الرئيسية" [ref=e149]:
      - button "الرئيسية" [ref=e150] [cursor=pointer]:
        - img [ref=e151]
        - generic [ref=e153]: الرئيسية
      - button "الإدارة" [active] [ref=e154] [cursor=pointer]:
        - img [ref=e155]
        - generic [ref=e157]: الإدارة
      - button "الإجراءات السريعة" [ref=e159] [cursor=pointer]:
        - img [ref=e160]
      - button "التقارير" [ref=e163] [cursor=pointer]:
        - img [ref=e164]
        - generic [ref=e171]: التقارير
      - button "الإعدادات" [ref=e172] [cursor=pointer]:
        - img [ref=e173]
        - generic [ref=e176]: الإعدادات
```

# Test source

```ts
  138 | }
  139 | 
  140 | async function keyboardFocusCheck(page: Page) {
  141 |   await page.keyboard.press("Tab");
  142 |   return page.evaluate(() => {
  143 |     const el=document.activeElement as HTMLElement | null;
  144 |     if (!el || el===document.body) return {focus:"none",name:"",hidden:false,indicator:false};
  145 |     const c=getComputedStyle(el),name=el.getAttribute("aria-label") || el.getAttribute("title") ||
  146 |       (el.innerText||"").trim().replace(/\s+/g," ").slice(0,60) || (el as HTMLInputElement).labels?.[0]?.textContent?.trim() || "";
  147 |     return {focus:el.dataset.testid || el.tagName, name,
  148 |       hidden:Boolean(el.closest('[inert],[aria-hidden="true"]')),
  149 |       indicator:(c.outlineStyle!=="none" && parseFloat(c.outlineWidth)>0) ||
  150 |         (c.boxShadow!=="none") || (c.borderStyle!=="none" && parseFloat(c.borderWidth)>0)};
  151 |   });
  152 | }
  153 | 
  154 | for (const [width,height] of widths) {
  155 |   test(`real UI accessibility, focus and responsive surfaces at ${width}px`, async ({page,baseURL}, info) => {
  156 |     test.setTimeout(8*60_000);
  157 |     await page.setViewportSize({width,height});
  158 |     await setup(page,baseURL);
  159 |     const samples: Scan[]=[];
  160 |     const failures: string[]=[];
  161 |     const keyState: unknown[]=[];
  162 |     for (const theme of ["light","dark"] as const) {
  163 |       await setTheme(page,theme);
  164 |       for (const motion of ["no-preference","reduce"] as const) {
  165 |         const label=`${width}-${theme}-${motion==="reduce"?"reduced":"normal"}`;
  166 |         try {
  167 |           await openHome(page,theme,motion);
  168 |           // Assert actual viewport, not a fabricated fallback screen.
  169 |           expect(await page.getByTestId("device-screen").isVisible()).toBe(true);
  170 |           const home=await scan(page,"home",theme,motion);
  171 |           samples.push(home);
  172 |           const focus=await keyboardFocusCheck(page);
  173 |           keyState.push({label,...focus});
  174 |           if (focus.hidden) failures.push(`${label}: focus entered a parked/hidden scene`);
  175 |           await page.screenshot({path:`${output}/screens/${label}-home.png`,fullPage:false});
  176 | 
  177 |           // Supplement the already accepted Home-only screenshots with a
  178 |           // different interactive surface for each theme/motion pair.
  179 |           if (theme==="light" && motion==="no-preference") {
  180 |             await page.getByTestId("user-action-shortcuts").getByRole("button",{name:"فاتورة شراء",exact:true}).click();
  181 |             const invoice=page.getByTestId("invoice-modal");
  182 |             await expect(invoice.getByRole("dialog")).toBeVisible();
  183 |             await expect(invoice.getByTestId("invoice-item-search")).toBeVisible();
  184 |             samples.push(await scan(page,"invoice-dialog",theme,motion));
  185 |             await page.screenshot({path:`${output}/screens/${label}-invoice.png`});
  186 |             await invoice.getByRole("button",{name:"إغلاق",exact:true}).click();
  187 |             await expect(invoice).toBeHidden();
  188 |           } else if (theme==="dark" && motion==="no-preference") {
  189 |             await page.getByLabel("فتح القائمة",{exact:true}).click();
  190 |             const drawer=page.getByLabel("قائمة نسقو",{exact:true});
  191 |             await expect(drawer).toBeVisible();
  192 |             samples.push(await scan(page,"drawer",theme,motion));
  193 |             await page.screenshot({path:`${output}/screens/${label}-drawer.png`});
  194 |           } else if (theme==="light" && motion==="reduce") {
  195 |             await page.getByRole("button",{name:"تفضيلات الرئيسية"}).click();
  196 |             const dialog=page.getByRole("dialog",{name:"تفضيلات الرئيسية"});
  197 |             await expect(dialog).toBeVisible();
  198 |             samples.push(await scan(page,"preferences-dialog",theme,motion));
  199 |             await page.screenshot({path:`${output}/screens/${label}-preferences.png`});
  200 |             await page.getByRole("button",{name:"إغلاق التفضيلات"}).click();
  201 |             await expect(dialog).toBeHidden();
  202 |           } else {
  203 |             await page.getByTestId("home-nav-services").click();
  204 |             await page.getByTestId("erp-mod-btn-erp-finance").click();
  205 |             await expect(page.getByTestId("erp-trial-balance-card")).toBeVisible({timeout:20_000});
  206 |             samples.push(await scan(page,"financial-report",theme,motion));
  207 |             await page.screenshot({path:`${output}/screens/${label}-report.png`});
  208 |             await page.route("**/reports/trial-balance?**",route=>route.fulfill({
  209 |               status:503,contentType:"application/json",body:JSON.stringify({error:"عطل اصطناعي في التقرير"}),
  210 |             }));
  211 |             await page.getByTestId("erp-finance-period-select").selectOption("monthly");
  212 |             await expect(page.getByRole("button",{name:"إعادة المحاولة",exact:true})).toBeVisible();
  213 |             samples.push(await scan(page,"report-error",theme,motion));
  214 |             await page.screenshot({path:`${output}/screens/${label}-error.png`});
  215 |             await page.unroute("**/reports/trial-balance?**");
  216 |           }
  217 |         } catch(error) {
  218 |           failures.push(`${label}: ${error instanceof Error?error.message:String(error)}`);
  219 |           await page.screenshot({path:`${output}/screens/${label}-failure.png`}).catch(()=>undefined);
  220 |         }
  221 |       }
  222 |     }
  223 |     for (const s of samples) {
  224 |       if(s.documentOverflowPx>1 || s.deviceOverflowPx>1)
  225 |         failures.push(`${s.width}/${s.stage}/${s.theme}/${s.motion}: page overflow ${s.documentOverflowPx}px, device overflow ${s.deviceOverflowPx}px`);
  226 |       if(s.unnamedControls.length)
  227 |         failures.push(`${s.width}/${s.stage}/${s.theme}: ${s.unnamedControls.length} unnamed controls: ${s.unnamedControls.slice(0,5).join(",")}`);
  228 |       if(s.horizontallyClipped.length)
  229 |         failures.push(`${s.width}/${s.stage}/${s.theme}: controls horizontally clipped: ${s.horizontallyClipped.slice(0,5).join(",")}`);
  230 |       if(s.lowContrast.length)
  231 |         failures.push(`${s.width}/${s.stage}/${s.theme}: ${s.lowContrast.length} low-contrast text samples, first=${JSON.stringify(s.lowContrast[0])}`);
  232 |     }
  233 |     const result={sourceBase:"7bbc553463d089e9a20841448ead077b9b8c2f5a",width,height,
  234 |       platform:"React Web/Browser; not native IME",supportedDirections:["ar-RTL","bilingual-merchant-LTR"],
  235 |       englishWorkspaceLocale:"UNSUPPORTED_NOT_ACCEPTED",samples,focus:keyState,failures};
  236 |     writeFileSync(`${output}/acceptance-${width}.json`,JSON.stringify(result,null,2));
  237 |     await info.attach(`accessibility-${width}`,{body:Buffer.from(JSON.stringify(result,null,2)),contentType:"application/json"});
> 238 |     expect(failures, "Actionable accessibility and responsive findings are in acceptance JSON/screenshots").toEqual([]);
      |                                                                                                             ^ Error: Actionable accessibility and responsive findings are in acceptance JSON/screenshots
  239 |   });
  240 | }
  241 | 
```