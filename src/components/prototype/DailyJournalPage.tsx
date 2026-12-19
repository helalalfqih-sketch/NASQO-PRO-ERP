import { cashInvoicePreviewScreen } from "../../Prototype";
import { formatAmount, matchesArabicSearch, normalizeArabicSearch } from "../../accounting";
import { DateRangeFields } from "../../components/DateRangeFields";
import { UnifiedSearchFilterBar } from "../../components/UnifiedSearchFilterBar";
import { setLedgerDeleted } from "../../firebase";
import { type FlowControls, MobileScroll } from "../../mobile";
import { buildDateSearchTokens, formatDateRangeLabel, isWithinDateRange } from "../../utils/dateUtils";
import { triggerHaptic } from "../../utils/haptics";
import { countActiveFilters, createInitialSearchState, isSearchActiveMode, onSearchBlur, onSearchClear, onSearchExit, onSearchFocus, onSearchQueryChange, onTogglePanel } from "../../utils/searchFocusState";
import { useWorkspace } from "./WorkspaceContext";
import { FileTextIcon, Pencil1Icon, TrashIcon } from "@radix-ui/react-icons";
import { useEffect, useMemo, useState } from "react";

export function DailyJournalPage({ flow }: { flow: FlowControls }) {
  const ctx = useWorkspace();
  ctx.flowRef.current = flow;
  const [searchState, setSearchState] = useState(() => createInitialSearchState());
  const [kindFilter, setKindFilter] = useState<"all" | "invoice" | "voucher" | "transfer" | "other">("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [visibleCount, setVisibleCount] = useState(60);
  const searchQuery = searchState.query;
  const searchActive = isSearchActiveMode(searchState);

  const accountsById = useMemo(
    () => new Map(ctx.accounts.map((a) => [a.id, a])),
    [ctx.accounts],
  );

  const activeEntries = useMemo(
    () =>
      ctx.ledger
        .filter((e) => !e.deleted)
        .sort((a, b) => b.createdAtMs - a.createdAtMs || b.entryNumber - a.entryNumber),
    [ctx.ledger],
  );

  const filteredEntries = useMemo(() => {
    const q = normalizeArabicSearch(searchQuery);
    return activeEntries.filter((item) => {
      if ((fromDate || toDate) && !isWithinDateRange(item.entryDate, fromDate, toDate)) {
        return false;
      }
      if (kindFilter === "invoice") {
        if (item.kind !== "invoice" && item.kind !== "return") return false;
      } else if (kindFilter === "voucher") {
        if (item.kind !== "voucher") return false;
      } else if (kindFilter === "transfer") {
        if (item.kind !== "transfer") return false;
      } else if (kindFilter === "other") {
        if (item.kind === "invoice" || item.kind === "return" || item.kind === "voucher" || item.kind === "transfer") {
          return false;
        }
      }
      if (!q) return true;
      return matchesArabicSearch(
        `${item.entryNumber} ${item.accountName} ${item.details} ${item.typeLabel} ${item.entryDate} ${buildDateSearchTokens(item.entryDate)} ${item.documentNumber} ${item.amount} ${item.currency} ${item.warehouseName}`,
        q,
      );
    });
  }, [activeEntries, fromDate, kindFilter, searchQuery, toDate]);

  useEffect(() => {
    setVisibleCount(60);
  }, [searchQuery, kindFilter, fromDate, toDate]);

  const visibleEntries = useMemo(
    () => filteredEntries.slice(0, visibleCount),
    [filteredEntries, visibleCount],
  );

  const remainingCount = Math.max(0, filteredEntries.length - visibleEntries.length);
  const dateRangeLabel = formatDateRangeLabel(fromDate, toDate);
  const activeDateCount = countActiveFilters(
    { fromDate, toDate },
    { fromDate: "", toDate: "" },
  );

  return (
    <div className="nasqo-pinned-layout daily-journal-layout" data-testid="daily-journal-screen" dir="rtl">
      <UnifiedSearchFilterBar
        testId="daily-journal-search-bar"
        inputTestId="daily-journal-search"
        ariaLabel="بحث في الحركة اليومية"
        placeholder="ابحث باسم الحساب، البيان، الرقم، أو التاريخ..."
        query={searchQuery}
        matchedCount={filteredEntries.length}
        totalCount={activeEntries.length}
        unitLabel="حركة"
        isFocused={searchState.isFocused}
        onFocus={() => setSearchState((prev) => onSearchFocus(prev))}
        onBlur={() => setSearchState((prev) => onSearchBlur(prev))}
        onQueryChange={(next) => setSearchState((prev) => onSearchQueryChange(prev, next))}
        onClear={() => setSearchState((prev) => onSearchClear(prev))}
        onExitSearch={() => setSearchState(onSearchExit())}
        panelToggles={[
          {
            id: "dates",
            label: "التاريخ",
            activeCount: activeDateCount,
            expanded: searchState.activePanel === "dates",
            testId: "daily-journal-toggle-dates",
            onClick: () => setSearchState((prev) => onTogglePanel(prev, "dates")),
          },
        ]}
        compactSummary={
          <div className="daily-journal-summary-wrap">
            <div className="daily-journal-chips" role="group" aria-label="نوع الحركة">
              {(
                [
                  ["all", "الكل"],
                  ["invoice", "فواتير"],
                  ["voucher", "سندات"],
                  ["transfer", "حوالات"],
                  ["other", "أخرى"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`daily-journal-chip${kindFilter === key ? " active" : ""}`}
                  aria-pressed={kindFilter === key}
                  onClick={() => setKindFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
            {dateRangeLabel ? (
              <div className="nasqo-summary-inline" data-testid="daily-journal-date-summary">
                <bdi>{dateRangeLabel}</bdi>
              </div>
            ) : null}
          </div>
        }
        expandedPanel={
          searchState.activePanel === "dates" ? (
            <div className="nasqo-inline-filter-card" data-testid="daily-journal-dates-panel">
              <DateRangeFields
                fromDate={fromDate}
                toDate={toDate}
                onFromDateChange={setFromDate}
                onToDateChange={setToDate}
                fromTestId="daily-journal-from-date"
                toTestId="daily-journal-to-date"
                clearTestId="daily-journal-clear-dates"
              />
            </div>
          ) : null
        }
      />

      <MobileScroll className="nasqo-flex-scroll app-screen">
        <main className="purchases-page page-with-footer">
          {!searchActive ? (
            <div className="list-heading">
              <div>
                <strong>سجل القيود والعمليات</strong>
                <span>
                  {filteredEntries.length === activeEntries.length
                    ? `جميع الحركات المحفوظة (${activeEntries.length})`
                    : `نتائج التصفية: ${filteredEntries.length} من ${activeEntries.length}`}
                </span>
              </div>
              <span className="result-count">{filteredEntries.length}</span>
            </div>
          ) : null}

          {filteredEntries.length === 0 ? (
            <div className="nasqo-empty-card">
              <p className="cash-empty">
                {activeEntries.length === 0
                  ? "لا توجد حركات مسجلة بعد."
                  : "لا توجد حركات مطابقة للبحث أو التصفية الحالية."}
              </p>
              {searchQuery.trim() || kindFilter !== "all" || fromDate || toDate ? (
                <button
                  type="button"
                  className="nasqo-reset-search-btn"
                  onClick={() => {
                    setKindFilter("all");
                    setFromDate("");
                    setToDate("");
                    setSearchState(onSearchExit());
                  }}
                >
                  مسح البحث وإعادة ضبط الفلاتر
                </button>
              ) : null}
            </div>
          ) : (
            <section className="transactions-list">
              {visibleEntries.map((item) => (
                <article key={item.id} className="transaction-card">
                  <div className="transaction-grid">
                    <span className={`transaction-type ${item.direction}`}>{item.typeLabel}</span>
                    <strong className={`transaction-amount ${item.direction}`}>
                      {formatAmount(item.amount)} {item.currency}
                    </strong>
                    <span className="transaction-detail">
                      <b>
                        {item.accountName}
                        {item.details ? ` · ${item.details}` : ""}
                      </b>
                      <time>{item.entryDate}</time>
                      <em>#{item.entryNumber}</em>
                    </span>
                    <span className="transaction-balance">{item.warehouseName || "—"}</span>
                  </div>
                  <div className="transaction-actions">
                    <button
                      aria-label={`تعديل #${item.entryNumber}`}
                      onClick={() => {
                        const acc = accountsById.get(item.accountId);
                        if (item.kind === "invoice" || item.kind === "return" || item.kind === "quote" || item.kind === "order") {
                          ctx.openInvoiceEdit(item, acc);
                        } else {
                          ctx.openTransaction(acc, item);
                        }
                      }}
                    >
                      <Pencil1Icon />
                    </button>
                    <button
                      aria-label={`معاينة فاتورة #${item.entryNumber}`}
                      onClick={() => flow.push(cashInvoicePreviewScreen(item.id))}
                    >
                      <FileTextIcon />
                    </button>
                    <button
                      type="button"
                      aria-label={`نقل #${item.entryNumber} إلى السلة`}
                      title="نقل إلى سلة المحذوفات"
                      style={{ color: "#c91b08" }}
                      onClick={async () => {
                        try {
                          await setLedgerDeleted(ctx.uid, item.id, true);
                          triggerHaptic("warning");
                          ctx.showToast(`تم نقل العملية #${item.entryNumber} إلى سلة المحذوفات`);
                        } catch (error) {
                          ctx.showToast(error instanceof Error ? error.message : "تعذر نقل العملية إلى السلة");
                        }
                      }}
                    >
                      <TrashIcon />
                    </button>
                  </div>
                </article>
              ))}
              {remainingCount > 0 ? (
                <div className="load-more-list-wrap">
                  <button
                    type="button"
                    className="load-more-list-btn"
                    data-testid="daily-journal-load-more"
                    onClick={() => setVisibleCount((v) => v + 80)}
                  >
                    عرض المزيد (المعروض {visibleEntries.length} من {filteredEntries.length} · متبقي {remainingCount})
                  </button>
                </div>
              ) : null}
            </section>
          )}
        </main>
      </MobileScroll>
    </div>
  );
}
