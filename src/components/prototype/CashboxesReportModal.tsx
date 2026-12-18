import { supplierScreen } from "../../Prototype";
import { computeAccountSummary, formatAmount } from "../../accounting";
import { DateRangeFields } from "../../components/DateRangeFields";
import { NasqoBrandLoader } from "../../components/NasqoBrandLoader";
import { fetchCashboxesReport } from "../../firebase";
import { formatDateRangeLabel } from "../../utils/dateUtils";
import { countActiveFilters } from "../../utils/searchFocusState";
import { useWorkspace } from "./WorkspaceContext";
import { ChevronDownIcon, Cross2Icon } from "@radix-ui/react-icons";
import { useEffect, useState } from "react";

export function CashboxesReportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ctx = useWorkspace();
  const defaultCurrency = ctx.workspace?.defaultCurrency || "ريال";
  const [report, setReport] = useState<Awaited<ReturnType<typeof fetchCashboxesReport>> | null>(null);
  const [currencyFilter, setCurrencyFilter] = useState<string>(defaultCurrency);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) setFiltersOpen(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    void fetchCashboxesReport(ctx.uid, {
      currency: currencyFilter === "الكل" ? undefined : currencyFilter,
      fromDate: fromDate || undefined,
      toDate: toDate || undefined,
    })
      .then((res) => {
        if (active) setReport(res);
      })
      .catch(() => {
        if (active) setReport(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [ctx.uid, ctx.ledger.length, currencyFilter, fromDate, toDate, open]);

  if (!open) return null;
  const cashAccounts = ctx.accounts.filter((a) => a.isCashAccount);
  const dateRangeLabel = formatDateRangeLabel(fromDate, toDate);
  const activeFilterCount = countActiveFilters(
    { currencyFilter, fromDate, toDate },
    { currencyFilter: defaultCurrency, fromDate: "", toDate: "" },
  );

  return (
    <div className="center-modal-layer" data-testid="cashboxes-report-modal">
      <button className="center-modal-backdrop" onClick={onClose} aria-label="إغلاق تقرير الصناديق" />
      <section
        className="account-groups-modal cashboxes-report-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cashboxes-report-title"
      >
        <header className="smart-modal-header">
          <button type="button" className="smart-modal-close" onClick={onClose} aria-label="إغلاق">
            <Cross2Icon />
          </button>
          <h2 id="cashboxes-report-title">صناديق النقدية والتدفق النقدي</h2>
          <button className="reference-header-action" onClick={()=>ctx.openCashboxReference(undefined,currencyFilter==="الكل"?defaultCurrency:currencyFilter)}>إدارة الصناديق</button>
          <span className="smart-modal-spacer" aria-hidden="true" />
        </header>

        <section className="nasqo-search-dock nasqo-summary-filter-dock" dir="rtl">
          <div className="nasqo-search-aux-strip">
            <div className="nasqo-search-toggles" role="toolbar" aria-label="خيارات تقرير الصناديق">
              <button
                type="button"
                data-testid="cashboxes-toggle-filters"
                className={`nasqo-aux-toggle${filtersOpen ? " is-expanded" : ""}`}
                aria-expanded={filtersOpen}
                onClick={() => setFiltersOpen((prev) => !prev)}
              >
                <span>الفلاتر والتاريخ</span>
                {activeFilterCount > 0 ? <em className="nasqo-aux-count">{activeFilterCount}</em> : null}
                <ChevronDownIcon className="nasqo-aux-chevron" aria-hidden="true" />
              </button>
            </div>
            <div className="nasqo-compact-summary">
              <div className="nasqo-summary-inline">
                <span>{currencyFilter === "الكل" ? "جميع العملات" : currencyFilter}</span>
                <span>
                  {" "}
                  · <bdi>{dateRangeLabel || "كامل السجل"}</bdi>
                </span>
              </div>
            </div>
          </div>
          {filtersOpen ? (
            <div className="nasqo-expanded-panel">
              <div className="reports-hub-filters nasqo-modal-filter-grid" data-testid="cashboxes-filters-panel">
                <label>
                  <span>العملة</span>
                  <select
                    aria-label="عملة تقرير الصناديق"
                    value={currencyFilter}
                    onChange={(e) => setCurrencyFilter(e.target.value)}
                  >
                    {ctx.currencyCodes.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                    <option value="الكل">الكل</option>
                  </select>
                </label>
                <DateRangeFields
                  fromDate={fromDate}
                  toDate={toDate}
                  onFromDateChange={setFromDate}
                  onToDateChange={setToDate}
                  fromTestId="cashboxes-from-date"
                  toTestId="cashboxes-to-date"
                  clearTestId="cashboxes-clear-dates"
                />
              </div>
            </div>
          ) : null}
        </section>

        <div className="account-groups-table-wrap cashboxes-table-wrap">
          {import.meta.env.VITE_NASQO_HYBRID === "1" && <p>تقرير الصناديق التاريخية المستوردة؛ حسابات النقدية التشغيلية تظهر منفصلة أدناه. لا يمثل التقرير اعتمادًا نهائيًا للنقدية.</p>}
          {loading ? (
            <NasqoBrandLoader size="sm" label="جارٍ حساب حركة الصناديق..." />
          ) : (
            <>
              <table className="account-groups-table" style={{ fontSize: 12, marginBottom: 12 }}>
                <thead>
                  <tr>
                    <th>الصندوق</th>
                    <th>الحالة</th>
                    <th>العملة</th>
                    <th>وارد</th>
                    <th>صادر</th>
                    <th>الصافي</th>
                    <th>الحركات</th>
                  </tr>
                </thead>
                <tbody>
                  {(report?.cashboxes ?? []).map((cb) => (
                    <tr key={cb.id}>
                      <td className="ag-name-cell">{cb.name}</td>
                      <td>
                        <span className={cb.isActive === false ? "coa-debit-cell" : "coa-credit-cell"} style={{ fontWeight: 700 }}>
                          {cb.isActive === false ? "موقوف" : "نشط"}
                        </span>
                      </td>
                      <td>{cb.currencyCode}</td>
                      <td className="coa-credit-cell">{formatAmount(cb.totalIn)}</td>
                      <td className="coa-debit-cell">{formatAmount(cb.totalOut)}</td>
                      <td style={{ fontWeight: 700 }}>{formatAmount(cb.netBalance)}</td>
                      <td>{cb.entryCount}</td>
                    </tr>
                  ))}
                  {(report?.cashboxes ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={7} className="coa-empty-cell">
                        لا توجد صناديق نقدية مسجلة في القاعدة.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>

              {report?.reconciliation ? (
                <div
                  className="cashbox-reconciliation-box"
                  data-testid="cashboxes-report-reconciliation"
                >
                  <strong>تسوية إجمالي النقدية ({report.reconciliation.currencyFilter}):</strong>
                  {currencyFilter === "الكل" && (report.reconciliation.totalsByCurrency?.length ?? 0) > 0 ? (
                    <div className="cashbox-currency-breakdown">
                      {report.reconciliation.totalsByCurrency!.map((ct) => (
                        <div key={ct.currency} className="cashbox-currency-row">
                          <strong>{ct.currency}</strong>
                          <div>
                            صافي الصناديق المربوطة: <b><bdi>{formatAmount(ct.linkedCashboxesNet)} {ct.currency}</bdi></b>
                          </div>
                          <div>
                            نقدية غير مربوطة ({ct.unlinkedCashCount} حركة):{" "}
                            <b><bdi>{formatAmount(ct.unlinkedCashNet)} {ct.currency}</bdi></b>
                          </div>
                          <div>
                            إجمالي صافي النقدية:{" "}
                            <b className="coa-cash-tag"><bdi>{formatAmount(ct.totalCashNet)} {ct.currency}</bdi></b>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <>
                      <div>
                        مجموع صافي الصناديق المربوطة: <b><bdi>{formatAmount(report.reconciliation.linkedCashboxesNet)}</bdi></b>
                      </div>
                      <div>
                        حركات نقدية مسددة بدون ربط صندوق ({report.reconciliation.unlinkedCashCount} حركة):{" "}
                        <b><bdi>{formatAmount(report.reconciliation.unlinkedCashNet)}</bdi></b> (وارد{" "}
                        {formatAmount(report.reconciliation.unlinkedCashIn)} − صادر{" "}
                        {formatAmount(report.reconciliation.unlinkedCashOut)})
                      </div>
                      <div>
                        إجمالي صافي النقدية في نطاق التقرير:{" "}
                        <b className="coa-cash-tag"><bdi>{formatAmount(report.reconciliation.totalCashNet)}</bdi></b>
                      </div>
                    </>
                  )}
                </div>
              ) : null}

              {cashAccounts.length > 0 ? (
                <div className="cashbox-accounts-section">
                  <strong>
                    حسابات الدليل المُعلّمة كنقدية ({cashAccounts.length}) — ليست صناديق خزينة:
                  </strong>
                  <div className="cashbox-accounts-grid">
                    {cashAccounts.map((acc) => {
                      const s = computeAccountSummary(acc, ctx.ledger, currencyFilter === "الكل" ? undefined : currencyFilter);
                      return (
                        <button
                          key={acc.id}
                          type="button"
                          className="cashbox-account-card"
                          onClick={() => {
                            onClose();
                            ctx.flowRef.current?.push(supplierScreen(acc.id));
                          }}
                        >
                          <span>
                            <b>{acc.name}</b> ({s.entryCount} حركة)
                          </span>
                          <span>
                            مدين: {formatAmount(s.presentation.debitTotal)} / دائن: {formatAmount(s.presentation.creditTotal)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>

        <footer className="account-groups-footer">
          <span>
            الصناديق النشطة المتاحة للسندات: {ctx.cashboxes.length}
            {report?.reconciliation && report.reconciliation.inactiveCount > 0
              ? ` (موقوف: ${report.reconciliation.inactiveCount})`
              : ""}
          </span>
          <button type="button" className="ag-btn close" onClick={onClose}>
            إغلاق
          </button>
        </footer>
      </section>
    </div>
  );
}
