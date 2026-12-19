import { formatSmartReportNumber } from "../../Prototype";
import { computeTrialBalanceByCurrency, computeTrialBalanceReport } from "../../accounting";
import { DateRangeFields } from "../../components/DateRangeFields";
import { localReconciliationLabel } from "../../utils/currencyReporting";
import { formatDateRangeLabel } from "../../utils/dateUtils";
import { countActiveFilters } from "../../utils/searchFocusState";
import { useWorkspace } from "./WorkspaceContext";
import { ChevronDownIcon, Cross2Icon } from "@radix-ui/react-icons";
import { useEffect, useMemo, useState } from "react";

export function TrialBalanceModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ctx = useWorkspace();
  const defaultCurrency = ctx.workspace?.defaultCurrency ?? "ريال";
  const [currency, setCurrency] = useState<string>(defaultCurrency);
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => {
    if (!open) setFiltersOpen(false);
  }, [open]);

  const reports = useMemo(() => {
    if (!open) return [];
    const activeFrom = fromDate.trim() || undefined;
    const activeTo = toDate.trim() || undefined;
    if (currency === "الكل" || currency === "جميع العملات بدون مصارفة") {
      return computeTrialBalanceByCurrency(ctx.accounts, ctx.ledger, ctx.inventory, ctx.cashboxes, {
        currencies: ctx.currencyCodes,
        fromDate: activeFrom,
        toDate: activeTo,
      });
    }
    return [
      computeTrialBalanceReport(ctx.accounts, ctx.ledger, ctx.inventory, ctx.cashboxes, {
        currency,
        currencies: ctx.currencies,
        localCurrency: defaultCurrency,
        fromDate: activeFrom,
        toDate: activeTo,
      }),
    ];
  }, [ctx.accounts, ctx.currencies, ctx.ledger, ctx.inventory, ctx.cashboxes, ctx.currencyCodes, currency, defaultCurrency, fromDate, open, toDate]);

  if (!open) return null;

  const dateRangeLabel = formatDateRangeLabel(fromDate, toDate);
  const activeFilterCount = countActiveFilters(
    { currency, fromDate, toDate },
    { currency: defaultCurrency, fromDate: "", toDate: "" },
  );

  return (
    <div className="center-modal-layer" data-testid="trial-balance-modal">
      <button className="center-modal-backdrop" onClick={onClose} aria-label="إغلاق ميزان المراجعة" />
      <section className="trial-balance-modal" role="dialog" aria-modal="true" aria-labelledby="trial-balance-title">
        <header className="smart-modal-header">
          <button type="button" className="smart-modal-close" onClick={onClose} aria-label="إغلاق">
            <Cross2Icon />
          </button>
          <h2 id="trial-balance-title">ميزان المراجعة</h2>
          <span className="smart-modal-spacer" aria-hidden="true" />
        </header>

        <section className="nasqo-search-dock nasqo-summary-filter-dock" dir="rtl">
          <div className="nasqo-search-aux-strip">
            <div className="nasqo-search-toggles" role="toolbar" aria-label="خيارات ميزان المراجعة">
              <button
                type="button"
                data-testid="trial-balance-toggle-filters"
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
                <span>{currency === "الكل" ? "جميع العملات" : currency}</span>
                <span>
                  {" "}
                  · <bdi>{dateRangeLabel || "كامل السجل"}</bdi>
                </span>
              </div>
            </div>
          </div>
          {filtersOpen ? (
            <div className="nasqo-expanded-panel">
              <div className="reports-hub-filters nasqo-modal-filter-grid" data-testid="trial-balance-filters-panel">
                <label>
                  <span>العملة</span>
                  <select
                    data-testid="trial-balance-currency"
                    aria-label="عملة ميزان المراجعة"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                  >
                    {ctx.currencyCodes.map((c, idx) => (
                      <option key={c} value={c}>
                        {idx === 0 && c === "ريال" ? "ريال (العملة الأساسية)" : c}
                      </option>
                    ))}
                    <option value="الكل">الكل (منفصل لكل عملة)</option>
                    <option value={localReconciliationLabel(defaultCurrency)}>{localReconciliationLabel(defaultCurrency)}</option>
                  </select>
                </label>
                <DateRangeFields
                  fromDate={fromDate}
                  toDate={toDate}
                  onFromDateChange={setFromDate}
                  onToDateChange={setToDate}
                  fromTestId="trial-balance-from-date"
                  toTestId="trial-balance-to-date"
                  clearTestId="trial-balance-clear-dates"
                />
              </div>
            </div>
          ) : null}
        </section>

        <div className="trial-balance-sections">
          {reports.map((report, idx) => (
            <div key={report.currency} className="reports-currency-block">
              <div className="smart-section-band">
                الحسابات — {report.currency}
              </div>
              <div className="trial-balance-rows">
                <div className="trial-balance-row">
                  <span className="trial-row-label">إجمالي المدين (لكم)</span>
                  <strong className="trial-row-val pos" data-testid={idx === 0 ? "trial-total-debit" : undefined}>
                    <bdi>{formatSmartReportNumber(report.totalDebitAccounts)} {report.currency}</bdi>
                  </strong>
                </div>
                <div className="trial-balance-row">
                  <span className="trial-row-label">إجمالي الدائن (عليكم)</span>
                  <strong className="trial-row-val neg" data-testid={idx === 0 ? "trial-total-credit" : undefined}>
                    <bdi>{formatSmartReportNumber(report.totalCreditAccounts)} {report.currency}</bdi>
                  </strong>
                </div>
                <div className="trial-balance-row">
                  <span className="trial-row-label">إجمالي النقدية</span>
                  <strong className={`trial-row-val ${report.cashTotal < 0 ? "neg" : "pos"}`} data-testid={idx === 0 ? "trial-cash-total" : undefined}>
                    <bdi>{formatSmartReportNumber(report.cashTotal, true)} {report.currency}</bdi>
                  </strong>
                </div>
                <div className="trial-balance-row">
                  <span className="trial-row-label">صافي الرصيد</span>
                  <strong className={`trial-row-val ${report.netBalance < 0 ? "neg" : "pos"}`} data-testid={idx === 0 ? "trial-net-balance" : undefined}>
                    <bdi>{formatSmartReportNumber(report.netBalance, true)} {report.currency}</bdi>
                  </strong>
                </div>
                <div className="trial-balance-row">
                  <span className="trial-row-label">النتيجة</span>
                  <strong className={`trial-row-val ${report.netBalance < 0 ? "neg" : "pos"}`} data-testid={idx === 0 ? "trial-result-label" : undefined}>
                    {report.resultLabel}
                  </strong>
                </div>
                <div className="trial-balance-row">
                  <span className="trial-row-label">نسبة السيولة</span>
                  <strong className={`trial-row-val ${report.liquidityRatioPercent < 0 ? "neg" : "pos"}`} data-testid={idx === 0 ? "trial-liquidity" : undefined}>
                    <bdi>{report.liquidityRatioPercent.toFixed(1)}%</bdi>
                  </strong>
                </div>
              </div>

              <div className="smart-section-band">الفواتير والمخازن — {report.currency}</div>
              <div className="trial-balance-rows">
                <div className="trial-balance-row">
                  <span className="trial-row-label">المبيعات</span>
                  <strong className="trial-row-val pos" data-testid={idx === 0 ? "trial-sales-total" : undefined}>
                    <bdi>{formatSmartReportNumber(report.salesTotal)} {report.currency}</bdi>
                  </strong>
                </div>
                <div className="trial-balance-row">
                  <span className="trial-row-label">المشتريات</span>
                  <strong className="trial-row-val neg" data-testid={idx === 0 ? "trial-purchases-total" : undefined}>
                    <bdi>{formatSmartReportNumber(report.purchasesTotal)} {report.currency}</bdi>
                  </strong>
                </div>
                <div className="trial-balance-row">
                  <span className="trial-row-label">قيمة المخزون</span>
                  <strong className="trial-row-val pos" data-testid={idx === 0 ? "trial-inventory-value" : undefined}>
                    <bdi>{formatSmartReportNumber(report.inventoryValue)} {report.currency}</bdi>
                  </strong>
                </div>
                <div className="trial-balance-row">
                  <span className="trial-row-label">صافي الربح التقديري</span>
                  <strong className={`trial-row-val ${report.netProfit < 0 ? "neg" : "pos"}`} data-testid={idx === 0 ? "trial-net-profit" : undefined}>
                    <bdi>{formatSmartReportNumber(report.netProfit, true)} {report.currency}</bdi>
                  </strong>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
