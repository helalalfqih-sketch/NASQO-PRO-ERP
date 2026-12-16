/** Run after npm run build:hybrid with node --import tsx qa/print360/center.ts.
 * Browser acceptance for the built UI and bridge. The host is synthetic and never sends a print.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium, expect, type Locator } from "@playwright/test";
import { createHybridHomeFixtureSnapshot } from "../../src/hybrid/homeFixture.ts";
import { isFinancialMutationCommand, type HybridCommandAction } from "../../src/hybrid/contracts.ts";
import type { PrintState, PrinterProfile } from "../../src/hybrid/printer.ts";

const bundle = path.resolve(process.env.NASQO_HYBRID_BUNDLE || "dist/hybrid");
const out = path.resolve(process.env.NASQO_PRINT_CENTER_OUT || "test-results/print360-center");
mkdirSync(out, { recursive: true });
assert(existsSync(path.join(bundle, "index.html")), "Missing hybrid build");
const snapshot = createHybridHomeFixtureSnapshot();
const id = "70000000-0000-4000-8000-000000000001";
const state: PrintState = { profiles: [], routes: [], jobs: [] };
const operations: string[] = [];
const previews: Args[] = [];
const errors: string[] = [];
const writes: string[] = [];
// Refuse each sensitive command once. The real confirmation is owned by Android.
const deny = new Set(["save", "remove", "clear", "reprint"]);
const preview = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
type Args = { id?: string; page?: number; kind?: string; automatic?: boolean; transport?: string; profile?: PrinterProfile };
function respond(command: string, data: Args): PrintState {
  operations.push(command);
  switch (command) {
    case "status": case "wifiSettings": break;
    case "discover":
      return { ...state, devices: [{ name: "طابعة تجريبية", address: "192.168.1.20", transport: "tcp", port: 9101 }] };
    case "save":
      state.profiles = [{...data.profile!, id}];
      break;
    case "route":
      state.routes = data.id ? [{branchId: "main", kind: data.kind!, id: data.id, automatic: data.automatic!}] : [];
      break;
    case "preview": previews.push(data); return { ...state, preview, pages: 2 };
    case "remove": state.profiles = []; break;
    case "test":
      state.jobs = ["queued", "failed", "uncertain", "submitted", "failed", "cancelled", "submitted"].map((status, index) =>
        ({ id: "job-" + index, name: "طلب " + index, kind: "sale", state: status, created: 1760000000000 + index,
          hasFile: index !== 6, attempts: index === 4 ? 3 : 1, error: status === "failed" ? "NETWORK_TIMEOUT" : "" }));
      break;
    case "cancel": case "retry": case "reprint":
      state.jobs.find(job => job.id === data.id)!.state = command === "cancel" ? "cancelled" : "submitted";
      break;
    case "clear": state.jobs = []; break;
    default: throw new Error("Unexpected printer operation " + command);
  }
  return state;
}

const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
const page = await browser.newPage({ viewport: { width: 360, height: 740 }, reducedMotion: "reduce", locale: "ar" });
page.setDefaultTimeout(8000);
page.on("pageerror", error => { errors.push(error.message); console.error(error.message); });
try {
  // Serve local build bytes via Playwright interception. No HTTP or device access.
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    const file = path.resolve(bundle, "." + (url.pathname === "/" ? "/index.html" : url.pathname));
    if (url.origin !== "https://nasqo.test" || !file.startsWith(bundle + path.sep) || !existsSync(file)) {
      await route.abort();
      return;
    }
    await route.fulfill({ path: file });
  });
  await page.exposeFunction("printTestHost", (raw: string) => {
    const request = JSON.parse(raw);
    const action: HybridCommandAction = request.action;
    const {command, data, workspaceId} = request.payload ?? {};
    const response = { protocolVersion: "1.0.0", kind: "response", requestId: request.requestId, action, timestampMs: Date.now() };
    if (isFinancialMutationCommand(action) || ["saveWorkspaceSettings", "saveErpData", "saveErpRecords"].includes(action)) writes.push(action);
    if (action === "getSnapshot") return {...response, ok: true, data: snapshot};
    if (action === "printerAction") {
      if (workspaceId !== "local-erp-workspace") errors.push("Wrong workspace");
      if (deny.delete(command)) {
        return {...response, ok: false, error:{code:"UNAUTHORIZED_ACTION", message:"رُفض الإذن. راجع الطابعة."}};
      }
      return {...response, ok: true, data: respond(command, data)};
    }
    if (["navigate", "showMessage", "goBack", "saveUiPreferences", "changeCurrency"].includes(action))
      return {...response, ok: true, data: {}};
    return {...response, ok: false, error:{code:"UNAUTHORIZED_ACTION", message:"لا تتوفر هذه العملية في الاختبار."}};
  });
  await page.addInitScript({ content: "window.NasqoHome = {postMessage(raw){ window.printTestHost(raw).then(result => window.__nasqoHybridReceive(result)) }};" });
  const emit = (event: string, payload: object) => page.evaluate(message => {
    window.__nasqoHybridReceive!({protocolVersion:"1.0.0",kind:"event", ...message, timestampMs: Date.now()});
  }, {event, payload});
  await page.goto("https://nasqo.test/");
  await expect(page.getByTestId("dashboard-screen")).toBeVisible();
  await emit("routeChanged", {route:"settings"});
  await page.getByTestId("settings-tab-printing").click();
  const center = page.getByTestId("printer-center");
  const dialog = page.getByTestId("printer-dialog");
  const button = (name: string, scope: Locator = center) => scope.getByRole("button", {name, exact: true});
  const editor = (name: string) => button(name, dialog);
  const field = (name: string) => dialog.getByLabel(name, {exact:true});
  const job = (index: number) => center.getByRole("article", {name:"طلب " + index, exact:true});
  const capture = async (target: Locator, label: string) => {
    const overflow = await target.evaluate(root => [root, ...root.querySelectorAll<HTMLElement>(
      ".printer-list,.printer-fields,.printer-item,.reference-manager-body,.reference-manager-footer"
    )].filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className));
    assert.deepEqual(overflow, [], label);
    await page.screenshot({path: path.join(out, label + ".png")});
  };
  await button("إضافة طابعة").click();
  await editor("حفظ الطابعة").click();
  await expect(dialog.getByRole("alert")).toContainText("اسمًا");
  await field("اسم الطابعة").focus();
  await page.keyboard.press("Tab");
  await expect(field("حجم الورق")).toBeFocused();
  await field("طريقة الاتصال").selectOption("direct");
  await editor("فتح إعدادات Wi-Fi").click();
  await field("طريقة الاتصال").selectOption("ble");
  await expect(field("حجم الورق")).toHaveValue("label");
  await field("العرض بالملم").fill("٦٠");
  await expect(field("العرض بالنقاط")).toHaveValue("472");
  await field("طريقة الاتصال").selectOption("ipps");
  await expect(field("مسار IPP")).toHaveValue("/ipp/print");
  await field("عنوان IPv4 المحلي").fill("192.168.1.55");
  await field("طريقة الاتصال").selectOption("tcp");
  await expect(field("عنوان IPv4 المحلي")).toHaveValue("");
  await editor("البحث عن أجهزة").click();
  await dialog.getByRole("button", {name:/طابعة تجريبية/}).click();
  await expect(field("المنفذ")).toHaveValue("9101");
  await field("حجم الورق").selectOption("80");
  await expect(field("العرض بالنقاط")).toHaveValue("576");
  await field("العرض بالنقاط").fill("579");
  await editor("حفظ الطابعة").click();
  await expect(dialog.getByRole("alert")).toContainText("مضاعفات");
  await field("العرض بالنقاط").fill("٥٧٦");
  await field("طريقة الاتصال").scrollIntoViewIfNeeded();
  for (const width of [320, 360, 393, 412, 427, 768]) {
    await page.setViewportSize({width, height:width === 768 ? 360 : 710});
    await page.evaluate(w => {
      document.documentElement.classList.toggle("dark", w === 320 || w === 768);
      document.documentElement.style.fontSize = w === 320 ? "130%" : "";
    }, width);
    await capture(dialog, "printer-editor-" + width);
    await expect(editor("حفظ الطابعة")).toBeInViewport();
  }
  await page.setViewportSize({width:360,height:740});
  await editor("حفظ الطابعة").click();
  await expect(dialog.getByRole("alert")).toContainText("رُفض الإذن");
  await expect(field("اسم الطابعة")).toHaveValue("طابعة تجريبية");
  await editor("حفظ الطابعة").click();
  await expect(dialog).toBeHidden();
  const saved = state.profiles[0];
  assert.deepEqual([saved.transport, saved.port, saved.paper, saved.dots, saved.branchId], ["tcp", 9101, "80", 576, "main"]);
  await button("الافتراضيات").click();
  await button("فواتير المبيعات").click();
  await field("الطابعة الافتراضية").selectOption(id);
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await expect(dialog).toContainText("غير مشفّر");
  await editor("إلغاء").click();
  await button("الطابعات").click();
  await button("تعديل").click();
  await field("طريقة الاتصال").selectOption("ipps");
  await field("عنوان IPv4 المحلي").fill("192.168.1.55");
  await field("اسم الطابعة").fill("نسخة اختبار");
  await editor("حفظ الطابعة").click();
  await expect(center).toContainText("نسخة اختبار");
  await capture(center, "printer-profiles");
  await button("معاينة").click();
  await editor("التالي").click();
  await expect(dialog).toContainText("صفحة 2 من 2");
  await expect(editor("التالي")).toBeDisabled();
  await expect(dialog.getByRole("img", {name:"معاينة الصفحة 2", exact:true})).toHaveJSProperty("complete", true);
  assert(await dialog.getByRole("img", {name:"معاينة الصفحة 2", exact:true}).evaluate((img: HTMLImageElement) => img.naturalWidth > 0));
  await emit("backPressed", {requestId:"preview-back"});
  await expect(dialog).toBeHidden();
  await button("الافتراضيات").click();
  await button("التقارير").click();
  await field("الطابعة الافتراضية").selectOption(id);
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await editor("إلغاء").click();
  await button("فواتير المبيعات").click();
  await field("الطابعة الافتراضية").selectOption(id);
  await expect(dialog.getByRole("checkbox")).not.toBeChecked();
  await dialog.getByRole("checkbox").check();
  await editor("حفظ الاختيار").click();
  await expect(center).toContainText("تلقائي");
  assert.deepEqual(state.routes, [{kind:"sale", branchId:"main", id, automatic:true}]);
  await button("فواتير المبيعات").click();
  await field("الطابعة الافتراضية").selectOption("");
  await editor("حفظ الاختيار").click();
  await expect(dialog).toBeHidden();
  assert.equal(state.routes.length, 0);
  await button("الطابعات").click();
  await button("طباعة اختبار").click();
  await expect(job(0)).toContainText("في الانتظار");
  await expect(job(1)).toContainText("NETWORK_TIMEOUT");
  await expect(button("إعادة المحاولة",job(2))).toHaveCount(0);
  await expect(button("إعادة المحاولة",job(4))).toHaveCount(0);
  await expect(button("إعادة الطباعة",job(5))).toHaveCount(0);
  await capture(center, "printer-history");
  await button("معاينة",job(3)).click();
  await editor("إغلاق").click();
  assert.deepEqual(previews, [{id, page:0}, {id, page:1}, {id:"job-3", page:0}]);
  await button("إلغاء المهمة",job(0)).click();
  await expect(job(0)).toContainText("أُلغيت");
  await button("إعادة المحاولة",job(1)).click();
  await expect(job(1)).toContainText("أُرسل الطلب");
  await button("إعادة الطباعة",job(2)).click();
  await expect(center.getByRole("alert")).toContainText("رُفض الإذن");
  await expect(job(2)).toContainText("التسليم غير مؤكّد");
  assert(!operations.includes("reprint"));
  await button("إعادة الطباعة",job(2)).click();
  await expect(job(2)).toContainText("أُرسل الطلب");
  await button("التالي").click();
  await expect(job(6)).toContainText("غير متاح");
  await expect(job(6).getByRole("button")).toHaveCount(0);
  await button("مسح المهام المنتهية").click();
  await expect(center.getByRole("alert")).toContainText("رُفض الإذن");
  assert.equal(state.jobs.length, 7);
  await button("مسح المهام المنتهية").click();
  await expect(center).toContainText("لا توجد مهام");
  await button("الطابعات").click();
  await button("حذف").click();
  await expect(center.getByRole("alert")).toContainText("رُفض الإذن");
  assert.equal(state.profiles.length, 1);
  assert(!operations.includes("remove"));
  await button("حذف").click();
  await expect(center).toContainText("أضف طابعة");
  assert.deepEqual(operations.filter(op => op !== "status"),
    ["wifiSettings","discover","save","save","preview","preview","route","route","test","preview","cancel","retry","reprint","clear","remove"]);
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
  console.log("PASS synthetic printer UI", browser.version(), operations.join(", "));
} catch (error) {
  await page.screenshot({path:path.join(out, "failure.png")});
  throw error;
} finally {
  writeFileSync(path.join(out, "commands.json"), JSON.stringify({operations, writes, errors}, null, 2));
  await browser.close();
}
