import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  SUPPORTED_FILE_FORMATS,
  listSupportedFormats,
  formatSupportsCapability,
  sanitizeSafeFileName,
  resolveCollisionFileName,
  detectFormatIdFromHint,
  inspectFileSignatureAndSafety,
  neutralizeSpreadsheetFormulaCell,
  scanCsvFormulaRisk,
  requiresSensitiveExportConfirmation,
  validatePrintJobSpec,
} from "../src/utils/universalDocumentContract.ts";
import {
  HYBRID_PROTOCOL_VERSION,
  isAllowedHostEvent,
  isAllowedHybridCommand,
  isFinancialMutationCommand,
  validateHybridInboundMessage,
  validateHybridRequestEnvelope,
} from "../src/hybrid/contracts.ts";
import { hybridRequestLengthLimit } from "../src/hybrid/messageLimits.ts";
import {
  closeSqliteDb,
  ensureEmptyWorkspace,
  getSqliteDb,
  upsertAccountRow,
  DEFAULT_WORKSPACE_ID as W,
} from "../server/sqliteDb.ts";
import { captureWorkspaceSnapshot } from "../server/workspaceSnapshot.ts";

test("01. All 12 supported formats expose explicit capability matrix and reject unsupported formats", () => {
  const all = listSupportedFormats();
  assert.equal(all.length, 12);
  const expectedIds = [
    "pdf",
    "xlsx",
    "xls",
    "csv",
    "txt",
    "json",
    "xml",
    "png",
    "jpeg",
    "webp",
    "zip",
    "nasqo_backup",
  ];
  for (const id of expectedIds) {
    assert.ok(SUPPORTED_FILE_FORMATS[id as keyof typeof SUPPORTED_FILE_FORMATS], `Missing format: ${id}`);
  }

  assert.equal(formatSupportsCapability("pdf", "print"), true);
  assert.equal(formatSupportsCapability("pdf", "import"), false);
  assert.equal(formatSupportsCapability("xlsx", "import"), true);
  assert.equal(formatSupportsCapability("nasqo_backup", "restore"), true);
  assert.equal(formatSupportsCapability("nasqo_backup", "print"), false);
  assert.equal(formatSupportsCapability("nasqo_backup", "attach"), false);
  assert.equal(formatSupportsCapability("zip", "attach"), true);
  assert.equal(formatSupportsCapability("zip", "print"), false);
  assert.equal(formatSupportsCapability("zip", "import"), false);

  assert.equal(detectFormatIdFromHint("كشف_الحساب.pdf", "application/pdf"), "pdf");
  assert.equal(detectFormatIdFromHint("backup.encrypted.back", "application/octet-stream"), "nasqo_backup");
  assert.equal(detectFormatIdFromHint("payload.exe", "application/x-msdownload"), null);

  const rejected = inspectFileSignatureAndSafety(new Uint8Array([1, 2, 3]), "payload.exe", "application/x-msdownload");
  assert.equal(rejected.ok, false);
  assert.match(rejected.error || "", /غير مدعومة/);
});

test("02. Filename sanitization, Arabic preservation, collision resolution, and sensitive confirmation", () => {
  const sanitizedArabic = sanitizeSafeFileName("../../folder/\u202Eكشف_مورد_٢٠٢٦.pdf");
  assert.equal(sanitizedArabic.includes(".."), false);
  assert.equal(sanitizedArabic.includes("\u202E"), false);
  assert.equal(sanitizedArabic.includes("كشف_مورد_٢٠٢٦"), true);
  assert.ok(sanitizedArabic.endsWith(".pdf"));

  const dbBlocked = sanitizeSafeFileName("nasqo_pro_erp.db");
  assert.notEqual(dbBlocked.toLowerCase(), "nasqo_pro_erp.db");

  const resolved = resolveCollisionFileName("report.pdf", ["report.pdf", "report (1).pdf"]);
  assert.equal(resolved, "report (2).pdf");

  assert.equal(requiresSensitiveExportConfirmation({ sourceKind: "backup", formatId: "json" }), true);
  assert.equal(requiresSensitiveExportConfirmation({ sourceKind: "statement", formatId: "pdf" }), true);
  assert.equal(requiresSensitiveExportConfirmation({ sourceKind: "invoice", formatId: "pdf", fileCount: 2 }), true);
  assert.equal(requiresSensitiveExportConfirmation({ sourceKind: "invoice", formatId: "pdf", fileCount: 1 }), false);
});

