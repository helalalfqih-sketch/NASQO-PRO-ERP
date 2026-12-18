import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { arabicFeedback, isPositiveNotice } from "../src/utils/arabicFeedback.ts";
import { backupSaveFeedback } from "../src/utils/backupDialogFeedback.ts";
import { resolveWhatsAppActionPolicy } from "../src/utils/whatsappDocumentShare.ts";

test("wrapped native settings, workspace and stock diagnostics are localized without losing meaning", () => {
  assert.match(arabicFeedback(new Error("Error: Workspace mismatch")), /مساحة العمل/);
  assert.match(arabicFeedback("Exception: Invalid settings"), /الإعدادات/);
  assert.match(arabicFeedback("Bad state: Missing baseline"), /رصيد المخزون الافتتاحي/);
  assert.match(arabicFeedback("Error: Failed to fetch"), /الاتصال/);
  assert.match(arabicFeedback("Operation identity reused with different content"), /تغيّرت بيانات العملية/);
});

const catalogDenial = "Catalog changes require a local-only workspace";

test("the exact local-only catalog denial and supported wrappers explain why saving failed", () => {
  for (const raw of [catalogDenial, "Error: " + catalogDenial, "Exception: " + catalogDenial, "Bad state: " + catalogDenial]) {
    for (const value of [raw, new Error(raw)]) {
      const visible = arabicFeedback(value);
      assert.equal(visible, "تعذّر الحفظ. تعديل السجلات متاح في مساحة عمل محلية فقط.");
      assert.equal(isPositiveNotice(visible), false);
    }
  }
});

test("extra catalog denial text cannot leak through Arabic feedback or imply success", () => {
  const fallback = "تعذر حفظ السجل؛ بقيت المدخلات لإعادة المحاولة.";
  for (const raw of [
    catalogDenial + " — بيانات خاصة PRIVATE_SENTINEL",
    "تم الحفظ " + catalogDenial,
    "Bad state: " + catalogDenial + " PRIVATE_SENTINEL",
    "Error: Exception: " + catalogDenial,
    "Provider: " + catalogDenial,
  ]) {
    const visible = arabicFeedback(new Error(raw), fallback);
    assert.equal(visible, fallback);
    assert.equal(isPositiveNotice(visible), false);
  }
});

test("Arabic monetary validation text stays exact, including decimal precision, date and account identifiers", () => {
  for (const text of [
    "لا يمكن ترحيل الفاتورة: الرصيد 1.025 ريال. الصنف ABC-001.",
    "الفترة مغلقة حتى 2026-12-01.",
    "اسم الحساب مكرر بالفعل في SQLite",
  ]) assert.equal(arabicFeedback(new Error(text)), text);
});

test("provider tokens, URLs, raw SQL, credentials and appended diagnostics never leak to Arabic users", () => {
  const fallback = "تعذر استيراد الملف؛ لم تتغير بياناتك.";
  for (const raw of [
    "Error: Invalid settings; token=PRIVATE_SENTINEL",
    "Error: Workspace mismatch https://example.invalid/PRIVATE_SENTINEL",
    "تعذر الحفظ: SQLITE_CONSTRAINT PRIVATE_SENTINEL",
    "DatabaseException: SELECT password FROM users",
    "TypeError: PRIVATE_SENTINEL someone@example.invalid",
  ]) {
    const visible = arabicFeedback(new Error(raw), fallback);
    assert.equal(visible, fallback);
    assert.equal(isPositiveNotice(visible), false);
    assert.doesNotMatch(visible, /PRIVATE_SENTINEL|SQLITE_|token=|DatabaseException|TypeError/);
  }
});

test("localized failures never acquire a success status and contextual fallbacks remain intact", () => {
  for (const message of [
    "تعذر حفظ النسخة المحلية؛ لم يكتمل الحفظ.",
    "تعذر حفظ النسخة في Google Drive؛ لم يكتمل الرفع.",
    "تعذر استيراد البطاقات؛ لم يُؤكّد الحفظ.",
    "تعذر حذف السجل؛ بقيت البيانات دون تغيير.",
  ]) {
    assert.equal(arabicFeedback("INTERNAL_DIAGNOSTIC", message), message);
    assert.equal(isPositiveNotice(message), false);
  }
  assert.equal(isPositiveNotice("تم حفظ النسخة الاحتياطية بنجاح"), true);
});

