import { useMemo, useState } from "react";
import { MobileScroll } from "../mobile";
import type { AccountCategory, InventoryItemRecord } from "../types";
import { parseAccountCards, type AccountCardImport } from "../utils/accountCsvImport";
import {
  analyzeItemsWorkbook,
  preferredItemsSheet,
  type ImportIssueCategory,
  type ImportUnitOverride,
  type ImportedInventoryItemInput,
  type ItemsImportAnalysis,
} from "../utils/importItemsFile";
import { buildCatalogImportTemplateXlsxBytes } from "../utils/catalogWorkbook";
import { outputBytes } from "../utils/reportDocument";
import { readImportWorkbook } from "../utils/tabularImport";
import type { RestoreReview } from "../utils/restoreApproval";
import { arabicFeedback } from "../utils/arabicFeedback";

export type ImportReview = {
  kind: "accounts" | "items";
  bytes: Uint8Array;
  fileName: string;
  defaultCurrency: string;
  currencies?: readonly string[];
  existingItems?: readonly InventoryItemRecord[];
};

const ISSUE_FILTER_LABELS: Array<{ key: "all" | "errors" | "warnings" | "existing"; label: string }> = [
  { key: "all", label: "الكل" },
  { key: "errors", label: "الأخطاء" },
  { key: "warnings", label: "التحذيرات" },
  { key: "existing", label: "الموجودة" },
];

