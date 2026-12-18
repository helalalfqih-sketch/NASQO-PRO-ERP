import { useMemo, useState } from "react";
import { MobileScroll } from "../mobile";
import type { AccountCategory, InventoryItemRecord } from "../types";
import { parseAccountCards, type AccountCardImport } from "../utils/accountCsvImport";
import {
  analyzeItemsWorkbook,
  preferredItemsSheet,
  type AnalyzedItemRow,
  type BulkEquivalentIssueGroup,
  type EditableItemRowField,
  type ImportIssueCategory,
  type ImportRowOverride,
  type ImportUnitOverride,
  type ImportedInventoryItemInput,
  type ItemsImportAnalysis,
} from "../utils/importItemsFile";
import {
  buildCatalogImportTemplateXlsxBytes,
  buildRejectedCatalogRowsXlsxBytes,
} from "../utils/catalogWorkbook";
import { outputBytes, reportOutputOutcomeText } from "../utils/reportDocument";
import { readImportWorkbook } from "../utils/tabularImport";
import type { RestoreReview } from "../utils/restoreApproval";
import { arabicFeedback } from "../utils/arabicFeedback";
import { QuickCreateButton, QuickCreateField } from "./QuickCreateSystem";

export type ImportReview = {
  kind: "accounts" | "items";
  bytes: Uint8Array;
  fileName: string;
  defaultCurrency: string;
  currencies?: readonly string[];
  existingItems?: readonly InventoryItemRecord[];
};

export type RowFilterKind = "all" | "valid" | "invalid" | "duplicate" | "conflict" | "warnings";

type CommittedBatchSummary = {
  inserted: number;
  skipped: number;
  remainingInvalid: number;
};

const ROW_PAGE_SIZE = 50;