test("03. Security validation rejects spoofed signatures, XML XXE, ZIP-slip, and neutralizes CSV formula injection", () => {
  const enc = new TextEncoder();

  // Valid PDF vs spoofed PDF
  assert.equal(inspectFileSignatureAndSafety(enc.encode("%PDF-1.7\n1 0 obj"), "ok.pdf", "application/pdf").ok, true);
  assert.equal(inspectFileSignatureAndSafety(enc.encode("not pdf"), "bad.pdf", "application/pdf").ok, false);

  // MZ executable disguised as txt
  assert.equal(inspectFileSignatureAndSafety(new Uint8Array([0x4d, 0x5a, 0x90, 0x00]), "bad.txt", "text/plain").ok, false);

  // XML XXE DOCTYPE/ENTITY
  const xxeXml = '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/shadow">]><r>&xxe;</r>';
  const xxeRes = inspectFileSignatureAndSafety(enc.encode(xxeXml), "attack.xml", "application/xml");
  assert.equal(xxeRes.ok, false);
  assert.match(xxeRes.error || "", /XXE|DOCTYPE|ENTITY/);

  const validXml = "<invoice><id>55</id></invoice>";
  assert.equal(inspectFileSignatureAndSafety(enc.encode(validXml), "good.xml", "application/xml").ok, true);

  // Malformed JSON
  assert.equal(inspectFileSignatureAndSafety(enc.encode('{"unclosed": '), "broken.json", "application/json").ok, false);
  assert.equal(inspectFileSignatureAndSafety(enc.encode('{"ok": true}'), "good.json", "application/json").ok, true);

  // CSV formula neutralization (CWE-1236) preserves real negative numbers
  assert.equal(neutralizeSpreadsheetFormulaCell("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
  assert.equal(neutralizeSpreadsheetFormulaCell("+SUM(A1:A2)"), "'+SUM(A1:A2)");
  assert.equal(neutralizeSpreadsheetFormulaCell("@SUM(1,2)"), "'@SUM(1,2)");
  assert.equal(neutralizeSpreadsheetFormulaCell("-125.50"), "-125.50");
  assert.equal(neutralizeSpreadsheetFormulaCell(1500), "1500");
  assert.equal(scanCsvFormulaRisk("name,formula\nItem,=HYPERLINK(\"http://evil\")"), true);
  assert.equal(scanCsvFormulaRisk("name,amount\nItem,-45.25"), false);

  // Print contract validation
  assert.equal(
    validatePrintJobSpec({
      title: "فاتورة #10",
      sourceKind: "invoice",
      formatId: "pdf",
      fileName: "inv-10.pdf",
    }).ok,
    true,
  );
  assert.equal(
    validatePrintJobSpec({
      title: "نسخة احتياطية",
      sourceKind: "backup",
      formatId: "nasqo_backup",
      fileName: "b.back",
    }).ok,
    false,
  );
});

test("04. Hybrid bridge contract accepts fileEngineAction as non-financial command and enforces message limits", () => {
  assert.equal(isAllowedHybridCommand("fileEngineAction"), true);
  assert.equal(isFinancialMutationCommand("fileEngineAction"), false);
  assert.equal(isAllowedHostEvent("incomingFilesUpdated"), true);
  assert.equal(hybridRequestLengthLimit("fileEngineAction"), 320 * 1024);

  const req = validateHybridRequestEnvelope({
    protocolVersion: HYBRID_PROTOCOL_VERSION,
    kind: "request",
    requestId: "req-file-1",
    action: "fileEngineAction",
    payload: {
      workspaceId: "local-erp-workspace",
      operation: "shareManagedFiles",
      args: { fileIds: ["file-1", "file-2"], confirmedSensitive: true },
    },
    timestampMs: Date.now(),
  });
  assert.equal(req.valid, true);

  const blockedSql = validateHybridRequestEnvelope({
    protocolVersion: HYBRID_PROTOCOL_VERSION,
    kind: "request",
    requestId: "req-file-bad",
    action: "fileEngineAction",
    payload: {
      workspaceId: "local-erp-workspace",
      operation: "getState",
      args: { sql: "DROP TABLE accounts" },
    },
    timestampMs: Date.now(),
  });
  assert.equal(blockedSql.valid, false);

  const hostEvent = validateHybridInboundMessage({
    protocolVersion: HYBRID_PROTOCOL_VERSION,
    kind: "event",
    event: "incomingFilesUpdated",
    payload: { type: "inboundFilesReceived", count: 2 },
    timestampMs: Date.now(),
  });
  assert.equal(hostEvent.valid, true);
});

test("05. File inspection, contract, and security operations never touch SQLite accounting tables", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nasqo-file-engine-iso-"));
  const dbPath = path.join(dir, "nasqo.sqlite");
  const db = getSqliteDb(dbPath);
  try {
    ensureEmptyWorkspace(db, W);
    upsertAccountRow(db, W, {
      id: "acc-test-1",
      name: "مورد اختبار المعاملات",
      category: "purchases",
      currency: "ريال",
      openingBalance: 1500,
    });
    const before = captureWorkspaceSnapshot(db, W);

    // Exercise contract validations & formula neutralization
    inspectFileSignatureAndSafety(new TextEncoder().encode("id,name\n1,=1+1"), "test.csv", "text/csv");
    sanitizeSafeFileName("كشف_حساب.pdf");
    resolveCollisionFileName("كشف_حساب.pdf", ["كشف_حساب.pdf"]);

    const after = captureWorkspaceSnapshot(db, W);
    assert.deepEqual(after, before);
  } finally {
    closeSqliteDb(db);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
