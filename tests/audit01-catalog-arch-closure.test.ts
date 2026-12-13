import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  CANONICAL_ITEM_MASTER_ROUTE,
  assertMasterOnlyItemCandidate,
  canonicalMasterRouteFor,
} from "../src/utils/catalogEntryContract";

const extractionBase = "7bbc553463d089e9a20841448ead077b9b8c2f5a";

/**
 * ARCH-001: immutable extraction check without asserting that the entire
 * monolithic Prototype.tsx can never receive another authorized correction.
 * The original 2026-12-12 strict shell test remains untouched until contract
 * owner reviews its replacement. This is additional, independent evidence.
 */
const extractionContracts = [
  {
    start: "function matchesUiShape(value: unknown, example: unknown): boolean {",
    end: "function useWorkspaceUiState<T>(slot: string, initial: T | (() => T)) {",
    file: "src/utils/uiStateShape.ts",
    importLine: 'import { matchesUiShape } from "./utils/uiStateShape";',
    localName: "matchesUiShape",
  },
  {
    start: "function UnsavedFormPrompt({ guard }: { guard: ReturnType<typeof useUnsavedForm> }) {",
    end: "async function downloadFile(filename: string, content: string, mimeType: string): Promise<boolean> {",
    file: "src/components/UnsavedFormPrompt.tsx",
    importLine: 'import { UnsavedFormPrompt } from "./components/UnsavedFormPrompt";',
    localName: "UnsavedFormPrompt",
  },
  {
    start: "function buildAccountBalanceMessage(",
    end: "export default function Prototype() {",
    file: "src/utils/accountPresentation.ts",
    importLine: 'import { buildAccountBalanceMessage, categoryTitle } from "./utils/accountPresentation";',
    localName: "buildAccountBalanceMessage",
  },
] as const;

function checkIndependentExtraction(
  priorSource: string,
  currentSource: string,
  movedByFile: Readonly<Record<string, string>>,
): void {
  let origin = priorSource;
  for (const c of extractionContracts) {
    const start = origin.indexOf(c.start);
    const end = origin.indexOf(c.end);
    assert.ok(start >= 0 && end > start, "Original extraction anchors absent: " + c.start);
    const verbatim = origin.slice(start, end).trimEnd() + "\n";
    const exported = verbatim.replace(/^function /gm, "export function ");
    assert.ok(movedByFile[c.file]?.endsWith(exported), "Extraction body differs from original: " + c.file);
    const importCount = currentSource.split(c.importLine).length - 1;
    assert.equal(importCount, 1, "Exactly one canonical import required: " + c.file);
    // Prevent the same function being declared again in the original shell.
    const re = new RegExp("\\bfunction\\s+" + c.localName + "\\s*\\(");
    assert.equal(re.test(currentSource), false, "Unapproved duplicate implementation: " + c.localName);
    const referenceCount = currentSource.split(c.localName).length - 1;
    assert.ok(referenceCount >= 2, "Extracted function is imported but no longer referenced: " + c.localName);
    origin = origin.slice(0, start) + origin.slice(end);
  }
  assert.equal(currentSource.includes("export default function Prototype()"), true);
}

function inputs() {
  const old = execFileSync("git", ["show", extractionBase + ":src/Prototype.tsx"], {encoding:"utf8"});
  const current = readFileSync("src/Prototype.tsx", "utf8");
  const moved = Object.fromEntries(extractionContracts.map(c => [c.file, readFileSync(c.file, "utf8")]));
  return {old, current, moved};
}

test("ARCH-001: original helper source and single live import remain exactly preserved on current implementation", () => {
  const {old, current, moved} = inputs();
  checkIndependentExtraction(old, current, moved);
});

test("ARCH-001 negative controls: altered helper, absent import and duplicate local implementation rejected", () => {
  const {old, current, moved} = inputs();
  const tampered = {...moved, "src/utils/uiStateShape.ts": moved["src/utils/uiStateShape.ts"].replace(
    "export function matchesUiShape", "export function alteredUiShape",
  )};
  assert.throws(() => checkIndependentExtraction(old, current, tampered), /Extraction body differs/);
  assert.throws(() => checkIndependentExtraction(
    old, current.replace(extractionContracts[0].importLine,""), moved,
  ), /Exactly one canonical import/);
  assert.throws(() => checkIndependentExtraction(
    old, current + "\nfunction matchesUiShape() {}\n", moved,
  ), /Unapproved duplicate implementation/);
});

test("CAT-PRICE-001: all ordinary Add item intents lead to master catalog, not stock posting", () => {
  assert.equal(canonicalMasterRouteFor("ordinary-add-item"), CANONICAL_ITEM_MASTER_ROUTE);
  for (const intent of ["opening-stock", "stock-count", "stock-adjustment"] as const) {
    assert.equal(canonicalMasterRouteFor(intent), null, "Separate authorized stock operation must be preserved");
  }
  assert.equal(canonicalMasterRouteFor("unsupported" as never), null);
});