export function DataImportReview({
  review,
  busy,
  isHybrid = false,
  onQuickCreateCurrency,
  onCancel,
  onConfirm,
}: {
  review: ImportReview;
  busy: boolean;
  isHybrid?: boolean;
  onQuickCreateCurrency?: (onSelect: (currencyValue: string) => void, initialName?: string) => void;
  onQuickCreateAccountGroup?: (onSelect: (groupId: number) => void, defaultCurrency?: string) => void;
  onCancel: () => void;
  onConfirm: (
    rows: AccountCardImport[] | ImportedInventoryItemInput[],
    options?: { keepOpen?: boolean },
  ) => void | Promise<{ inserted?: number; skipped?: number; total?: number } | void>;
}) {
  const [category, setCategory] = useState<AccountCategory | "">("");
  const [selectedCurrency, setSelectedCurrency] = useState("");
  const [templateNotice, setTemplateNotice] = useState("");
  const [exportNotice, setExportNotice] = useState("");
  const [exportBusy, setExportBusy] = useState(false);
  const [sheet, setSheet] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [validOnlyMode, setValidOnlyMode] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [unitOverrides, setUnitOverrides] = useState<Record<number, ImportUnitOverride>>({});
  const [rowOverrides, setRowOverrides] = useState<Record<number, ImportRowOverride>>({});
  const [bulkUnitMappings, setBulkUnitMappings] = useState<Record<string, number>>({});
  const [bulkDrafts, setBulkDrafts] = useState<Record<string, string>>({});
  const [bulkFixDrafts, setBulkFixDrafts] = useState<Record<string, string>>({});
  const [rowFilter, setRowFilter] = useState<RowFilterKind>("all");
  const [rowSearch, setRowSearch] = useState("");
  const [page, setPage] = useState(0);
  const [expandedRow, setExpandedRow] = useState<number | null>(null);
  const [mappingError, setMappingError] = useState("");
  const [lastCommittedBatch, setLastCommittedBatch] = useState<CommittedBatchSummary | null>(null);

  const workbook = useMemo(() => {
    try {
      return { book: readImportWorkbook(review.bytes), error: "" };
    } catch (e) {
      return { book: null, error: arabicFeedback(e, "تعذر قراءة الملف") };
    }
  }, [review.bytes]);

  const names = workbook.book?.SheetNames ?? [];
  const selectedSheet = sheet || (workbook.book ? preferredItemsSheet(workbook.book) : "");

  const availableCurrencies = useMemo(
    () => [...new Set([...(review.currencies ?? []), review.defaultCurrency].filter(Boolean))],
    [review.currencies, review.defaultCurrency],
  );

  const parsed = useMemo<{
    rows: AccountCardImport[] | ImportedInventoryItemInput[];
    analysis: ItemsImportAnalysis | null;
    error: string;
    blocked: boolean;
    notices: string[];
  }>(() => {
    try {
      if (!workbook.book) throw new Error(workbook.error);
      if (review.kind === "items") {
        const analysis = analyzeItemsWorkbook(workbook.book, selectedCurrency, {
          sheetName: selectedSheet,
          existingItems: review.existingItems,
          unitOverrides,
          rowOverrides,
          bulkUnitMappings,
          requireExplicitCurrency: true,
          knownCurrencies: review.currencies && review.currencies.length > 0 ? review.currencies : undefined,
          nativeBaseCurrencyOnly: isHybrid,
        });
        return {
          rows: analysis.validItems,
          analysis,
          error: analysis.headerError,
          blocked: analysis.errorCount > 0 || Boolean(analysis.headerError),
          notices: analysis.notices,
        };
      }
      const rows = parseAccountCards(review.bytes, review.defaultCurrency, category || undefined);
      const blocked = rows.some((r) => r.openingBalance !== 0);
      return { rows, analysis: null, error: "", blocked, notices: [] };
    } catch (e) {
      return {
        rows: [],
        analysis: null,
        error: arabicFeedback(e, "تعذر قراءة الملف"),
        blocked: false,
        notices: [],
      };
    }
  }, [
    review,
    category,
    selectedCurrency,
    selectedSheet,
    workbook,
    unitOverrides,
    rowOverrides,
    bulkUnitMappings,
    isHybrid,
  ]);

  const analysis = parsed.analysis;

  const filterCounts = useMemo(() => {
    if (!analysis) {
      return { all: 0, valid: 0, invalid: 0, duplicate: 0, conflict: 0, warnings: 0 };
    }
    let duplicate = 0;
    let conflict = 0;
    let warnings = 0;
    for (const r of analysis.rows) {
      if (r.hasDuplicate) duplicate += 1;
      if (r.hasConflict) conflict += 1;
      if (r.warnings.length > 0) warnings += 1;
    }
    return {
      all: analysis.rows.length,
      valid: analysis.newItemsCount,
      invalid: analysis.invalidRowsCount,
      duplicate,
      conflict,
      warnings,
    };
  }, [analysis]);

  const filteredRows = useMemo(() => {
    if (!analysis) return [];
    const q = rowSearch.trim().toLowerCase();
    return analysis.rows.filter((r) => {
      if (r.rowNumber !== expandedRow) {
        if (rowFilter === "valid" && r.status !== "new") return false;
        if (rowFilter === "invalid" && r.status !== "error") return false;
        if (rowFilter === "duplicate" && !r.hasDuplicate) return false;
        if (rowFilter === "conflict" && !r.hasConflict) return false;
        if (rowFilter === "warnings" && r.warnings.length === 0) return false;
      }
      if (!q) return true;
      return (
        String(r.rowNumber).includes(q) ||
        r.itemName.toLowerCase().includes(q) ||
        r.sku.toLowerCase().includes(q) ||
        r.legacyIdText.toLowerCase().includes(q) ||
        r.unit.toLowerCase().includes(q) ||
        r.currencyCode.toLowerCase().includes(q) ||
        r.errors.some((m) => m.toLowerCase().includes(q))
      );
    });
  }, [analysis, expandedRow, rowFilter, rowSearch]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / ROW_PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = useMemo(
    () => filteredRows.slice(safePage * ROW_PAGE_SIZE, (safePage + 1) * ROW_PAGE_SIZE),
    [filteredRows, safePage],
  );

  const applyBulkUnitMapping = (groupKey: string, level: 2 | 3) => {
    setMappingError("");
    const raw = (bulkDrafts[groupKey] ?? "").trim();
    const factor = Number(raw);
    if (!raw || !Number.isInteger(factor) || factor < 1 || factor > 1e7) {
      setMappingError(`أدخل معامل تحويل صحيحًا موجبًا (1 إلى 10,000,000) للوحدة ${level}.`);
      return;
    }
    setBulkUnitMappings((prev) => ({ ...prev, [groupKey]: factor }));
    setConfirmed(false);
  };

  const applyAllEnteredUnitMappings = () => {
    if (!analysis) return;
    setMappingError("");
    const nextEntries: Array<[string, number]> = [];
    for (const grp of analysis.unitGroups) {
      const raw = (bulkDrafts[grp.key] ?? "").trim();
      if (!raw) continue;
      const factor = Number(raw);
      if (!Number.isInteger(factor) || factor < 1 || factor > 1e7) {
        setMappingError(`معامل (${grp.baseUnit} ← ${grp.targetUnit}) يجب أن يكون عددًا صحيحًا موجبًا.`);
        return;
      }
      nextEntries.push([grp.key, factor]);
    }
    if (nextEntries.length === 0) {
      setMappingError("أدخل معاملًا واحدًا على الأقل قبل التطبيق الجماعي.");
      return;
    }
    setBulkUnitMappings((prev) => ({ ...prev, ...Object.fromEntries(nextEntries) }));
    setConfirmed(false);
  };

  const clearBulkUnitMapping = (groupKey: string) => {
    setMappingError("");
    setBulkUnitMappings((prev) => {
      const next = { ...prev };
      delete next[groupKey];
      return next;
    });
    setConfirmed(false);
  };

  const updateRowField = (rowNumber: number, fieldKey: EditableItemRowField, value: string) => {
    setMappingError("");
    setRowOverrides((prev) => ({
      ...prev,
      [rowNumber]: {
        ...(prev[rowNumber] ?? {}),
        [fieldKey]: value,
      },
    }));
    setConfirmed(false);
  };

  const patchRowOverridesBatch = (
    rowNumbers: readonly number[],
    buildPatch: (row: AnalyzedItemRow | undefined) => ImportRowOverride,
  ) => {
    if (!analysis) return;
    setMappingError("");
    const byNum = new Map(analysis.rows.map((r) => [r.rowNumber, r]));
    setRowOverrides((prev) => {
      const next = { ...prev };
      for (const rn of rowNumbers) {
        const patch = buildPatch(byNum.get(rn));
        next[rn] = { ...(next[rn] ?? {}), ...patch };
      }
      return next;
    });
    setConfirmed(false);
  };

  const resetRowOverrides = (rowNumber: number) => {
    setRowOverrides((prev) => {
      const next = { ...prev };
      delete next[rowNumber];
      return next;
    });
    setUnitOverrides((prev) => {
      const next = { ...prev };
      delete next[rowNumber];
      return next;
    });
    setConfirmed(false);
  };

  const applyBulkFixGroup = (grp: BulkEquivalentIssueGroup, actionValue?: string) => {
    if (!analysis) return;
    setMappingError("");
    if (grp.fixKind === "collapse_orphan_extra_units") {
      patchRowOverridesBatch(grp.affectedRows, () => ({
        unit2: "",
        count2: "",
        sprice2: "",
        unit3: "",
        count3: "",
        sprice3: "",
        defaultUnit: "1",
      }));
      return;
    }
    if (grp.fixKind === "clear_stock_quantity") {
      patchRowOverridesBatch(grp.affectedRows, () => ({ clearQuantity: true }));
      return;
    }
    if (grp.fixKind === "set_default_unit_base") {
      patchRowOverridesBatch(grp.affectedRows, () => ({ defaultUnit: "1" }));
      return;
    }
    if (grp.fixKind === "native_base_currency_only") {
      patchRowOverridesBatch(grp.affectedRows, () => ({ currencyCode: "ريال" }));
      return;
    }
    if (grp.fixKind === "create_or_map_currency") {
      const target = (actionValue ?? bulkFixDrafts[grp.equivalenceKey] ?? "").trim();
      if (!target) {
        setMappingError("اختر عملة بديلة أو أنشئ العملة المفقودة أولًا.");
        return;
      }
      patchRowOverridesBatch(grp.affectedRows, () => ({ currencyCode: target }));
      return;
    }
    if (grp.fixKind === "set_status") {
      const target = (actionValue ?? bulkFixDrafts[grp.equivalenceKey] ?? "نشط").trim();
      patchRowOverridesBatch(grp.affectedRows, () => ({ isActive: target }));
      return;
    }
    if (grp.fixKind === "set_or_clear_expiry_date") {
      const target = (actionValue ?? bulkFixDrafts[grp.equivalenceKey] ?? "").trim();
      patchRowOverridesBatch(grp.affectedRows, () => ({ expiryDate: target }));
    }
  };

  const handleExportRejectedRows = () => {
    if (!analysis || analysis.invalidRowsCount === 0 || exportBusy) return;
    setExportBusy(true);
    setExportNotice("");
    const stem = review.fileName.replace(/\.[^.]+$/, "") || "catalog";
    void buildRejectedCatalogRowsXlsxBytes(analysis)
      .then((bytes) =>
        outputBytes(
          bytes,
          `صفوف-مرفوضة-${stem}.xlsx`,
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "save",
        ),
      )
      .then((outcome) => {
        setExportNotice(reportOutputOutcomeText(outcome, "ملف الصفوف المرفوضة"));
      })
      .catch((err) => {
        setExportNotice(arabicFeedback(err, "تعذر تصدير الصفوف المرفوضة."));
      })
      .finally(() => setExportBusy(false));
  };

  const canUseValidOnly = Boolean(
    review.kind === "items" &&
      analysis &&
      !parsed.error &&
      analysis.invalidRowsCount > 0 &&
      analysis.newItemsCount > 0,
  );
  const effectiveValidOnly = canUseValidOnly && validOnlyMode;
  const hasSheetBlocker = Boolean(
    analysis && !analysis.hasCurrencyColumn && analysis.notices.length === 0 && !selectedCurrency.trim(),
  );

  const isIdempotentAllExisting = Boolean(
    review.kind === "items" &&
      analysis &&
      !hasSheetBlocker &&
      analysis.errorCount === 0 &&
      analysis.newItemsCount === 0 &&
      analysis.existingItemsCount > 0,
  );

  const canConfirm =
    !busy &&
    confirmed &&
    !parsed.error &&
    (review.kind === "accounts"
      ? parsed.rows.length > 0 && !parsed.blocked
      : Boolean(
          analysis &&
            !hasSheetBlocker &&
            ((parsed.rows.length > 0 &&
              analysis.newItemsCount > 0 &&
              (analysis.errorCount === 0 || effectiveValidOnly)) ||
              isIdempotentAllExisting),
        ));

  const formatIssueBadge = (cat: ImportIssueCategory) => {
    switch (cat) {
      case "existing_item":
        return "موجود";
      case "duplicate_id":
      case "duplicate_barcode":
      case "conflict":
        return "تعارض/تكرار";
      case "invalid_date":
        return "تاريخ";
      case "missing_unit_conversion":
      case "contradictory_unit":
      case "suspicious_unit_conversion":
        return "وحدة";
      case "invalid_price":
      case "missing_price":
        return "سعر";
      case "missing_currency":
        return "عملة";
      case "stock_quantity_not_allowed":
        return "كمية";
      default:
        return "تنبيه";
    }
  };

  const hasEnteredBulkDraft = Boolean(
    analysis?.unitGroups.some((g) => (bulkDrafts[g.key] ?? "").trim().length > 0),
  );

  const labels =
    review.kind === "accounts"
      ? ["الحساب", "الهاتف", "التصنيف", "العملة", "الرصيد", "الاتجاه"]
      : ["الصف", "الحالة", "الصنف", "الباركود", "الوحدة", "سعر الشراء", "سعر البيع", "العملة", "الانتهاء", "الإجراء"];

  const primaryButtonText = effectiveValidOnly
    ? `استيراد الصفوف الصالحة فقط (${analysis?.newItemsCount ?? 0})`
    : "استيراد البطاقات";

  return (
    <div className="center-modal-layer data-import-review">
      <section className="ref-dialog-card" role="dialog" aria-modal="true" aria-label="مراجعة الاستيراد">
        <MobileScroll className="import-review-scroll">
          <h2>مراجعة استيراد {review.kind === "items" ? "بطاقات الأصناف" : "بطاقات الحسابات"}</h2>
          <p>{review.fileName}</p>
          <p>إضافة البطاقات الجديدة فقط وتجاوز الموجودة. لن يُنشأ رصيد مخزون أو قيد مالي ولن تتغير الأرصدة الحالية.</p>
          {review.kind === "items" ? (
            <p>
              {analysis && !analysis.hasCurrencyColumn && analysis.notices.length === 0
                ? "الملف لا يتضمن عمود «العملة» — يلزم اختيار العملة صراحةً قبل الاستيراد."
                : <>العملة الافتراضية للمنشأة: <strong>{review.defaultCurrency}</strong></>}
            </p>
          ) : (
            <div className="import-account-currency-row">
              <span>
                العملة الافتراضية للمنشأة: <strong>{review.defaultCurrency}</strong>
              </span>
              {!isHybrid && onQuickCreateCurrency ? (
                <QuickCreateButton
                  ariaLabel="إضافة عملة جديدة للمنشأة"
                  entityKind="currency"
                  variant="pill"
                  label="عملة جديدة"
                  testId="import-accounts-currency-quick-create"
                  onClick={() => onQuickCreateCurrency(() => {})}
                />
              ) : null}
            </div>
          )}

          {review.kind === "accounts" ? (
            <label>
              التصنيف عند غيابه من الملف{" "}
              <select
                aria-label="تصنيف الحسابات المستوردة"
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value as AccountCategory);
                  setConfirmed(false);
                }}
              >
                <option value="">اختر التصنيف</option>
                {Object.entries({
                  purchases: "المشتريات",
                  sales: "المبيعات",
                  clients: "العملاء",
                  employees: "الموظفون",
                  transfers: "الحوالات",
                  shop: "المحل",
                }).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <div className="import-toolbar-row">
              <label>
                ورقة الأصناف{" "}
                <select
                  aria-label="ورقة الأصناف"
                  value={selectedSheet}
                  onChange={(e) => {
                    setSheet(e.target.value);
                    setUnitOverrides({});
                    setRowOverrides({});
                    setBulkUnitMappings({});
                    setExpandedRow(null);
                    setPage(0);
                    setValidOnlyMode(false);
                    setLastCommittedBatch(null);
                    setConfirmed(false);
                  }}
                >
                  {names.map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </label>
              {analysis && !analysis.hasCurrencyColumn && analysis.notices.length === 0 ? (
                <label>
                  عملة الأصناف المستوردة{" "}
                  <QuickCreateField
                    entityKind="currency"
                    buttonAriaLabel="إضافة عملة جديدة للأصناف"
                    testId="import-currency-quick-create"
                    onQuickCreate={
                      !isHybrid && onQuickCreateCurrency
                        ? () =>
                            onQuickCreateCurrency((createdCurrency) => {
                              setSelectedCurrency(createdCurrency);
                              setConfirmed(false);
                            })
                        : undefined
                    }
                  >
                    <select
                      aria-label="عملة الأصناف المستوردة"
                      data-testid="import-items-currency-select"
                      value={selectedCurrency}
                      onChange={(e) => {
                        setSelectedCurrency(e.target.value);
                        setConfirmed(false);
                      }}
                    >
                      <option value="">اختر العملة</option>
                      {[...new Set([...availableCurrencies, "ريال", "عملة 2", "دولار"].filter(Boolean))].map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </QuickCreateField>
                </label>
              ) : null}
              <button
                type="button"
                className="ref-btn"
                data-testid="download-items-template-btn"
                onClick={() => {
                  setTemplateNotice("");
                  void buildCatalogImportTemplateXlsxBytes()
                    .then((bytes) =>
                      outputBytes(
                        bytes,
                        "نموذج استيراد الاصناف.xlsx",
                        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        "save",
                      ),
                    )
                    .then(() => setTemplateNotice("تم حفظ نموذج استيراد الأصناف (13 عمودًا)."))
                    .catch(() => setTemplateNotice("تعذر حفظ نموذج الاستيراد."));
                }}
              >
                تحميل نموذج Excel (13 عمودًا)
              </button>
              {analysis && analysis.invalidRowsCount > 0 ? (
                <button
                  type="button"
                  className="ref-btn"
                  data-testid="export-rejected-rows-btn"
                  disabled={exportBusy}
                  onClick={handleExportRejectedRows}
                >
                  {exportBusy ? "جارٍ التصدير..." : `تصدير الصفوف المرفوضة (${analysis.invalidRowsCount})`}
                </button>
              ) : null}
              {templateNotice ? <small role="status">{templateNotice}</small> : null}
              {exportNotice ? (
                <small role="status" data-testid="export-rejected-status">
                  {exportNotice}
                </small>
              ) : null}
            </div>
          )}

          {lastCommittedBatch ? (
            <div className="import-review-success" role="status" data-testid="import-partial-commit-banner">
              <strong>تم حفظ الدفعة الصالحة في معاملة مستقلة:</strong> أُضيفت{" "}
              <b>{lastCommittedBatch.inserted}</b> بطاقة جديدة (تُجوزت {lastCommittedBatch.skipped} موجودة).{" "}
              {lastCommittedBatch.remainingInvalid > 0
                ? `بقيت ${lastCommittedBatch.remainingInvalid} صفوف مرفوضة معروضة أدناه لتصحيحها أو تصديرها دون التأثير على البيانات المحفوظة.`
                : "اكتملت جميع الصفوف بنجاح."}
            </div>
          ) : null}

          {parsed.notices.map((message) => (
            <p key={message} role="status">
              {message}
            </p>
          ))}

          {analysis && !parsed.error ? (
            <>
              <div className="import-summary-grid" data-testid="import-review-summary">
                <div>إجمالي الصفوف: <strong>{analysis.totalRows}</strong></div>
                <div>صالحة وجديدة: <strong>{analysis.newItemsCount}</strong></div>
                <div>أصناف موجودة (تُتجاوز): <strong>{analysis.existingItemsCount}</strong></div>
                <div>صفوف مرفوضة: <strong>{analysis.invalidRowsCount}</strong></div>
                <div>إجمالي الأخطاء: <strong>{analysis.errorCount}</strong></div>
                <div>أرقام مكررة: <strong>{analysis.duplicateIdCount}</strong></div>
                <div>باركود مكرر: <strong>{analysis.duplicateBarcodeCount}</strong></div>
                <div>سجلات متعارضة: <strong>{analysis.conflictCount}</strong></div>
                <div>تواريخ غير صالحة: <strong>{analysis.invalidDateCount}</strong></div>
                <div>تحويلات وحدات ناقصة/مشبوهة: <strong>{analysis.missingUnitConversionCount + analysis.suspiciousUnitCount}</strong></div>
                <div>عملات غير معرّفة: <strong>{analysis.missingCurrencyCount}</strong></div>
                <div>أسعار غير صالحة: <strong>{analysis.invalidPriceCount}</strong></div>
                <div>أسعار مفقودة: <strong>{analysis.missingPriceCount}</strong></div>
                <div>صفوف فارغة متجاهلة: <strong>{analysis.skippedBlankRows}</strong></div>
              </div>
              <p className="import-reconcile-line" data-testid="import-reconciliation-equation">
                مطابقة العدد: {analysis.totalRows} صف = {analysis.newItemsCount} صالحة +{" "}
                {analysis.existingItemsCount} موجودة + {analysis.invalidRowsCount} مرفوضة
              </p>

              {analysis.unitGroups.length > 0 ? (
                <div className="import-panel-box" data-testid="import-unit-mapping-panel">
                  <div className="import-panel-head">
                    <strong>ربط وتصحيح معاملات الوحدات (يدوي أو جماعي بدون افتراض تلقائي)</strong>
                    {hasEnteredBulkDraft ? (
                      <button
                        type="button"
                        className="ref-btn"
                        data-testid="apply-all-unit-mappings-btn"
                        onClick={applyAllEnteredUnitMappings}
                      >
                        تطبيق جميع المعاملات المدخلة
                      </button>
                    ) : null}
                  </div>
                  {mappingError ? (
                    <p role="alert" className="import-review-error">
                      {mappingError}
                    </p>
                  ) : null}
                  {analysis.unitGroups.map((grp) => (
                    <div key={grp.key} className="import-bulk-row" data-testid={`unit-group-${grp.key}`}>
                      <span className="import-bulk-label">
                        الوحدة {grp.level}: <b>{grp.baseUnit} ← {grp.targetUnit}</b> ({grp.affectedRows.length} صف:{" "}
                        {grp.affectedRows.slice(0, 6).join("، ")}
                        {grp.affectedRows.length > 6 ? ` +${grp.affectedRows.length - 6}` : ""})
                      </span>
                      <div className="import-bulk-controls">
                        <input
                          type="number"
                          min={1}
                          step={1}
                          aria-label={`معامل ${grp.baseUnit} إلى ${grp.targetUnit}`}
                          placeholder={grp.mappedFactor ? String(grp.mappedFactor) : "المعامل"}
                          value={bulkDrafts[grp.key] ?? (grp.mappedFactor ? String(grp.mappedFactor) : "")}
                          onChange={(e) => setBulkDrafts((prev) => ({ ...prev, [grp.key]: e.target.value }))}
                        />
                        <button
                          type="button"
                          className="ref-btn"
                          onClick={() => applyBulkUnitMapping(grp.key, grp.level)}
                        >
                          تعيين جماعي للمكافئ
                        </button>
                        {grp.mappedFactor !== undefined ? (
                          <button
                            type="button"
                            className="ref-btn"
                            onClick={() => clearBulkUnitMapping(grp.key)}
                          >
                            إلغاء ({grp.mappedFactor})
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}

              {analysis.bulkIssueGroups.length > 0 ? (
                <div className="import-panel-box" data-testid="import-bulk-fixes-panel">
                  <strong>تصحيح جماعي للأخطاء المتكافئة وإنشاء المراجع الناقصة</strong>
                  {analysis.bulkIssueGroups.map((grp) => (
                    <div key={grp.equivalenceKey} className="import-bulk-row" data-testid={`bulk-fix-${grp.equivalenceKey}`}>
                      <div className="import-bulk-label">
                        <div>
                          <b>[{formatIssueBadge(grp.category)}] {grp.field}</b> — القيمة المرفوضة:{" "}
                          <code>{grp.rawValue || "فارغ"}</code> ({grp.affectedRows.length} صف:{" "}
                          {grp.affectedRows.slice(0, 6).join("، ")}
                          {grp.affectedRows.length > 6 ? ` +${grp.affectedRows.length - 6}` : ""})
                        </div>
                        <small>{grp.guidance}</small>
                      </div>
                      <div className="import-bulk-controls">
                        {grp.fixKind === "create_or_map_currency" ? (
                          <>
                            {!isHybrid && onQuickCreateCurrency ? (
                              <QuickCreateButton
                                ariaLabel={`إضافة العملة ${grp.rawValue}`}
                                entityKind="currency"
                                variant="pill"
                                label={`إضافة «${grp.rawValue}»`}
                                testId={`quick-create-currency-${grp.rawValue}`}
                                onClick={() =>
                                  onQuickCreateCurrency((created) => {
                                    patchRowOverridesBatch(grp.affectedRows, () => ({ currencyCode: created }));
                                  }, grp.rawValue)
                                }
                              />
                            ) : null}
                            <select
                              aria-label={`عملة بديلة لـ ${grp.rawValue}`}
                              value={bulkFixDrafts[grp.equivalenceKey] ?? ""}
                              onChange={(e) =>
                                setBulkFixDrafts((prev) => ({ ...prev, [grp.equivalenceKey]: e.target.value }))
                              }
                            >
                              <option value="">اختر عملة بديلة</option>
                              {availableCurrencies.map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="ref-btn"
                              onClick={() => applyBulkFixGroup(grp)}
                            >
                              استبدال جماعي
                            </button>
                          </>
                        ) : null}

                        {grp.fixKind === "native_base_currency_only" ? (
                          <button
                            type="button"
                            className="ref-btn"
                            onClick={() => applyBulkFixGroup(grp, "ريال")}
                          >
                            توحيد إلى «ريال» ({grp.affectedRows.length})
                          </button>
                        ) : null}

                        {grp.fixKind === "collapse_orphan_extra_units" ? (
                          <button
                            type="button"
                            className="ref-btn"
                            data-testid="bulk-collapse-orphan-units-btn"
                            onClick={() => applyBulkFixGroup(grp)}
                          >
                            اعتماد الوحدة الأساسية فقط ({grp.affectedRows.length})
                          </button>
                        ) : null}

                        {grp.fixKind === "clear_stock_quantity" ? (
                          <button
                            type="button"
                            className="ref-btn"
                            onClick={() => applyBulkFixGroup(grp)}
                          >
                            مسح الكميات والاحتفاظ بالبطاقات ({grp.affectedRows.length})
                          </button>
                        ) : null}

                        {grp.fixKind === "set_default_unit_base" ? (
                          <button
                            type="button"
                            className="ref-btn"
                            onClick={() => applyBulkFixGroup(grp)}
                          >
                            تعيين الوحدة الأساسية (1) جماعيًا
                          </button>
                        ) : null}

                        {grp.fixKind === "set_status" ? (
                          <>
                            <select
                              aria-label={`تعيين حالة بديلة لـ ${grp.rawValue}`}
                              value={bulkFixDrafts[grp.equivalenceKey] ?? "نشط"}
                              onChange={(e) =>
                                setBulkFixDrafts((prev) => ({ ...prev, [grp.equivalenceKey]: e.target.value }))
                              }
                            >
                              <option value="نشط">نشط</option>
                              <option value="خامل">خامل</option>
                            </select>
                            <button type="button" className="ref-btn" onClick={() => applyBulkFixGroup(grp)}>
                              تطبيق الحالة
                            </button>
                          </>
                        ) : null}

                        {grp.fixKind === "set_or_clear_expiry_date" ? (
                          <>
                            <input
                              type="text"
                              dir="ltr"
                              aria-label={`تصحيح تاريخ ${grp.rawValue}`}
                              placeholder="YYYY-MM-DD"
                              value={bulkFixDrafts[grp.equivalenceKey] ?? ""}
                              onChange={(e) =>
                                setBulkFixDrafts((prev) => ({ ...prev, [grp.equivalenceKey]: e.target.value }))
                              }
                            />
                            <button type="button" className="ref-btn" onClick={() => applyBulkFixGroup(grp)}>
                              تعيين التاريخ
                            </button>
                            <button
                              type="button"
                              className="ref-btn"
                              onClick={() => applyBulkFixGroup(grp, "")}
                            >
                              مسح التاريخ
                            </button>
                          </>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}

              <div className="import-filter-toolbar" data-testid="import-records-filter-bar">
                <div className="import-filter-pills">
                  {([
                    { key: "all", label: `الكل (${filterCounts.all})`, testId: "filter-all-rows" },
                    { key: "valid", label: `الصالحة (${filterCounts.valid})`, testId: "filter-valid-rows" },
                    { key: "invalid", label: `المرفوضة (${filterCounts.invalid})`, testId: "filter-invalid-rows" },
                    { key: "duplicate", label: `المكررة/الموجودة (${filterCounts.duplicate})`, testId: "filter-duplicate-rows" },
                    { key: "conflict", label: `المتعارضة (${filterCounts.conflict})`, testId: "filter-conflict-rows" },
                    { key: "warnings", label: `التحذيرات (${filterCounts.warnings})`, testId: "filter-warning-rows" },
                  ] as const).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      className="ref-btn"
                      data-testid={tab.testId}
                      aria-pressed={rowFilter === tab.key}
                      onClick={() => {
                        setRowFilter(tab.key);
                        setExpandedRow(null);
                        setPage(0);
                      }}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <input
                  type="search"
                  className="import-row-search-input"
                  aria-label="بحث في صفوف الاستيراد"
                  data-testid="import-row-search-input"
                  placeholder="ابحث برقم الصف، اسم الصنف، الباركود، أو رسالة الخطأ..."
                  value={rowSearch}
                  onChange={(e) => {
                    setRowSearch(e.target.value);
                    setPage(0);
                  }}
                />
              </div>

              {analysis.issues.length > 0 ? (
                <div className="import-issues-box" data-testid="import-issues-list">
                  <strong>سجل التحقق والتوجيه ({analysis.issues.length})</strong>
                  <div className="import-issues-scroll">
                    {analysis.issues.slice(0, 120).map((issue, idx) => (
                      <div
                        key={`${issue.rowNumber}-${issue.category}-${idx}`}
                        className={`import-issue-item is-${issue.severity}`}
                      >
                        <div className="import-issue-main">
                          <strong>[{formatIssueBadge(issue.category)}]</strong>{" "}
                          <span>الحقل: <b>{issue.field}</b></span>
                          {issue.rejectedValueDisplay ? (
                            <span> • القيمة المرفوضة: <code>{issue.rejectedValueDisplay}</code></span>
                          ) : null}
                          {issue.itemName ? <span> • «{issue.itemName}»</span> : null}
                          <div>{issue.message}</div>
                          {issue.guidance ? <small className="import-issue-guidance">{issue.guidance}</small> : null}
                        </div>
                        {issue.rowNumber > 1 ? (
                          <button
                            type="button"
                            className="ref-btn import-inline-jump-btn"
                            onClick={() => {
                              setRowFilter("all");
                              setRowSearch("");
                              const idxInAll = analysis.rows.findIndex((r) => r.rowNumber === issue.rowNumber);
                              if (idxInAll >= 0) {
                                setPage(Math.floor(idxInAll / ROW_PAGE_SIZE));
                              }
                              setExpandedRow(issue.rowNumber);
                            }}
                          >
                            تعديل الصف {issue.rowNumber}
                          </button>
                        ) : null}
                      </div>
                    ))}
                    {analysis.issues.length > 120 ? (
                      <p className="import-issue-more">
                        يُعرض أول 120 تنبيهًا هنا؛ استخدم فلاتر الجدول أو زر «تصدير الصفوف المرفوضة» لعرض باقي الحالات.
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </>
          ) : null}

          {parsed.error ? (
            <p role="alert" className="import-review-error">
              {parsed.error}
            </p>
          ) : analysis ? (
            <>
              <p>عدد البطاقات: {analysis.totalRows} — المعاينة تعرض أول 50 صفًا.</p>
              <div className="import-pager-row" data-testid="import-rows-pager">
                <span>
                  المعروض في التصفية الحالية: <strong>{filteredRows.length}</strong> صف (صفحة {safePage + 1} من {totalPages})
                </span>
                {totalPages > 1 ? (
                  <div className="import-pager-btns">
                    <button
                      type="button"
                      className="ref-btn"
                      disabled={safePage === 0}
                      onClick={() => setPage((p) => Math.max(0, p - 1))}
                    >
                      السابق
                    </button>
                    <button
                      type="button"
                      className="ref-btn"
                      disabled={safePage >= totalPages - 1}
                      onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                    >
                      التالي
                    </button>
                  </div>
                ) : null}
              </div>

              <div className="import-review-table import-items-responsive-table">
                <table>
                  <thead>
                    <tr>
                      {labels.map((l) => (
                        <th key={l}>{l}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.length === 0 ? (
                      <tr>
                        <td colSpan={labels.length}>لا توجد صفوف مطابقة للتصفية أو البحث الحالي.</td>
                      </tr>
                    ) : (
                      pageRows.map((row) => {
                        const isExpanded = expandedRow === row.rowNumber;
                        const rowCurrencyMissing = row.rowIssues.some((i) => i.category === "missing_currency");
                        return (
                          <tr
                            key={row.rowNumber}
                            className={`import-row-status-${row.status}`}
                            data-testid={`import-row-${row.rowNumber}`}
                          >
                            <td data-label="الصف">
                              #{row.rowNumber}
                              {row.isEdited ? <span className="import-edited-pill">معدّل</span> : null}
                            </td>
                            <td data-label="الحالة">
                              <span className={`import-status-badge is-${row.status}`}>
                                {row.status === "error" ? "مرفوض" : row.status === "existing" ? "موجود" : "صالح"}
                              </span>
                            </td>
                            <td data-label="الصنف">
                              <div>{row.itemName}</div>
                              {row.rowIssues.length > 0 ? (
                                <ul className="import-row-inline-issues">
                                  {row.rowIssues.map((iss, idx) => (
                                    <li key={`${iss.category}-${idx}`} className={`is-${iss.severity}`}>
                                      <b>{iss.field}</b> ({iss.rejectedValueDisplay ?? (iss.rawValue || "فارغ")}):{" "}
                                      {iss.message}
                                      {iss.guidance ? <div className="import-issue-guidance">{iss.guidance}</div> : null}
                                    </li>
                                  ))}
                                </ul>
                              ) : null}
                              {isExpanded ? (
                                <div className="import-inline-editor" data-testid={`import-row-editor-${row.rowNumber}`}>
                                  <div className="import-inline-editor-grid">
                                    <label>
                                      اسم الصنف
                                      <input
                                        type="text"
                                        aria-label={`اسم الصنف صف ${row.rowNumber}`}
                                        value={row.fields.name}
                                        onChange={(e) => updateRowField(row.rowNumber, "name", e.target.value)}
                                      />
                                    </label>
                                    <label>
                                      الباركود
                                      <input
                                        type="text"
                                        dir="ltr"
                                        aria-label={`الباركود صف ${row.rowNumber}`}
                                        value={row.fields.sku}
                                        onChange={(e) => updateRowField(row.rowNumber, "sku", e.target.value)}
                                      />
                                    </label>
                                    <label>
                                      رقم الصنف
                                      <input
                                        type="text"
                                        dir="ltr"
                                        aria-label={`رقم الصنف صف ${row.rowNumber}`}
                                        value={row.fields.legacyId}
                                        onChange={(e) => updateRowField(row.rowNumber, "legacyId", e.target.value)}
                                      />
                                    </label>
                                    <label>
                                      الوحدة الأساسية
                                      <input
                                        type="text"
                                        aria-label={`الوحدة الأساسية صف ${row.rowNumber}`}
                                        value={row.fields.unit}
                                        onChange={(e) => updateRowField(row.rowNumber, "unit", e.target.value)}
                                      />
                                    </label>
                                    <label>
                                      سعر الشراء
                                      <input
                                        type="text"
                                        dir="ltr"
                                        aria-label={`سعر الشراء صف ${row.rowNumber}`}
                                        value={row.fields.purchasePrice}
                                        onChange={(e) => updateRowField(row.rowNumber, "purchasePrice", e.target.value)}
                                      />
                                    </label>
                                    <label>
                                      سعر البيع
                                      <input
                                        type="text"
                                        dir="ltr"
                                        aria-label={`سعر البيع صف ${row.rowNumber}`}
                                        value={row.fields.sellingPrice}
                                        onChange={(e) => updateRowField(row.rowNumber, "sellingPrice", e.target.value)}
                                      />
                                    </label>
                                    <label>
                                      الوحدة الثانية
                                      <input
                                        type="text"
                                        aria-label={`الوحدة الثانية صف ${row.rowNumber}`}
                                        value={row.fields.unit2}
                                        onChange={(e) => updateRowField(row.rowNumber, "unit2", e.target.value)}
                                      />
                                    </label>
                                    <label>
                                      معامل الوحدة الثانية
                                      <input
                                        type="number"
                                        min={1}
                                        step={1}
                                        aria-label={`معامل الوحدة الثانية صف ${row.rowNumber}`}
                                        value={row.fields.count2}
                                        onChange={(e) => updateRowField(row.rowNumber, "count2", e.target.value)}
                                      />
                                    </label>
                                    <label>
                                      سعر بيع الوحدة الثانية
                                      <input
                                        type="text"
                                        dir="ltr"
                                        aria-label={`سعر بيع الوحدة الثانية صف ${row.rowNumber}`}
                                        value={row.fields.sprice2}
                                        onChange={(e) => updateRowField(row.rowNumber, "sprice2", e.target.value)}
                                      />
                                    </label>
                                    <label>
                                      الوحدة الثالثة
                                      <input
                                        type="text"
                                        aria-label={`الوحدة الثالثة صف ${row.rowNumber}`}
                                        value={row.fields.unit3}
                                        onChange={(e) => updateRowField(row.rowNumber, "unit3", e.target.value)}
                                      />
                                    </label>
                                    <label>
                                      معامل الوحدة الثالثة
                                      <input
                                        type="number"
                                        min={1}
                                        step={1}
                                        aria-label={`معامل الوحدة الثالثة صف ${row.rowNumber}`}
                                        value={row.fields.count3}
                                        onChange={(e) => updateRowField(row.rowNumber, "count3", e.target.value)}
                                      />
                                    </label>
                                    <label>
                                      سعر بيع الوحدة الثالثة
                                      <input
                                        type="text"
                                        dir="ltr"
                                        aria-label={`سعر بيع الوحدة الثالثة صف ${row.rowNumber}`}
                                        value={row.fields.sprice3}
                                        onChange={(e) => updateRowField(row.rowNumber, "sprice3", e.target.value)}
                                      />
                                    </label>
                                    <label>
                                      العملة
                                      <div className="import-inline-currency-wrap">
                                        <select
                                          aria-label={`العملة صف ${row.rowNumber}`}
                                          value={row.fields.currencyCode}
                                          onChange={(e) => updateRowField(row.rowNumber, "currencyCode", e.target.value)}
                                        >
                                          <option value="">(الافتراضية)</option>
                                          {[...new Set([...availableCurrencies, row.fields.currencyCode].filter(Boolean))].map((c) => (
                                            <option key={c} value={c}>
                                              {c}
                                            </option>
                                          ))}
                                        </select>
                                        {!isHybrid && onQuickCreateCurrency ? (
                                          <QuickCreateButton
                                            ariaLabel={`إضافة عملة جديدة للصف ${row.rowNumber}`}
                                            entityKind="currency"
                                            testId={`row-currency-quick-create-${row.rowNumber}`}
                                            onClick={() =>
                                              onQuickCreateCurrency(
                                                (created) => updateRowField(row.rowNumber, "currencyCode", created),
                                                rowCurrencyMissing ? row.fields.currencyCode : undefined,
                                              )
                                            }
                                          />
                                        ) : null}
                                      </div>
                                    </label>
                                    <label>
                                      الوحدة الافتراضية
                                      <select
                                        aria-label={`الوحدة الافتراضية صف ${row.rowNumber}`}
                                        value={row.fields.defaultUnit}
                                        onChange={(e) => updateRowField(row.rowNumber, "defaultUnit", e.target.value)}
                                      >
                                        <option value="1">1 (الأساسية)</option>
                                        <option value="2">2 (الثانية)</option>
                                        <option value="3">3 (الثالثة)</option>
                                      </select>
                                    </label>
                                    <label>
                                      تاريخ الانتهاء
                                      <input
                                        type="text"
                                        dir="ltr"
                                        placeholder="YYYY-MM-DD"
                                        aria-label={`تاريخ الانتهاء صف ${row.rowNumber}`}
                                        value={row.fields.expiryDate}
                                        onChange={(e) => updateRowField(row.rowNumber, "expiryDate", e.target.value)}
                                      />
                                    </label>
                                    <label>
                                      الحالة
                                      <select
                                        aria-label={`الحالة صف ${row.rowNumber}`}
                                        value={row.fields.isActive}
                                        onChange={(e) => updateRowField(row.rowNumber, "isActive", e.target.value)}
                                      >
                                        <option value="نشط">نشط</option>
                                        <option value="خامل">خامل</option>
                                      </select>
                                    </label>
                                  </div>
                                  <div className="import-inline-editor-actions">
                                    {row.fields.unit3 && !row.fields.unit2 ? (
                                      <button
                                        type="button"
                                        className="ref-btn"
                                        onClick={() =>
                                          patchRowOverridesBatch([row.rowNumber], () => ({
                                            unit2: row.fields.unit3,
                                            count2: row.fields.count3,
                                            sprice2: row.fields.sprice3,
                                            unit3: "",
                                            count3: "",
                                            sprice3: "",
                                          }))
                                        }
                                      >
                                        نقل الوحدة 3 إلى الوحدة 2
                                      </button>
                                    ) : null}
                                    {(row.fields.unit2 || row.fields.unit3 || row.fields.sprice2 || row.fields.sprice3) ? (
                                      <button
                                        type="button"
                                        className="ref-btn"
                                        data-testid={`row-collapse-units-${row.rowNumber}`}
                                        onClick={() =>
                                          patchRowOverridesBatch([row.rowNumber], () => ({
                                            unit2: "",
                                            count2: "",
                                            sprice2: "",
                                            unit3: "",
                                            count3: "",
                                            sprice3: "",
                                            defaultUnit: "1",
                                          }))
                                        }
                                      >
                                        اعتماد الوحدة الأساسية فقط
                                      </button>
                                    ) : null}
                                    {row.fields.quantity && row.fields.quantity !== "0" ? (
                                      <button
                                        type="button"
                                        className="ref-btn"
                                        onClick={() =>
                                          patchRowOverridesBatch([row.rowNumber], () => ({ clearQuantity: true }))
                                        }
                                      >
                                        مسح الكمية
                                      </button>
                                    ) : null}
                                    {row.isEdited ? (
                                      <button
                                        type="button"
                                        className="ref-btn"
                                        onClick={() => resetRowOverrides(row.rowNumber)}
                                      >
                                        استعادة قيم الصف الأصلية
                                      </button>
                                    ) : null}
                                  </div>
                                </div>
                              ) : null}
                            </td>
                            <td data-label="الباركود">{row.sku}</td>
                            <td data-label="الوحدة">{row.unit}</td>
                            <td data-label="سعر الشراء">{row.purchasePriceDisplay}</td>
                            <td data-label="سعر البيع">{row.sellingPriceDisplay}</td>
                            <td data-label="العملة">{row.currencyCode}</td>
                            <td data-label="الانتهاء">{row.expiryDate || "—"}</td>
                            <td data-label="الإجراء">
                              <button
                                type="button"
                                className="ref-btn import-row-edit-toggle"
                                data-testid={`toggle-edit-row-${row.rowNumber}`}
                                aria-expanded={isExpanded}
                                onClick={() => setExpandedRow(isExpanded ? null : row.rowNumber)}
                              >
                                {isExpanded ? "إغلاق التحرير" : "تعديل الصف"}
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <>
              <p>عدد البطاقات: {parsed.rows.length} — المعاينة تعرض أول 50 صفًا.</p>
              <div className="import-review-table">
                <table>
                  <thead>
                    <tr>
                      {labels.map((l) => (
                        <th key={l}>{l}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(parsed.rows as AccountCardImport[]).slice(0, 50).map((row, i) => {
                      const values = [
                        row.name,
                        row.phone,
                        {
                          purchases: "المشتريات",
                          sales: "المبيعات",
                          clients: "العملاء",
                          employees: "الموظفون",
                          transfers: "الحوالات",
                          shop: "المحل",
                        }[row.category],
                        row.currency,
                        row.openingBalance,
                        row.openingDirection === "debit" ? "مدين" : "دائن",
                      ];
                      return (
                        <tr key={i}>
                          {values.map((v, j) => (
                            <td key={j}>{String(v ?? "")}</td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {review.kind === "accounts" && parsed.blocked ? (
            <p role="alert" className="import-review-error">
              الملف يحتوي أرصدة افتتاحية. استيراد البطاقات لا يرحّلها؛ استعد الأرصدة من النسخة الأصلية أو سجّل قيدًا
              افتتاحيًا متوازنًا بحساب مقابل محدد. لم يُحفظ أي حساب.
            </p>
          ) : null}

          {review.kind === "items" && !parsed.error && analysis && analysis.invalidRowsCount > 0 ? (
            <div className="import-partial-auth-box">
              <p role="alert" className="import-review-error">
                توجد {analysis.errorCount} أخطاء في {analysis.invalidRowsCount} صفوف مرفوضة؛ صحّح الأخطاء أو معاملات
                الوحدات قبل استيراد كامل الملف.
              </p>
              {canUseValidOnly ? (
                <div className="import-valid-only-toggle-row">
                  <button
                    type="button"
                    className="ref-btn"
                    data-testid="enable-valid-only-mode-btn"
                    aria-pressed={effectiveValidOnly}
                    onClick={() => {
                      setValidOnlyMode((v) => !v);
                      setConfirmed(false);
                    }}
                  >
                    {effectiveValidOnly
                      ? `مفعّل: استيراد الصفوف الصالحة فقط (${analysis.newItemsCount})`
                      : `تفويض استيراد الصفوف الصالحة فقط (${analysis.newItemsCount})`}
                  </button>
                  <small>
                    يستورد الصفوف الصالحة في معاملة مستقلة ويبقي الصفوف المرفوضة ({analysis.invalidRowsCount}) للتصدير أو
                    التصحيح لاحقًا دون تعديل البطاقات الحالية.
                  </small>
                </div>
              ) : null}
            </div>
          ) : null}

        </MobileScroll>

        <label
          className="print-options-check-row"
          style={{ flexShrink: 0, padding: "8px 14px", margin: 0, borderTop: "1px solid #dbe3ed" }}
        >
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          {effectiveValidOnly && analysis
            ? `أفوّض استيراد ${analysis.newItemsCount} بطاقة صالحة فقط في معاملة مستقلة واستبعاد ${analysis.invalidRowsCount} صف مرفوض دون تعديل البطاقات الحالية`
            : "راجعت الصفوف والتصنيف والعملة وأوافق على إضافة البطاقات الجديدة فقط"}
        </label>

        {submitError ? (
          <p role="alert" className="import-review-error">
            {submitError}
          </p>
        ) : null}

        <div className="ref-action-bar cols-2">
          <button
            className="ref-btn green"
            disabled={!canConfirm}
            onClick={() => {
              setSubmitError("");
              if (isIdempotentAllExisting) {
                onCancel();
                return;
              }
              const keepOpen = effectiveValidOnly;
              const remainingInvalid = analysis?.invalidRowsCount ?? 0;
              void Promise.resolve()
                .then(() => onConfirm(parsed.rows, keepOpen ? { keepOpen: true } : undefined))
                .then((res) => {
                  if (keepOpen) {
                    setLastCommittedBatch({
                      inserted: res?.inserted ?? parsed.rows.length,
                      skipped: res?.skipped ?? 0,
                      remainingInvalid,
                    });
                    setValidOnlyMode(false);
                    setConfirmed(false);
                    setRowFilter("invalid");
                    setPage(0);
                  }
                })
                .catch((e) => setSubmitError(arabicFeedback(e, "تعذر استيراد البطاقات؛ لم يُؤكّد الحفظ.")));
            }}
          >
            {primaryButtonText}
          </button>
          <button className="ref-btn purple" disabled={busy} onClick={onCancel}>
            {lastCommittedBatch ? "إغلاق" : "إلغاء"}
          </button>
        </div>
      </section>
    </div>
  );
}

export function RestoreReviewDialog({ review, onFinish }: { review: RestoreReview; onFinish: (approved: boolean) => void }) {
  const [checked, setChecked] = useState(false);
  const [downloadState, setDownloadState] = useState("");
  return <div className="center-modal-layer data-import-review"><section className="ref-dialog-card" role="dialog" aria-modal="true" aria-label="تأكيد استبدال بيانات العمل">
    <MobileScroll className="import-review-scroll"><h2>مراجعة استعادة النسخة</h2><p>الملف: {review.fileName}</p>
    <p>حُفظت نسخة أمان كاملة لبياناتك الحالية قبل الاستبدال: <bdi>{review.backupFileName}</bdi></p>
    {review.downloadBackup ? <button className="ref-btn blue" disabled={downloadState === "جارٍ التحميل..."} onClick={() => { setDownloadState("جارٍ التحميل..."); void review.downloadBackup!().then(() => setDownloadState("بدأ تنزيل نسخة الأمان.")).catch(e => setDownloadState(arabicFeedback(e, "تعذر تنزيل نسخة الأمان؛ أعد المحاولة قبل الاستبدال."))); }}>تنزيل نسخة الأمان</button> : null}
    {downloadState ? <p role="status">{downloadState}</p> : null}
    <p>الحسابات الحالية: {review.counts.accounts ?? 0} • الحركات: {review.counts.ledger_entries ?? 0} • القيود اليومية: {review.counts.journal_entries ?? 0}</p>
    <p>الاستعادة تستبدل بيانات المنشأة الحالية بمحتوى الملف. النسخ القديمة قد لا تتضمن كل الجداول؛ لا تعيد الاستعادة ترحيل الحركات القديمة.</p>
    <label className="print-options-check-row"><input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} />أؤكد استبدال بيانات العمل بعد حفظ نسخة الأمان</label>
    </MobileScroll><div className="ref-action-bar cols-2"><button className="ref-btn green" disabled={!checked} onClick={() => onFinish(true)}>تأكيد الاستبدال</button><button className="ref-btn purple" onClick={() => onFinish(false)}>إلغاء</button></div>
  </section></div>;
}
