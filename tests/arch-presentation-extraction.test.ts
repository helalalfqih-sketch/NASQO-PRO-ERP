import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildAccountBalanceMessage, categoryTitle } from "../src/utils/accountPresentation";
import { matchesUiShape } from "../src/utils/uiStateShape";
import { UnsavedFormPrompt } from "../src/components/UnsavedFormPrompt";
import { formatAmount } from "../src/accounting";
import type { AccountRecord, AccountCategory } from "../src/types";
import type { ExtendedAppSettings } from "../src/utils/appSettings";
import type { useUnsavedForm } from "../src/hybrid/useUnsavedForm";

const base = "7bbc553463d089e9a20841448ead077b9b8c2f5a";

test("exact source equivalence: extracted function bodies and untouched React shell", () => {
  const old = execFileSync("git", ["show", base + ":src/Prototype.tsx"], { encoding: "utf8" });
  const current = readFileSync("src/Prototype.tsx", "utf8");
  const extractions = [
    {
      start: "function matchesUiShape(value: unknown, example: unknown): boolean {",
      end: "function useWorkspaceUiState<T>(slot: string, initial: T | (() => T)) {",
      file: "src/utils/uiStateShape.ts",
    },
    {
      start: "function UnsavedFormPrompt({ guard }: { guard: ReturnType<typeof useUnsavedForm> }) {",
      end: "async function downloadFile(filename: string, content: string, mimeType: string): Promise<boolean> {",
      file: "src/components/UnsavedFormPrompt.tsx",
    },
    {
      start: "function buildAccountBalanceMessage(",
      end: "export default function Prototype() {",
      file: "src/utils/accountPresentation.ts",
    },
  ];

  let expected = old;
  for (const item of extractions) {
    const a = expected.indexOf(item.start);
    const b = expected.indexOf(item.end);
    assert.ok(a >= 0 && b > a, "Missing original source anchor: " + item.start);
    const originalFunctions = expected.slice(a, b).trimEnd() + "\n";
    const moved = readFileSync(item.file, "utf8");
    const exportFunctions = originalFunctions.replace(/^function /gm, "export function ");
    assert.ok(moved.endsWith(exportFunctions),
      "Original function body must be moved verbatim with export only: " + item.file);
    expected = expected.slice(0, a) + expected.slice(b);
  }
  const anchor = 'import { useInvoiceViewport } from "./hooks/useInvoiceViewport";';
  assert.equal(expected.split(anchor).length, 2);
  expected = expected.replace(anchor, anchor +
    '\nimport { buildAccountBalanceMessage, categoryTitle } from "./utils/accountPresentation";' +
    '\nimport { matchesUiShape } from "./utils/uiStateShape";' +
    '\nimport { UnsavedFormPrompt } from "./components/UnsavedFormPrompt";');
  assert.equal(current, expected, "No unrelated React/financial/UI changes permitted");
});

test("account labels and exact Arabic client balance messages remain unchanged", () => {
  const labels: Record<AccountCategory, string> = {
    purchases: "المشتريات",
    sales: "المبيعات",
    clients: "العملاء",
    employees: "الموظفين",
    transfers: "الحوالات",
    shop: "المحل",
  };
  for (const [category, label] of Object.entries(labels)) {
    assert.equal(categoryTitle(category as AccountCategory), label);
  }
  const account = {name: "شركة الاختبار", currency: "ريال"} as AccountRecord;
  assert.equal(buildAccountBalanceMessage(account, 1500, "credit", "شركة نسقو"),
    "السلام عليكم شركة الاختبار، تحية طيبة من شركة نسقو. صافي الرصيد الحالي: " +
    formatAmount(1500) + "- ريال (له).");
  assert.equal(buildAccountBalanceMessage(account, -2.5, "debit"),
    "السلام عليكم شركة الاختبار، تحية طيبة من نسقو برو. صافي الرصيد الحالي: " +
    formatAmount(2.5) + " ريال (عليه).");
  const appSettings = {
    useTwoDecimals: true, creditBalanceLabel: "دائن",
    debitBalanceLabel: "مدين", messageIntro: "مقدمة", messageOutro: "خاتمة",
  } as ExtendedAppSettings;
  assert.equal(buildAccountBalanceMessage(account, 17, "neutral", "مؤسسة", appSettings),
    "مقدمة\nالسلام عليكم شركة الاختبار، تحية طيبة من مؤسسة. صافي الرصيد الحالي: " +
    formatAmount(17) + ".00 ريال (متزن).\nخاتمة");
  assert.equal(buildAccountBalanceMessage(account, 0, "credit", undefined, appSettings),
    "مقدمة\nالسلام عليكم شركة الاختبار، تحية طيبة من نسقو برو. صافي الرصيد الحالي: " +
    formatAmount(0) + ".00- ريال (دائن).\nخاتمة");
});

test("persisted UI shape guard preserves nested, list, null and boolean handling", () => {
  const shape = { wallet: { cash: 0, name: "" }, tabs: [], nullable: null };
  assert.equal(matchesUiShape({wallet: {cash: 100, name: "الرصيد"},tabs: [],nullable: false}, shape), true);
  assert.equal(matchesUiShape({wallet: {cash: 100, name: "الرصيد"},tabs: [],nullable: null}, shape), true);
  assert.equal(matchesUiShape({wallet: {cash: "100", name: "الرصيد"},tabs: [],nullable: null}, shape), false);
  assert.equal(matchesUiShape({wallet: {cash: 100, name: "الرصيد"},tabs: {},nullable: null}, shape), false);
  assert.equal(matchesUiShape({wallet: {cash: 100},tabs: [],nullable: null}, shape), false);
  assert.equal(matchesUiShape(undefined, null), false);
  assert.equal(matchesUiShape(true, null), true);
});

test("unsaved form warning markup and three nonposting actions remain identical", () => {
  let fired = 0;
  const guard = {
    promptOpen: true, error: "تعذّر الحفظ، بقيت المسودة",
    continueEditing: () => { fired++; }, discard: () => { fired++; },
    saveAndClose: () => { fired++; },
  } as unknown as ReturnType<typeof useUnsavedForm>;
  const html = renderToStaticMarkup(React.createElement(UnsavedFormPrompt, {guard}));
  assert.match(html, /data-testid="unsaved-form-dialog"/);
  assert.match(html, /role="alertdialog"/);
  assert.match(html, /تعديلات غير محفوظة/);
  assert.match(html, /حفظ المسودة محلي فقط ولا يرحّل قيدًا أو حركة مخزون/);
  for (const label of ["متابعة التحرير", "تجاهل التعديلات", "حفظ مسودة دون ترحيل"]) {
    assert.ok(html.includes(label), "Missing original action: " + label);
  }
  assert.equal(fired, 0, "Rendering must not trigger a financial or draft action");
  assert.equal(renderToStaticMarkup(React.createElement(UnsavedFormPrompt,
    { guard: {...guard, promptOpen: false } })), "");
});
