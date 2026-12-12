#!/usr/bin/env node
// Independent source-bound I18N / architecture inventory. Evidence, NOT signoff.
import ts from "typescript";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const get = name => fs.readFileSync(path.join(root, name), "utf8");
const lineCount = value => value.split(/\r?\n/).length;
const body = get("src/Prototype.tsx");
const finance = get("src/components/erp/ErpFinanceScreen.tsx");
const flutterErrors = get("flutter_app/lib/services/local_workspace_settings.dart");
const nativeBridge = get("flutter_app/lib/hybrid/hybrid_read_only_protocol.dart");
const entry = get("src/hybrid/entry.tsx");
const web = get("index.html");
const englishErrorPattern = /throw\s+(?:ArgumentError|StateError)\('([^']+)'\)/g;
const newLines = text => text.split(/\r?\n/);

function scanText(sourceText) {
  const node = ts.createSourceFile("Prototype.tsx", sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const staticImports = [];
  const lazyImports = [];
  let namedTopLevelFunctions = 0;
  for (const child of node.statements) {
    if (ts.isImportDeclaration(child) && ts.isStringLiteral(child.moduleSpecifier)) {
      staticImports.push(child.moduleSpecifier.text);
    }
    if (ts.isFunctionDeclaration(child) && child.name) namedTopLevelFunctions++;
  }
  function visit(n) {
    if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword &&
        n.arguments.length === 1 && ts.isStringLiteral(n.arguments[0]))
      lazyImports.push(n.arguments[0].text);
    ts.forEachChild(n, visit);
  }
  visit(node);
  return {
    lineCount: lineCount(sourceText),
    importCount: staticImports.length,
    topLevelNamedFunctions: namedTopLevelFunctions,
    lazyModuleCount: lazyImports.length,
    lazyErpModules: lazyImports.filter(x => x.startsWith("./components/erp/")),
    directlyImportsHybridBridge: staticImports.includes("./hybrid/bridge"),
    directlyImportsWebDataAdapter: staticImports.includes("./firebase"),
    directlyImportsSqliteServer: staticImports.some(x => /server\/sqliteDb/.test(x)),
    defaultReactRootPresent: /export default function Prototype\s*\(/.test(sourceText),
  };
}

export function inventory() {
  const shell = scanText(body);
  const errorLiterals = [...flutterErrors.matchAll(englishErrorPattern)]
    .filter(m => !/[\u0600-\u06ff]/.test(m[1]))
    .map(m => m[1]);
  const financeRawErrorSinks = newLines(finance)
    .map((text, i) => ({ line: i + 1, text: text.trim() }))
    .filter(x => /error instanceof Error \? error\.message|error instanceof Error\?error\.message/.test(x.text));
  return {
    candidateSourceSha: process.env.NASQO_SOURCE_SHA || "UNVERIFIED",
    scope: "Source boundary and exposed-error sink inventory; no financial writes or architecture refactor",
    originalRegistry: { I18N_001: "Zero English runtime diagnostics exposed to Arabic users; terminology and RTL",
                        ARCH_001: "Incremental modular extraction with identical external behavior" },
    mainArabicRtl: /<html lang="ar" dir="rtl"/.test(web),
    sourceStructure: shell,
    flutterEnglishInternalExceptionCount: errorLiterals.length,
    flutterEnglishInternalExamples: [...new Set(errorLiterals)].slice(0, 30),
    nativeBoundaryNormalizesErrors: nativeBridge.includes("static String _displayMessage(String message)") &&
      nativeBridge.includes("String _error(String id, String? action, String code, String message)") &&
      nativeBridge.includes("'message': _displayMessage(message)"),
    webBridgeNormalizesErrors: get("src/hybrid/bridge.ts").includes("super(arabicFeedback(message)"),
    webHttpNormalizesErrors: get("src/firebase.ts").includes("super(arabicFeedback(message"),
    financeRawErrorSinks,
    hybridUsesSharedReactShell: entry.includes('import { AuthenticatedWorkspace } from "../Prototype"'),
    currentlyTestedArabicFeedback: get("tests/arabic-feedback.test.ts").includes("PRIVATE_SENTINEL"),
    independentSignoff: {
      I18N_001: "NOT_ACCEPTED_PENDING_EXHAUSTIVE_USER_VISIBLE_AND_NATIVE_IME_EVIDENCE",
      ARCH_001: "NOT_ACCEPTED_PENDING_INCREMENTAL_EXTRACTION_AND_BEHAVIORAL_EQUIVALENCE",
    },
    productionDecision: "NO-GO",
    limitations: [
      "Source English exceptions alone do not prove user leakage; Android bridge sanitization must be tested separately.",
      "No English LTR UI is asserted to exist; product contract and supported locales require owner confirmation.",
      "Large root file alone is a maintainability indicator; a numeric line-count threshold is not an acceptance contract.",
      "Passing static boundaries does not establish all module/UI/accounting behavior equivalence.",
    ],
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const out = process.argv[2] || "qa-evidence/independent-arch/source-inventory.json";
  const report = inventory();
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({
    file: out,
    sourceSha: report.candidateSourceSha,
    prototypeLines: report.sourceStructure.lineCount,
    imports: report.sourceStructure.importCount,
    modules: report.sourceStructure.lazyModuleCount,
    flutterEnglishInternalExceptions: report.flutterEnglishInternalExceptionCount,
    financeRawErrorSinks: report.financeRawErrorSinks.length,
    independentSignoff: report.independentSignoff,
  }));
}

export { scanText };