test("CAT-PRICE-001: new card can retain independent prices without creating stock or financial effects", () => {
  const draft = Object.freeze({
    name: "صنف اصطناعي",
    unit: "حبة",
    quantity: 0, avgCost: 0,
    defaultPurchasePrice: 2500, sellingPrice: 3500,
  });
  const saved = assertMasterOnlyItemCandidate(draft);
  assert.equal(saved, draft, "The helper must not transform caller data");
  assert.equal(saved.quantity, 0);
  assert.equal(saved.avgCost, 0);
  assert.equal(saved.defaultPurchasePrice, 2500);
  assert.equal(saved.sellingPrice, 3500);
  const zero = {name:"صنف صفري", defaultPurchasePrice: 0, sellingPrice:0};
  assert.equal(assertMasterOnlyItemCandidate(zero), zero);
  const cleared = {name:"صنف اختياري", defaultPurchasePrice: null};
  assert.equal(assertMasterOnlyItemCandidate(cleared), cleared);
});

test("CAT-PRICE-001 negative control: legacy opening quantity, cost and hidden posting requests rejected", () => {
  for (const payload of [
    {name:"Legacy",quantity:1,avgCost:0},
    {name:"Legacy",quantity:-1,avgCost:0},
    {name:"Legacy",quantity:NaN,avgCost:0},
    {name:"Legacy",quantity:Infinity,avgCost:0},
    {name:"Legacy",quantity:0,avgCost:0.01},
    {name:"Legacy",quantity:0,avgCost:-1},
    {name:"Legacy",quantity:0,avgCost:NaN},
    {name:"Legacy",quantity:0,avgCost:Infinity},
    {name:"Legacy",quantity:0,avgCost:0,openingStock:{quantity:1}},
    {name:"Legacy",quantity:0,avgCost:0,stockMovement:[]},
    {name:"Legacy",quantity:0,avgCost:0,journalEntries:[]},
    {name:"Legacy",quantity:0,avgCost:0,postedCost:0},
    {name:" ",quantity:0,avgCost:0},
  ]) {
    assert.throws(() => assertMasterOnlyItemCandidate(payload as any), /الصنف|الترحيل|المخزون|التكلفة/);
  }
});

test("AUDIT-01: current source still contains a legacy duplicate; helper is staged, not wired or accepted", () => {
  const current = readFileSync("src/Prototype.tsx","utf8");
  const canonical = current.indexOf("function ItemsCatalogPage(");
  const legacy = current.indexOf("function InventoryItemModal(");
  assert.ok(canonical >= 0 && legacy > canonical, "Reconcile changed source before claiming route coverage");
  const legacyBody = current.slice(legacy);
  assert.match(legacyBody, /const \[quantity, setQuantity\] = useState\("1"\)/);
  assert.match(legacyBody, /createInventoryItem\(ctx\.uid,\s*\{/);
  assert.match(current, /openInventoryAdd:\s*\(\)\s*=>\s*\{[\s\S]{0,150}setOverlay\("inventory-add"\)/);
  // This test intentionally documents the open application blocker. It is NOT
  // evidence of route unification, nor independent Web/Android runtime PASS.
});

test("CAT-PRICE-001: master guard executes on Android WebView 83 without Object.hasOwn", () => {
  const previous = Object.getOwnPropertyDescriptor(Object, "hasOwn");
  const card = Object.assign(Object.create(null) as Record<string, unknown>, {
    name: "بطاقة صنف اصطناعية", quantity: 0, avgCost: 0,
    defaultPurchasePrice: 0, sellingPrice: 3500,
  });
  const attemptedPosting = Object.assign(Object.create(null) as Record<string, unknown>, {
    name: "طلب ترحيل غير مصرح", quantity: 0, avgCost: 0, journalEntries: [],
  });
  let accepted: unknown;
  let rejection: unknown;
  try {
    Object.defineProperty(Object, "hasOwn", {
      configurable: true, writable: true, value: undefined,
    });
    // No assertion helper executes while the global ES2022 method is absent:
    // this simulates the old WebView without surprising Node test internals.
    accepted = assertMasterOnlyItemCandidate(card as never);
    try {
      assertMasterOnlyItemCandidate(attemptedPosting as never);
    } catch (error) {
      rejection = error;
    }
  } finally {
    if (previous) Object.defineProperty(Object, "hasOwn", previous);
    else Reflect.deleteProperty(Object, "hasOwn");
  }
  assert.equal(accepted, card);
  assert.ok(rejection instanceof Error);
  assert.match((rejection as Error).message, /الترحيل/);
  assert.equal(card.defaultPurchasePrice, 0, "Explicit zero must remain distinct from absent price");
});

test("CAT-PRICE-001: own-key protection remains prototype-safe and rejects future Object.hasOwn regressions", () => {
  const file = readFileSync("src/utils/catalogEntryContract.ts", "utf8");
  assert.doesNotMatch(file, /\\bObject\\.hasOwn\\s*\\(/, "WebView 83 does not expose Object.hasOwn");
  assert.match(file, /Object\\.prototype\\.hasOwnProperty\\.call\\(record, key\\)/);
  const inherited = Object.assign(Object.create({ journalEntries: ["inherited only"] }), {
    name: "بطاقة مخزون بلا ترحيل", quantity: 0, avgCost: 0,
  });
  assert.equal(assertMasterOnlyItemCandidate(inherited), inherited,
    "Inherited enumerable keys must not be treated as owned mutation instructions");
  const own = Object.assign(Object.create({}) as Record<string, unknown>, {
    name: "بطاقة مرفوضة", quantity: 0, avgCost: 0, ledgerEntries: [],
  });
  assert.throws(() => assertMasterOnlyItemCandidate(own as never), /الترحيل/);
});
