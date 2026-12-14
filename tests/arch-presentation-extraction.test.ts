import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { buildAccountBalanceMessage, categoryTitle } from "../src/utils/accountPresentation";
import { matchesUiShape } from "../src/utils/uiStateShape";
import { UnsavedFormPrompt } from "../src/components/UnsavedFormPrompt";
import { formatAmount } from "../src/accounting";
import type { AccountRecord, AccountCategory } from "../src/types";
import type { ExtendedAppSettings } from "../src/utils/appSettings";
import type { useUnsavedForm } from "../src/hybrid/useUnsavedForm";

import * as esbuild from "esbuild";
import * as acorn from "acorn";
import * as eslintScope from "eslint-scope";

const base = "7bbc553463d089e9a20841448ead077b9b8c2f5a";
const extractionCommit = "c306f823644c0181603ecc49c09b52a02fd71e80";
const firstIntegratedExtraction = "ef28ece884637f613fc29dd1796f908ca73605a9";
const auditedPrototypeDeltas = [
  "563323305912e25ceb3224af4475343d0edf52c2",
  "8cb3a9386c786f52c282c417c18cb42b85c60263",
  "576a399848f00e802dec6508dce2ce100902320c",
  "467904e836c89a009257c7231ce1a656bc33fcb6",
  "d8496f29c926cbfc3699fe8520be916b2f1ee72f",
  "ba43014bbce25f28099a85c16d75bd8d04587146",
  "042b9b75f47eef4f3173576db84762e67d344211",
  "9ae8f637194756f70732cace64e47dcdcce60870",
  "c59402c1d71fb5e0d410552f4f3ff5248cc021e4",
  "c4e847d7312986cb33ef75ff69fd2551c8209e19",
  "cad0bf8e1fa1cd95b16dc0911d5fd6c91e264ee5",
  "f5bae7667f943ae6325052f69b1be2c30acaf3f8",
  "d03a55592b48714b9cfe3e0199c210d69e31baec",
  "b8d0a4199b38fae8daaa3e3ad6116bc7c396fb1d",
  "e646f1afa042275a0de7e1c6f8432afd7e52eb46",
  "029009db1f8bcf6f58a1654f2669ebf672cea9ba",
  "e20380dad7c7618df00d390030b2391b3351c388",
  "5768c2b5e2b1a7e31c8008502fd8706689e349e7",
] as const;

const EXPECTED_IMPORTS: ReadonlyMap<string, string> = new Map([
  ["buildAccountBalanceMessage", "./utils/accountPresentation"],
  ["categoryTitle", "./utils/accountPresentation"],
  ["matchesUiShape", "./utils/uiStateShape"],
  ["UnsavedFormPrompt", "./components/UnsavedFormPrompt"],
]);

function collectBindingIdentifiers(name: ts.BindingName, found: string[]): void {
  if (ts.isIdentifier(name)) {
    found.push(name.text);
    return;
  }
  for (const element of name.elements) {
    if (ts.isOmittedExpression(element)) continue;
    collectBindingIdentifiers(element.name, found);
  }
}

