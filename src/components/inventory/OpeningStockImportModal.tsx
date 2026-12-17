import { useRef, useState, type ChangeEvent } from "react";
import { Cross2Icon, DownloadIcon, UploadIcon } from "@radix-ui/react-icons";
import { formatAmount } from "../../accounting";
import { importOpeningStockBatch } from "../../firebase";
import { useBackLayer } from "../../hybrid/backCoordinator";
import type { CurrencyCode, InventoryItemRecord, WarehouseRecord } from "../../types";
import {
  analyzeOpeningStockBytes,
  buildOpeningStockTemplateXlsxBytes,
  type OpeningStockImportAnalysis,
} from "../../utils/importOpeningStockFile";
import { formatQuantity } from "../../utils/quantityFormat";
import { outputBytes } from "../../utils/reportDocument";

export function OpeningStockImportModal({
  open,
  uid,
  warehouses,
  inventory,
  knownCurrencies,
  defaultCurrency,
  defaultDate,
  onClose,
  onNotify,
}: {
  open: boolean;
  uid: string;
  warehouses: readonly WarehouseRecord[];
  inventory: readonly InventoryItemRecord[];
  knownCurrencies: readonly string[];
  defaultCurrency: CurrencyCode;
  defaultDate: string;
  onClose: () => void;
  onNotify: (msg: string) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [analysis, setAnalysis] = useState<OpeningStockImportAnalysis | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [idemKey, setIdemKey] = useState("");

  useBackLayer(open, () => {
    if (!busy) onClose();
    return true;
  }, 150);

  if (!open) return null;

  const downloadTemplate = async () => {
    try {
      const sampleWh = warehouses.find((w) => w.isDefault)?.name ?? warehouses[0]?.name ?? "المستودع الرئيسي";
      const bytes = await buildOpeningStockTemplateXlsxBytes(sampleWh, defaultCurrency);
      await outputBytes(
        bytes,
        "opening-stock-template.xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "save",
      );
      onNotify("تم تنزيل قالب استيراد الأرصدة الافتتاحية.");
    } catch {
      onNotify("تعذر إنشاء ملف القالب.");
    }
  };

  const handleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError("");
    setFileName(file.name);
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const res = analyzeOpeningStockBytes(buf, {
        warehouses,
        inventory,
        knownCurrencies,
        defaultCurrency,
        defaultDate,
      });
      setAnalysis(res);
      setIdemKey(`opening-${file.name}-${buf.byteLength}-${Date.now()}`);
    } catch (err) {
      setAnalysis(null);
      setError(err instanceof Error ? err.message : "تعذر قراءة ملف Excel.");
    }
  };

  const submitImport = async () => {
    if (!analysis || analysis.validItems.length === 0 || busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await importOpeningStockBatch(uid, analysis.validItems, {
        idempotencyKey: idemKey || `opening-${Date.now()}`,
      });
      onNotify(`تم ترحيل ${res.insertedBalances} رصيد افتتاحي مخزني بنجاح.`);
      setAnalysis(null);
      setFileName("");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر تنفيذ استيراد الأرصدة الافتتاحية.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="center-modal-layer" data-testid="opening-stock-import-modal" dir="rtl">
      <button className="center-modal-backdrop" aria-label="إغلاق" onClick={() => !busy && onClose()} />
      <section className="warehouse-modal" role="dialog" aria-modal="true" style={{ maxWidth: 680, width: "95%" }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <h2 style={{ margin: 0 }}>استيراد الأرصدة الافتتاحية للمخازن</h2>
            <p style={{ margin: "4px 0 0", fontSize: 12, color: "#64748b" }}>
              مخصص فقط للأصناف الموجودة مسبقًا في «ملف الأصناف» ولا ينشئ بطاقات جديدة أو يعدّل أسعار الدليل.
            </p>
          </div>
          <button type="button" className="exec-icon-close" aria-label="إغلاق" onClick={() => !busy && onClose()}>
            <Cross2Icon />
          </button>
        </header>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
          <button
            type="button"
            className="ref-btn"
            data-testid="opening-stock-template-btn"
            onClick={() => void downloadTemplate()}
          >
            <DownloadIcon /> <span>تنزيل قالب الأرصدة الافتتاحية (XLSX)</span>
          </button>
          <button
            type="button"
            className="ref-btn green"
            data-testid="opening-stock-pick-file-btn"
            onClick={() => fileInputRef.current?.click()}
          >
            <UploadIcon /> <span>اختيار ملف الأرصدة (.xlsx)</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            style={{ display: "none" }}
            data-testid="opening-stock-file-input"
            onChange={(e) => void handleFile(e)}
          />
          {fileName ? <span style={{ fontSize: 12, alignSelf: "center" }}>{fileName}</span> : null}
        </div>

        {error ? (
          <p role="alert" className="auth-error" style={{ marginTop: 8 }}>
            {error}
          </p>
        ) : null}

        {analysis ? (
          <div style={{ marginTop: 10, maxHeight: "48vh", overflow: "auto" }}>
            {analysis.headerError ? (
              <p role="alert" className="auth-error">{analysis.headerError}</p>
            ) : (
              <>
                <div style={{ display: "flex", gap: 12, flexWrap: "wrap", fontSize: 12, marginBottom: 8 }}>
                  <span>الورقة: <b>{analysis.sheetName}</b></span>
                  <span>صفوف صالحة: <b>{analysis.validRowsCount}</b></span>
                  <span>أخطاء: <b>{analysis.errorCount}</b></span>
                </div>
                {analysis.reconciliationByCurrency.length > 0 ? (
                  <div style={{ background: "#f8fafc", padding: 8, borderRadius: 6, marginBottom: 8, fontSize: 12 }}>
                    <strong>ملخص المطابقة قبل الترحيل:</strong>
                    {analysis.reconciliationByCurrency.map((rec) => (
                      <div key={rec.currencyCode}>
                        {rec.currencyCode}: {rec.rowsCount} سطر · إجمالي الوحدات الأساسية:{" "}
                        {formatQuantity(rec.totalBaseUnits)} · إجمالي القيمة:{" "}
                        <b>{formatAmount(rec.totalValue)}</b>
                      </div>
                    ))}
                  </div>
                ) : null}
                {analysis.errors.length > 0 ? (
                  <ul style={{ fontSize: 12, color: "#b91c1c", paddingInlineStart: 18 }}>
                    {analysis.errors.slice(0, 20).map((err, idx) => (
                      <li key={idx}>{err.message}</li>
                    ))}
                  </ul>
                ) : null}
              </>
            )}
          </div>
        ) : null}

        <div className="form-modal-actions" style={{ gridTemplateColumns: "1fr 1fr", marginTop: 12 }}>
          <button type="button" className="cancel" disabled={busy} onClick={onClose}>
            إلغاء
          </button>
          <button
            type="button"
            className="save"
            data-testid="opening-stock-commit-btn"
            disabled={busy || !analysis || analysis.validRowsCount === 0 || analysis.errorCount > 0}
            onClick={() => void submitImport()}
          >
            {busy ? "جارٍ الترحيل..." : `اعتماد وترحيل (${analysis?.validRowsCount ?? 0})`}
          </button>
        </div>
      </section>
    </div>
  );
}
