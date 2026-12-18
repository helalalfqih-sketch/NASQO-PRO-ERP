import { type SheetKind, triggerPrintWithLoader } from "../../Prototype";
import { compareAccountSummaryBalance, computeAccountSummary, formatAmount } from "../../accounting";
import { businessDateRange } from "../../utils/businessDate.ts";
import { useWorkspace } from "./WorkspaceContext";
import { ChevronLeftIcon, FileTextIcon } from "@radix-ui/react-icons";

export function SheetContent({
  kind,
  setKind,
}: {
  kind: SheetKind;
  setKind: (kind: SheetKind) => void;
}) {
  const ctx = useWorkspace();
  if (kind === "notifications") {
    const overLimit = ctx.accounts.filter((a) => {
      const s = computeAccountSummary(a, ctx.ledger);
      return a.creditLimit > 0 && compareAccountSummaryBalance(s, a.creditLimit) > 0;
    });
    return (
      <div className="filter-sheet">
        {overLimit.length === 0 ? (
          <p className="cash-empty">جميع الحسابات ضمن سقف المديونية المحدد.</p>
        ) : (
          overLimit.map((acc) => {
            const s = computeAccountSummary(acc, ctx.ledger);
            return (
              <div
                key={acc.id}
                style={{
                  padding: "10px 12px",
                  borderRadius: 8,
                  background: "var(--nasqo-warning-bg)",
                  color: "var(--nasqo-red)",
                  fontSize: 12,
                  marginBottom: 6,
                }}
              >
                <strong>تجاوز سقف المديونية: {acc.name}</strong>
                <div>
                  الرصيد: {formatAmount(s.presentation.netBalance)} / السقف: {formatAmount(acc.creditLimit)}
                </div>
              </div>
            );
          })
        )}
      </div>
    );
  }
  if (kind === "filters") {
    const activeEntries = ctx.ledger.filter((e) => !e.deleted);
    const scopedEntries = ctx.activeStatementAccountId
      ? activeEntries.filter(
          (e) =>
            e.accountId === ctx.activeStatementAccountId ||
            e.counterpartAccountId === ctx.activeStatementAccountId,
        )
      : activeEntries;
    const f = ctx.statementFilter;
    return (
      <div className="filter-sheet" data-testid="statement-filters-sheet">
        <span className="sheet-label">
          {ctx.activeStatementAccountId
            ? `عمليات الحساب النشطة: ${scopedEntries.length} (إجمالي الدفتر: ${activeEntries.length})`
            : `العمليات النشطة بالدفتر: ${activeEntries.length}`}
        </span>
        <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
          <span>نوع العملية</span>
          <select
            aria-label="تصفية نوع العملية"
            value={f.docKind}
            onChange={(e) =>
              ctx.setStatementFilter((prev) => ({
                ...prev,
                docKind: e.target.value as "all" | "invoice" | "voucher" | "return" | "quote" | "order",
              }))
            }
            style={{ height: 36, border: "1px solid var(--nasqo-line)", borderRadius: 6, padding: "0 8px" }}
          >
            <option value="all">جميع الحركات والفواتير</option>
            <option value="invoice">الفواتير فقط</option>
            <option value="voucher">السندات فقط</option>
            <option value="return">المردودات فقط</option>
            <option value="quote">عروض الأسعار</option>
            <option value="order">الطلبيات</option>
          </select>
        </label>
        <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
          <span>الفترة الزمنية</span>
          <select
            aria-label="تصفية الفترة"
            value={f.period}
            onChange={(e) => {
              const p = e.target.value;
              const bounds = businessDateRange(p, ctx.workspace?.businessProfile?.timezone);
              ctx.setStatementFilter((prev) => ({
                ...prev,
                period: p,
                fromDate: bounds.fromDate,
                toDate: bounds.toDate,
              }));
            }}
            style={{ height: 36, border: "1px solid var(--nasqo-line)", borderRadius: 6, padding: "0 8px" }}
          >
            <option value="الكل">الكل (جميع الفترات)</option>
            <option value="يومي">اليوم</option>
            <option value="شهري">الشهر الحالي</option>
            <option value="سنوي">السنة الحالية</option>
          </select>
        </label>
        <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
          <span>ترتيب العرض</span>
          <select
            aria-label="ترتيب الحركات"
            value={f.sortOrder}
            onChange={(e) =>
              ctx.setStatementFilter((prev) => ({
                ...prev,
                sortOrder: e.target.value === "asc" ? "asc" : "desc",
              }))
            }
            style={{ height: 36, border: "1px solid var(--nasqo-line)", borderRadius: 6, padding: "0 8px" }}
          >
            <option value="desc">الأحدث أولًا (تنازلي)</option>
            <option value="asc">الأقدم أولًا (تصاعدي)</option>
          </select>
        </label>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
          <input
            type="checkbox"
            checked={f.showPreviousBalance ?? false}
            onChange={(e) =>
              ctx.setStatementFilter((prev) => ({ ...prev, showPreviousBalance: e.target.checked }))
            }
          />
          <span>إظهار الرصيد السابق</span>
        </label>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <button
            type="button"
            className="cancel"
            onClick={() => {
              ctx.setStatementFilter({
                docKind: "all",
                sortOrder: "desc",
                period: "الكل",
                fromDate: "",
                toDate: "",
                showPreviousBalance: null,
              });
              ctx.showToast("تمت إعادة ضبط التصفية");
            }}
          >
            إعادة ضبط
          </button>
          <button
            type="button"
            className="primary full"
            onClick={() => {
              setKind(null);
              ctx.showToast("تم تحديث العرض حسب عوامل التصفية");
            }}
          >
            تطبيق التصفية
          </button>
        </div>
      </div>
    );
  }
  if (kind === "export") {
    return (
      <div className="sheet-action-list">
        <button
          onClick={() => {
            setKind(null);
            triggerPrintWithLoader("جارٍ تجهيز الطباعة...");
          }}
        >
          <span>
            <FileTextIcon />
          </span>
          <div>
            <strong>طباعة / حفظ PDF</strong>
            <small>مستند جاهز للطباعة</small>
          </div>
          <ChevronLeftIcon />
        </button>
      </div>
    );
  }
  return null;
}