export function DataImportReview({
  review,
  busy,
  onCancel,
  onConfirm,
}: {
  review: ImportReview;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (rows: AccountCardImport[] | ImportedInventoryItemInput[]) => void | Promise<void>;
}) {
  const [category, setCategory] = useState<AccountCategory | "">("");
  const [selectedCurrency, setSelectedCurrency] = useState("");
  const [templateNotice, setTemplateNotice] = useState("");
  const [sheet, setSheet] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [unitOverrides, setUnitOverrides] = useState<Record<number, ImportUnitOverride>>({});
  const [bulkUnitMappings, setBulkUnitMappings] = useState<Record<string, number>>({});
  const [bulkDrafts, setBulkDrafts] = useState<Record<string, string>>({});
  const [issueFilter, setIssueFilter] = useState<"all" | "errors" | "warnings" | "existing">("all");
  const [mappingError, setMappingError] = useState("");

  const workbook = useMemo(() => {
    try {
      return { book: readImportWorkbook(review.bytes), error: "" };
    } catch (e) {
      return { book: null, error: arabicFeedback(e, "تعذر قراءة الملف") };
    }
  }, [review.bytes]);

  const names = workbook.book?.SheetNames ?? [];
  const selectedSheet = sheet || (workbook.book ? preferredItemsSheet(workbook.book) : "");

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
          bulkUnitMappings,
          requireExplicitCurrency: true,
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
  }, [review, category, selectedCurrency, selectedSheet, workbook, unitOverrides, bulkUnitMappings]);

  const analysis = parsed.analysis;
  const filteredIssues = useMemo(() => {
    if (!analysis) return [];
    if (issueFilter === "errors") return analysis.issues.filter((i) => i.severity === "error");
    if (issueFilter === "warnings") return analysis.issues.filter((i) => i.severity === "warning");
    if (issueFilter === "existing") return analysis.issues.filter((i) => i.category === "existing_item");
    return analysis.issues;
  }, [analysis, issueFilter]);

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

  const clearBulkUnitMapping = (groupKey: string) => {
    setMappingError("");
    setBulkUnitMappings((prev) => {
      const next = { ...prev };
      delete next[groupKey];
      return next;
    });
    setConfirmed(false);
  };

  const setRowUnitFactor = (rowNumber: number, level: 2 | 3, raw: string) => {
    setMappingError("");
    const trimmed = raw.trim();
    if (!trimmed) {
      setUnitOverrides((prev) => {
        const cur = { ...(prev[rowNumber] ?? {}) };
        if (level === 2) delete cur.count2;
        else delete cur.count3;
        return { ...prev, [rowNumber]: cur };
      });
      setConfirmed(false);
      return;
    }
    const factor = Number(trimmed);
    if (!Number.isInteger(factor) || factor < 1 || factor > 1e7) {
      setMappingError(`الصف ${rowNumber}: المعامل يجب أن يكون عددًا صحيحًا موجبًا.`);
      return;
    }
    setUnitOverrides((prev) => ({
      ...prev,
      [rowNumber]: {
        ...(prev[rowNumber] ?? {}),
        ...(level === 2 ? { count2: factor } : { count3: factor }),
      },
    }));
    setConfirmed(false);
  };

  const labels =
    review.kind === "accounts"
      ? ["الحساب", "الهاتف", "التصنيف", "العملة", "الرصيد", "الاتجاه"]
      : ["الصف", "الحالة", "الصنف", "الباركود", "الوحدة", "سعر الشراء", "سعر البيع", "العملة", "تاريخ الانتهاء"];

  const canConfirm =
    !busy &&
    confirmed &&
    !parsed.error &&
    !parsed.blocked &&
    parsed.rows.length > 0 &&
    (!analysis || (analysis.errorCount === 0 && analysis.newItemsCount > 0));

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
      case "stock_quantity_not_allowed":
        return "كمية";
      default:
        return "تنبيه";
    }
  };

  return (
    <div className="center-modal-layer data-import-review">
      <section className="ref-dialog-card" role="dialog" aria-modal="true" aria-label="مراجعة الاستيراد">
        <MobileScroll className="import-review-scroll">
          <h2>مراجعة استيراد {review.kind === "items" ? "بطاقات الأصناف" : "بطاقات الحسابات"}</h2>
          <p>{review.fileName}</p>
          <p>إضافة البطاقات الجديدة فقط وتجاوز الموجودة. لن يُنشأ رصيد مخزون أو قيد مالي ولن تتغير الأرصدة الحالية.</p>
          <p>
            {analysis && !analysis.hasCurrencyColumn && analysis.notices.length === 0
              ? "الملف لا يتضمن عمود «العملة» — يلزم اختيار العملة صراحةً قبل الاستيراد."
              : <>العملة الافتراضية للمنشأة: <strong>{review.defaultCurrency}</strong></>}
          </p>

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
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              <label>
                ورقة الأصناف{" "}
                <select
                  aria-label="ورقة الأصناف"
                  value={selectedSheet}
                  onChange={(e) => {
                    setSheet(e.target.value);
                    setUnitOverrides({});
                    setBulkUnitMappings({});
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
                    {[...new Set([...(review.currencies ?? []), review.defaultCurrency, "ريال", "عملة 2", "دولار"].filter(Boolean))].map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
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
              {templateNotice ? <small role="status">{templateNotice}</small> : null}
            </div>
          )}

          {parsed.notices.map((message) => (
            <p key={message} role="status">
              {message}
            </p>
          ))}

          {analysis && !parsed.error ? (
            <>
              <div
                data-testid="import-review-summary"
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))",
                  gap: 6,
                  margin: "8px 0",
                  padding: 8,
                  border: "1px solid var(--border-subtle, #d5dbe6)",
                  borderRadius: 8,
                  fontSize: 12,
                }}
              >
                <div>إجمالي الصفوف: <strong>{analysis.totalRows}</strong></div>
                <div>أصناف جديدة: <strong>{analysis.newItemsCount}</strong></div>
                <div>أصناف موجودة (تُتجاوز): <strong>{analysis.existingItemsCount}</strong></div>
                <div>أرقام مكررة: <strong>{analysis.duplicateIdCount}</strong></div>
                <div>باركود مكرر: <strong>{analysis.duplicateBarcodeCount}</strong></div>
                <div>سجلات متعارضة: <strong>{analysis.conflictCount}</strong></div>
                <div>تواريخ غير صالحة: <strong>{analysis.invalidDateCount}</strong></div>
                <div>تحويلات وحدات ناقصة/مشبوهة: <strong>{analysis.missingUnitConversionCount + analysis.suspiciousUnitCount}</strong></div>
                <div>أسعار غير صالحة: <strong>{analysis.invalidPriceCount}</strong></div>
                <div>أسعار مفقودة: <strong>{analysis.missingPriceCount}</strong></div>
              </div>

              {analysis.unitGroups.length > 0 ? (
                <div
                  data-testid="import-unit-mapping-panel"
                  style={{
                    margin: "8px 0",
                    padding: 8,
                    border: "1px solid var(--border-subtle, #d5dbe6)",
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                >
                  <strong>ربط وتصحيح معاملات الوحدات (يدوي أو جماعي بدون افتراض تلقائي)</strong>
                  {mappingError ? (
                    <p role="alert" className="import-review-error" style={{ margin: "4px 0" }}>
                      {mappingError}
                    </p>
                  ) : null}
                  {analysis.unitGroups.map((grp) => (
                    <div
                      key={grp.key}
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        gap: 6,
                        alignItems: "center",
                        marginTop: 6,
                        paddingTop: 6,
                        borderTop: "1px dashed #d5dbe6",
                      }}
                    >
                      <span>
                        الوحدة {grp.level}: <b>{grp.baseUnit} ← {grp.targetUnit}</b> (الصفوف:{" "}
                        {grp.affectedRows.slice(0, 8).join("، ")}
                        {grp.affectedRows.length > 8 ? ` (+${grp.affectedRows.length - 8})` : ""})
                      </span>
                      <input
                        type="number"
                        min={1}
                        step={1}
                        aria-label={`معامل ${grp.baseUnit} إلى ${grp.targetUnit}`}
                        placeholder={grp.mappedFactor ? String(grp.mappedFactor) : "المعامل"}
                        value={bulkDrafts[grp.key] ?? (grp.mappedFactor ? String(grp.mappedFactor) : "")}
                        onChange={(e) => setBulkDrafts((prev) => ({ ...prev, [grp.key]: e.target.value }))}
                        style={{ width: 84 }}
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
                  ))}
                </div>
              ) : null}

              {analysis.issues.length > 0 ? (
                <div style={{ margin: "8px 0" }}>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 6 }}>
                    {ISSUE_FILTER_LABELS.map((tab) => (
                      <button
                        key={tab.key}
                        type="button"
                        className="ref-btn"
                        aria-pressed={issueFilter === tab.key}
                        onClick={() => setIssueFilter(tab.key)}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                  <div
                    data-testid="import-issues-list"
                    style={{
                      maxHeight: 180,
                      overflowY: "auto",
                      border: "1px solid var(--border-subtle, #d5dbe6)",
                      borderRadius: 8,
                      padding: 6,
                      fontSize: 12,
                    }}
                  >
                    {filteredIssues.map((issue, idx) => (
                      <div
                        key={`${issue.rowNumber}-${issue.category}-${idx}`}
                        style={{
                          padding: "4px 0",
                          borderBottom: "1px solid rgba(0,0,0,0.06)",
                          color: issue.severity === "error" ? "#b91c1c" : undefined,
                        }}
                      >
                        <strong>[{formatIssueBadge(issue.category)}]</strong>{" "}
                        {issue.itemName ? <span>«{issue.itemName}» — </span> : null}
                        <span>{issue.message}</span>
                        {issue.category === "missing_unit_conversion" || issue.category === "suspicious_unit_conversion" ? (
                          <span style={{ marginInlineStart: 8 }}>
                            <input
                              type="number"
                              min={1}
                              step={1}
                              aria-label={`تصحيح معامل صف ${issue.rowNumber}`}
                              placeholder="تعديل المعامل"
                              defaultValue={
                                issue.field.includes("الثالثة")
                                  ? (unitOverrides[issue.rowNumber]?.count3 ?? "")
                                  : (unitOverrides[issue.rowNumber]?.count2 ?? "")
                              }
                              onBlur={(e) =>
                                setRowUnitFactor(
                                  issue.rowNumber,
                                  issue.field.includes("الثالثة") ? 3 : 2,
                                  e.target.value,
                                )
                              }
                              style={{ width: 90 }}
                            />
                          </span>
                        ) : null}
                      </div>
                    ))}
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
              <p>
                عدد البطاقات: {analysis.totalRows} — المعاينة تعرض أول 50 صفًا (الجديد الجاهز للإضافة:{" "}
                <strong>{analysis.newItemsCount}</strong>).
              </p>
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
                    {analysis.rows.slice(0, 50).map((row) => (
                      <tr key={row.rowNumber}>
                        <td>{row.rowNumber}</td>
                        <td>{row.status === "error" ? "خطأ" : row.status === "existing" ? "موجود" : "جديد"}</td>
                        <td>{row.itemName}</td>
                        <td>{row.sku}</td>
                        <td>{row.unit}</td>
                        <td>{row.purchasePriceDisplay}</td>
                        <td>{row.sellingPriceDisplay}</td>
                        <td>{row.currencyCode}</td>
                        <td>{row.expiryDate || "—"}</td>
                      </tr>
                    ))}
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
          {review.kind === "items" && analysis && analysis.errorCount > 0 ? (
            <p role="alert" className="import-review-error">
              توجد {analysis.errorCount} أخطاء في صفوف الملف؛ صحّح الأخطاء أو معاملات الوحدات قبل التأكيد. لم يُحفظ أي
              صنف.
            </p>
          ) : null}

          <label className="print-options-check-row">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            راجعت الصفوف والتصنيف والعملة وأوافق على إضافة البطاقات الجديدة فقط
          </label>
        </MobileScroll>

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
              void Promise.resolve()
                .then(() => onConfirm(parsed.rows))
                .catch((e) => setSubmitError(arabicFeedback(e, "تعذر استيراد البطاقات؛ لم يُؤكّد الحفظ.")));
            }}
          >
            استيراد البطاقات
          </button>
          <button className="ref-btn purple" disabled={busy} onClick={onCancel}>
            إلغاء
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