function verifyPrototypeRawAst(source: string): void {
  const sf = ts.createSourceFile("src/Prototype.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const resolved = new Map<string, string>();
  const allowedSpecifiers = new Set<ts.ImportSpecifier>();

  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !stmt.importClause) continue;
    if (!ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const mod = stmt.moduleSpecifier.text;
    const clause = stmt.importClause;
    if (clause.name && EXPECTED_IMPORTS.has(clause.name.text)) {
      throw new Error(`Extracted symbol must not use default import: ${clause.name.text}`);
    }
    const bindings = clause.namedBindings;
    if (!bindings) continue;
    if (ts.isNamespaceImport(bindings)) {
      if (EXPECTED_IMPORTS.has(bindings.name.text)) {
        throw new Error(`Extracted symbol must not use namespace import: ${bindings.name.text}`);
      }
      continue;
    }
    for (const spec of bindings.elements) {
      const localName = spec.name.text;
      if (!EXPECTED_IMPORTS.has(localName)) continue;
      if (clause.isTypeOnly || spec.isTypeOnly) {
        throw new Error(`Extracted symbol must remain a runtime value import: ${localName}`);
      }
      if (spec.propertyName) {
        throw new Error(`Extracted symbol must remain unaliased (found ${spec.propertyName.text} as ${localName})`);
      }
      const expectedMod = EXPECTED_IMPORTS.get(localName);
      if (mod !== expectedMod) {
        throw new Error(`Extracted symbol ${localName} must be imported from ${expectedMod}, found ${mod}`);
      }
      if (resolved.has(localName)) {
        throw new Error(`Duplicate import declaration for extracted symbol: ${localName}`);
      }
      resolved.set(localName, mod);
      allowedSpecifiers.add(spec);
    }
  }

  for (const [symbol, expectedMod] of EXPECTED_IMPORTS) {
    assert.equal(
      resolved.get(symbol),
      expectedMod,
      `Missing required unaliased runtime import ${symbol} from ${expectedMod}`,
    );
  }

  const assertNotShadowed = (identifierText: string | undefined, kind: string) => {
    if (identifierText && EXPECTED_IMPORTS.has(identifierText)) {
      throw new Error(`Extracted symbol must not be shadowed or redeclared locally (${kind}): ${identifierText}`);
    }
  };

  const visit = (node: ts.Node) => {
    if (ts.isImportSpecifier(node) && allowedSpecifiers.has(node)) return;
    if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) ||
        ts.isClassDeclaration(node) || ts.isClassExpression(node) ||
        ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) ||
        ts.isEnumDeclaration(node)) {
      assertNotShadowed(node.name?.text, ts.SyntaxKind[node.kind]);
    } else if (ts.isModuleDeclaration(node) && ts.isIdentifier(node.name)) {
      assertNotShadowed(node.name.text, "ModuleDeclaration");
    } else if (ts.isVariableDeclaration(node) || ts.isParameter(node)) {
      const ids: string[] = [];
      collectBindingIdentifiers(node.name, ids);
      for (const id of ids) assertNotShadowed(id, ts.SyntaxKind[node.kind]);
    } else if (ts.isCatchClause(node) && node.variableDeclaration) {
      const ids: string[] = [];
      collectBindingIdentifiers(node.variableDeclaration.name, ids);
      for (const id of ids) assertNotShadowed(id, "CatchClause");
    } else if (ts.isImportClause(node) && node.name) {
      assertNotShadowed(node.name.text, "ImportClause");
    } else if (ts.isImportSpecifier(node)) {
      assertNotShadowed(node.name.text, "ImportSpecifier");
    } else if (ts.isNamespaceImport(node)) {
      assertNotShadowed(node.name.text, "NamespaceImport");
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

function verifyExtractedHelperVerbatim(
  originalPrototype: string,
  item: { start: string; end: string; file: string },
  movedSource: string,
): string {
  const a = originalPrototype.indexOf(item.start);
  const b = originalPrototype.indexOf(item.end);
  assert.ok(a >= 0 && b > a, "Missing original source anchor: " + item.start);
  const originalFunctions = originalPrototype.slice(a, b).trimEnd() + "\n";
  const exportFunctions = originalFunctions.replace(/^function /gm, "export function ");
  assert.ok(
    movedSource.endsWith(exportFunctions),
    "Original function body must be moved verbatim with export only: " + item.file,
  );
  return originalPrototype.slice(0, a) + originalPrototype.slice(b);
}

function replayPrototypeDeltas(
  deltas: readonly string[],
  actualSource: string,
  baseCommit = extractionCommit,
): void {
  const workDir = mkdtempSync(join(tmpdir(), "nasqo-arch-replay-"));
  try {
    mkdirSync(join(workDir, "src"), { recursive: true });
    execFileSync("git", ["-C", workDir, "init", "-q"]);
    const baseBytes = execFileSync("git", ["show", `${baseCommit}:src/Prototype.tsx`]);
    writeFileSync(join(workDir, "src/Prototype.tsx"), baseBytes);
    for (const sha of deltas) {
      const patch = execFileSync("git", ["diff", "--binary", `${sha}^1`, sha, "--", "src/Prototype.tsx"]);
      assert.ok(patch.length > 0, `Audited Prototype delta produced empty patch: ${sha}`);
      execFileSync("git", ["-C", workDir, "apply", "--whitespace=nowarn"], { input: patch });
    }
    const replayed = readFileSync(join(workDir, "src/Prototype.tsx"), "utf8");
    assert.equal(
      replayed,
      actualSource,
      "Sequential parent-to-child replay of auditedPrototypeDeltas must match current src/Prototype.tsx byte-for-byte",
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

test("exact source equivalence: extracted function bodies and untouched React shell", () => {
  const old = execFileSync("git", ["show", base + ":src/Prototype.tsx"], { encoding: "utf8" });
  const extractedShell = execFileSync("git", ["show", extractionCommit + ":src/Prototype.tsx"], { encoding: "utf8" });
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
    const moved = readFileSync(item.file, "utf8");
    expected = verifyExtractedHelperVerbatim(expected, item, moved);
  }
  const anchor = 'import { useInvoiceViewport } from "./hooks/useInvoiceViewport";';
  assert.equal(expected.split(anchor).length, 2);
  expected = expected.replace(anchor, anchor +
    '\nimport { buildAccountBalanceMessage, categoryTitle } from "./utils/accountPresentation";' +
    '\nimport { matchesUiShape } from "./utils/uiStateShape";' +
    '\nimport { UnsavedFormPrompt } from "./components/UnsavedFormPrompt";');

  // 1. Historical extraction commit must match the reconstructed React shell verbatim.
  assert.equal(extractedShell, expected, "Historical extraction commit must match reconstructed React shell");

  // 2. Every non-merge commit touching src/Prototype.tsx after extraction must be in the audited ledger
  //    and sequential parent-to-child patch replay must reproduce current src/Prototype.tsx byte-for-byte.
  const allowed = new Set<string>([firstIntegratedExtraction, ...auditedPrototypeDeltas]);
  const commits = execFileSync(
    "git",
    ["log", "--no-merges", "--format=%H", `${extractionCommit}..HEAD`, "--", "src/Prototype.tsx"],
    { encoding: "utf8" },
  ).trim().split("\n").filter(Boolean);
  for (const sha of commits) {
    assert.ok(allowed.has(sha), `Unlisted commit modified src/Prototype.tsx: ${sha}`);
  }
  assert.equal(
    execFileSync("git", ["diff", extractionCommit, firstIntegratedExtraction, "--", "src/Prototype.tsx"], { encoding: "utf8" }),
    "",
    "Integration staging commit must be byte-identical to extraction commit for src/Prototype.tsx",
  );
  replayPrototypeDeltas(auditedPrototypeDeltas, current);

  // 3. Raw TypeScript AST + lowered lexical scope verification on current src/Prototype.tsx:
  //    exact unaliased module imports, zero source/lowered shadowing, and active reachable call/JSX references.
  verifyPrototypeRawAst(current);
  const js = esbuild.transformSync(current, { loader: "tsx", jsx: "transform", format: "esm", target: "es2022" }).code;
  const ast = acorn.parse(js, { ecmaVersion: "latest", sourceType: "module", locations: true, ranges: true });
  const sm = eslintScope.analyze(ast as unknown as Parameters<typeof eslintScope.analyze>[0], { ecmaVersion: 2022, sourceType: "module" });
  const modScope = sm.scopes.find((s) => s.type === "module");
  assert.ok(modScope, "Module scope must be resolved");
  const expectedRefs: Record<string, number> = {
    buildAccountBalanceMessage: 2,
    categoryTitle: 7,
    matchesUiShape: 2,
    UnsavedFormPrompt: 5,
  };
  for (const [name, minRefs] of Object.entries(expectedRefs)) {
    const variable = modScope.set.get(name);
    assert.ok(variable, `Missing extracted module import in src/Prototype.tsx: ${name}`);
    assert.ok(variable.defs.some((d) => d.type === "ImportBinding"), `Symbol must remain an ImportBinding: ${name}`);
    const shadows = sm.scopes.filter((s) => s !== modScope && s.set.has(name)).length;
    assert.equal(shadows, 0, `Extracted symbol must not be shadowed in child scopes: ${name}`);
    assert.ok(variable.references.length >= minRefs, `Expected >=${minRefs} reachable references to ${name}, got ${variable.references.length}`);
  }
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

test("negative controls: AST shadow, substituted or aliased import, un-replayed delta and mutated helper fail closed", () => {
  const current = readFileSync("src/Prototype.tsx", "utf8");
  const old = execFileSync("git", ["show", base + ":src/Prototype.tsx"], { encoding: "utf8" });

  // 1. Source-level shadowing declaration (invisible if checked only after esbuild identifier renaming).
  assert.throws(
    () => verifyPrototypeRawAst(current + '\nfunction categoryTitle() { return "shadowed"; }\n'),
    /shadowed/i,
  );
  assert.throws(
    () => verifyPrototypeRawAst(current + '\nconst matchesUiShape = () => true;\n'),
    /shadowed/i,
  );

  // 2. Substituted module path or aliased import binding.
  const wrongModule = current.replace(
    'from "./utils/accountPresentation"',
    'from "./utils/otherPresentation"',
  );
  assert.throws(() => verifyPrototypeRawAst(wrongModule), /accountPresentation/);

  const aliasedImport = current.replace(
    'import { buildAccountBalanceMessage, categoryTitle } from "./utils/accountPresentation";',
    'import { buildAccountBalanceMessage, fakeCategoryTitle as categoryTitle } from "./utils/accountPresentation";',
  );
  assert.throws(() => verifyPrototypeRawAst(aliasedImport), /unaliased/);

  // 3. Un-replayed / unlisted byte mutation in src/Prototype.tsx.
  assert.throws(
    () => replayPrototypeDeltas(auditedPrototypeDeltas, current + "\n// unlisted delta\n"),
    /byte-for-byte/i,
  );

  // 4. Mutated extracted helper body.
  const item = {
    start: "function matchesUiShape(value: unknown, example: unknown): boolean {",
    end: "function useWorkspaceUiState<T>(slot: string, initial: T | (() => T)) {",
    file: "src/utils/uiStateShape.ts",
  };
  const mutatedMoved = readFileSync(item.file, "utf8").replace("return typeof value === typeof example;", "return true;");
  assert.throws(() => verifyExtractedHelperVerbatim(old, item, mutatedMoved), /verbatim/i);
});