test("every new operational error display boundary uses the shared safe formatter", () => {
  const surfaces: Record<string, number> = {
    "SystemSettingsPage.tsx": 1,
    "FullSqliteImportModal.tsx": 6,
    "DataImportReview.tsx": 5,
    "LegacyRecordsPanel.tsx": 3,
    "DeleteRecordDialog.tsx": 1,
    "BackupNameModal.tsx": 2,
    "erp/SmartProInvoicesPanel.tsx": 3,
    "erp/SmartProReportsPanel.tsx": 3,
    "erp/SmartProVouchersPanel.tsx": 2,
    "erp/SmartProReturnsPanel.tsx": 3,
    "erp/SmartProTransfersPanel.tsx": 2,
    "erp/ErpRecordManager.tsx": 1,
  };
  for (const [name, expected] of Object.entries(surfaces)) {
    const src = readFileSync(new URL("../src/components/" + name, import.meta.url), "utf8");
    assert.equal((src.match(/\barabicFeedback\(/g) ?? []).length, expected, name);
    assert.doesNotMatch(src, /(?:setError|setSubmitError|setSaveError|onNotify|setDownloadState)\(\s*(?:err|error|e) instanceof Error\s*\?\s*(?:err|error|e)\.message/, name);
  }
});

test("all 32 source fallback messages are Arabic, reject secrets, and never imply success", () => {
  const surfaces: Record<string, number> = {
    "SystemSettingsPage.tsx":1, "FullSqliteImportModal.tsx":6,
    "DataImportReview.tsx":5, "LegacyRecordsPanel.tsx":3,
    "DeleteRecordDialog.tsx":1, "BackupNameModal.tsx":2,
    "erp/SmartProInvoicesPanel.tsx":3, "erp/SmartProReportsPanel.tsx":3,
    "erp/SmartProVouchersPanel.tsx":2, "erp/SmartProReturnsPanel.tsx":3,
    "erp/SmartProTransfersPanel.tsx":2, "erp/ErpRecordManager.tsx":1,
  };
  let count = 0;
  for (const [file, expected] of Object.entries(surfaces)) {
    const src = readFileSync(new URL("../src/components/" + file, import.meta.url), "utf8");
    const matched = [...src.matchAll(/\barabicFeedback\(\s*(?:err|e|error),\s*(["'])(.*?)\1\)/g)];
    assert.equal(matched.length, expected, file + ": contextual fallback missing");
    for (const [, , fallback] of matched) {
      assert.match(fallback, /[ء-ي]/, file);
      assert.equal(isPositiveNotice(fallback), false, file);
      assert.equal(arabicFeedback("TypeError: token=PRIVATE_SENTINEL", fallback), fallback, file);
      count++;
    }
  }
  assert.equal(count, 32);
});

test("backup failure retains the dialog and never reports success before a resolved save", () => {
  const src = readFileSync(new URL("../src/components/BackupNameModal.tsx", import.meta.url), "utf8");
  assert.match(src, /data-testid="backup-save-error"/);
  assert.match(src, /role="alert"/);
  assert.match(src, /catch \(error\)\s*\{[^}]+setSaveError\(arabicFeedback\(error,/g);
  // Approved composite backup-lifecycle contract (PR #69 comment 7700917246):
  // verify production decision function and actual BackupNameModal caller binding
  // instead of the obsolete unconditional triggerHaptic("success"); onClose() snippet.
  assert.doesNotMatch(src, /await onSave(?:Local|ToGoogle)\([^)]*\);\s*triggerHaptic\("success"\);\s*onClose\(\);/);
  assert.match(src, /const result = await onSaveLocal\(trimmed\);\s*finish\(operation, result, "local"\);/);
  assert.match(src, /const result = await onSaveToGoogle\(trimmed\);\s*finish\(operation, result, "cloud"\);/);
  assert.match(src, /const feedback = backupSaveFeedback\(result, target\);/);
  assert.match(src, /if \(feedback\.success\) triggerHaptic\("success"\);/);
  assert.match(src, /if \(feedback\.close\) onClose\(\);/);
  for (const target of ["local", "cloud"] as const) {
    assert.equal(backupSaveFeedback("saved", target).success, true);
    assert.equal(backupSaveFeedback("saved", target).close, true);
    for (const result of [undefined, null, false, {}, "cancelled", "failed"]) {
      const feedback = backupSaveFeedback(result, target);
      assert.equal(feedback.success, false);
      assert.equal(feedback.close, false);
      assert.equal(isPositiveNotice(feedback.message), false);
    }
  }
  assert.equal(backupSaveFeedback("requested").success, false);
  assert.equal(backupSaveFeedback("requested", "cloud").close, false);
});

test("locale support is not invented: current workspace remains Arabic-only until authorized opt-in English", () => {
  const setup = readFileSync(new URL("../src/components/BusinessSetupModal.tsx", import.meta.url), "utf8");
  const root = readFileSync(new URL("../src/Prototype.tsx", import.meta.url), "utf8");
  assert.match(setup, /aria-label="لغة الواجهة" value="ar" disabled/);
  assert.match(root, /ref=\{referenceAppRoot\}[^\n]+dir="rtl"/);
});

test("Android invoice offers WhatsApp only when the save path can open sharing", () => {
  const source = readFileSync(new URL("../src/Prototype.tsx", import.meta.url), "utf8");
  const invoice = source.slice(source.indexOf("function InvoiceModal("));
  assert.match(invoice, /const showInvoiceWhatsApp = !hybridLocal \|\| \(!pendingReceipt\(\) && !\(isReturn && !editingEntry\)\);/);
  const footer = invoice.match(/<footer className="invoice-modal-footer">[\s\S]*?<\/footer>/)?.[0];
  assert.ok(footer);
  assert.match(footer, /\{showInvoiceWhatsApp \? \([\s\S]*?data-testid="invoice-save-whatsapp-btn"[\s\S]*?\) : null\}/);
  assert.match(footer, /whatsAppAction\.label/);
  assert.match(invoice, /const whatsAppAction = resolveWhatsAppActionPolicy\(/);
  assert.deepEqual(
    resolveWhatsAppActionPolicy({
      hasEditingEntry: false,
      dirty: true,
      isImmutablePostedOrImported: false,
      metadataOnly: false,
      hybridLocal: true,
    }),
    { mode: "save-and-share", label: "حفظ وفتح واتساب" },
  );
  assert.deepEqual(
    resolveWhatsAppActionPolicy({
      hasEditingEntry: false,
      dirty: true,
      isImmutablePostedOrImported: false,
      metadataOnly: false,
      hybridLocal: false,
    }),
    { mode: "save-and-share", label: "حفظ وإرسال واتس" },
  );
  assert.deepEqual(
    resolveWhatsAppActionPolicy({
      hasEditingEntry: true,
      dirty: false,
      isImmutablePostedOrImported: true,
      metadataOnly: false,
      hybridLocal: true,
    }),
    { mode: "share-persisted-only", label: "إرسال واتساب" },
  );
  assert.deepEqual(
    resolveWhatsAppActionPolicy({
      hasEditingEntry: true,
      dirty: true,
      isImmutablePostedOrImported: true,
      metadataOnly: false,
      hybridLocal: true,
    }),
    { mode: "block-unsaved-immutable", label: "إرسال واتساب" },
  );
  assert.deepEqual(
    resolveWhatsAppActionPolicy({
      hasEditingEntry: true,
      dirty: true,
      isImmutablePostedOrImported: true,
      metadataOnly: true,
      hybridLocal: true,
    }),
    { mode: "save-metadata-then-share", label: "حفظ البيان وواتساب" },
  );
  assert.match(footer, /data-testid="invoice-save-btn"[\s\S]*?التحقق من نتيجة الحفظ[\s\S]*?حفظ المردود/);
  assert.match(footer, /disabled=\{saving \|\| sharingWhatsApp\}/);
  assert.match(footer, /whatsAppAction\.mode === "block-unsaved-immutable"/);
  assert.match(invoice, /if\(metadataOnly&&editingEntry\)/);
  assert.match(footer, /style=\{showInvoiceWhatsApp \? undefined : \{ gridTemplateColumns: "minmax\(0, 1fr\) auto" \}\}/);
});

test("UniversalDocumentActionsModal uses grammatically standard Arabic progress wording", () => {
  const modal = readFileSync(new URL("../src/components/UniversalDocumentActionsModal.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(modal, /جاري\s/);
  assert.match(modal, /جارٍ تجهيز المستند/);
  assert.match(modal, /جارٍ النقل الآمن/);
});
