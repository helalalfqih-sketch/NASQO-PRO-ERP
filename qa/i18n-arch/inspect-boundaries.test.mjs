import assert from "node:assert/strict";
import test from "node:test";
import { inventory, scanText } from "./inspect-boundaries.mjs";

test("actual 7bbc553 I18N and module evidence is measured without false independent signoff", () => {
  const audit = inventory();
  assert.equal(audit.candidateSourceSha,
    "7bbc553463d089e9a20841448ead077b9b8c2f5a");
  assert.equal(audit.mainArabicRtl, true);
  assert.equal(audit.nativeBoundaryNormalizesErrors, true);
  assert.equal(audit.webBridgeNormalizesErrors, true);
  assert.equal(audit.webHttpNormalizesErrors, true);
  assert.equal(audit.hybridUsesSharedReactShell, true);
  assert.equal(audit.sourceStructure.defaultReactRootPresent, true);
  assert.equal(audit.sourceStructure.directlyImportsSqliteServer, false);
  assert.ok(audit.sourceStructure.lineCount > 15000,
    "Review actual remaining monolith before ARCH-001 signoff");
  assert.ok(audit.sourceStructure.lazyErpModules.length >= 6,
    "Previously extracted ERP components must remain present");
  assert.ok(audit.flutterEnglishInternalExceptionCount >= 1,
    "Must track English service exceptions as internal risk, not assume leakage");
  assert.ok(audit.financeRawErrorSinks.length >= 1,
    "Must list raw error sinks for independent exposure review");
  assert.match(audit.independentSignoff.I18N_001, /^NOT_ACCEPTED_/);
  assert.match(audit.independentSignoff.ARCH_001, /^NOT_ACCEPTED_/);
});

test("negative control: removing React root must be detectable", () => {
  const bad = scanText('export function Shell() { return null; }\n');
  assert.equal(bad.defaultReactRootPresent, false);
  assert.equal(bad.lazyErpModules.length, 0);
});

test("negative control: direct server DB import is detected as a layer boundary breach", () => {
  const invalid = scanText('import {unsafe} from "./server/sqliteDb";\n'
    + 'export default function Prototype(){return null;}');
  assert.equal(invalid.directlyImportsSqliteServer, true);
});

test("negative control: dynamic component extraction is measured, not fabricated", () => {
  const one = scanText('const A=()=>import("./components/erp/ErpFinanceScreen");'
    + '\nexport default function Prototype(){return null;}');
  const none = scanText('export default function Prototype(){return null;}');
  assert.equal(one.lazyErpModules.length, 1);
  assert.equal(none.lazyErpModules.length, 0);
});
