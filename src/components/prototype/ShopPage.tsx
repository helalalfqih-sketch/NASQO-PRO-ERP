import { supplierScreen } from "../../Prototype";
import { matchesArabicSearch, normalizeArabicSearch } from "../../accounting";
import { DateRangeFields } from "../../components/DateRangeFields";
import { UnifiedSearchFilterBar } from "../../components/UnifiedSearchFilterBar";
import { type FlowControls, MobileScroll } from "../../mobile";
import type { LedgerEntryRecord } from "../../types";
import { isAllCurrenciesMode, isLocalReconciliationMode } from "../../utils/currencyReporting";
import { buildDateSearchTokens, formatDateRangeLabel, isWithinDateRange } from "../../utils/dateUtils";
import { buildStatementReport, reportTotalText, useReportSource } from "../../utils/reportDocument";
import { countActiveFilters, createInitialSearchState, onSearchBlur, onSearchClear, onSearchExit, onSearchFocus, onSearchQueryChange, onTogglePanel } from "../../utils/searchFocusState";
import { useWorkspace } from "./WorkspaceContext";
import { MobileIcon, PlusIcon } from "@radix-ui/react-icons";
import { useMemo, useState } from "react";

export function ShopPage({ flow }: { flow: FlowControls }) {
  const ctx = useWorkspace();
  ctx.flowRef.current = flow;
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [sortBy, setSortBy] = useState<"date" | "name">("date");
  const [sort, setSort] = useState("تنازلي");
  const [currencyFilter, setCurrencyFilter] = useState<string>(ctx.workspace?.defaultCurrency ?? "ريال");
  const [byCurrency, setByCurrency] = useState(false);
  const [visibleCount, setVisibleCount] = useState(60);
  const [searchState, setSearchState] = useState(() => createInitialSearchState());
  const searchQuery = searchState.query;

  const periodLedger = useMemo(() => {
    if (!fromDate && !toDate) return ctx.ledger;
    return ctx.ledger.filter((e) => isWithinDateRange(e.entryDate, fromDate, toDate));
  }, [ctx.ledger, fromDate, toDate]);

  const lastDateByAccount = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of periodLedger) {
      if (e.deleted || !e.entryDate) continue;
      const curA = map.get(e.accountId);
      if (!curA || e.entryDate > curA) map.set(e.accountId, e.entryDate);
      if (e.counterpartAccountId) {
        const curB = map.get(e.counterpartAccountId);
        if (!curB || e.entryDate > curB) map.set(e.counterpartAccountId, e.entryDate);
      }
    }
    return map;
  }, [periodLedger]);

  const shopLedgerByAccount = useMemo(() => {
    const map = new Map<string, LedgerEntryRecord[]>();
    for (const e of periodLedger) {
      const seen = new Set<string>();
      const push = (id?: string) => {
        if (!id || seen.has(id)) return;
        seen.add(id);
        const list = map.get(id);
        if (list) list.push(e);
        else map.set(id, [e]);
      };
      push(e.accountId);
      push(e.counterpartAccountId);
      if (e.journalLines?.length) {
        for (const l of e.journalLines) push(l.accountId);
      }
    }
    return map;
  }, [periodLedger]);

  const activeCurrencyParam = isAllCurrenciesMode(currencyFilter) ? undefined : currencyFilter;
  const shopAccounts = ctx.accounts.filter(
    (a) =>
      a.category === "shop" &&
      (!byCurrency || !activeCurrencyParam || isLocalReconciliationMode(currencyFilter) || a.currency === activeCurrencyParam) &&
      (!(fromDate || toDate) || lastDateByAccount.has(a.id)),
  );
  const searchedShopAccounts = useMemo(() => {
    const q = normalizeArabicSearch(searchQuery);
    if (!q) return shopAccounts;
    return shopAccounts.filter((a) => {
      const lastDt = lastDateByAccount.get(a.id) ?? "";
      return matchesArabicSearch(
        `${a.codeNumber} ${a.name} ${a.phone} ${a.note ?? ""} ${lastDt} ${buildDateSearchTokens(lastDt)}`,
        q,
      );
    });
  }, [shopAccounts, searchQuery, lastDateByAccount]);
  const sorted =
    sortBy === "name"
      ? [...searchedShopAccounts].sort((a, b) => a.name.localeCompare(b.name, "ar"))
      : [...searchedShopAccounts];
  const ordered = sort === "تصاعدي" ? [...sorted].reverse() : sorted;

  const dateRangeLabel = formatDateRangeLabel(fromDate, toDate);
  const activeFilterCount = countActiveFilters(
    { fromDate, toDate, sortBy, sort, byCurrency },
    { fromDate: "", toDate: "", sortBy: "date", sort: "تنازلي", byCurrency: false },
  );

  useReportSource("accounts:shop:all",(all)=>{
    const effectiveCur = all ? "الكل" : (!isAllCurrenciesMode(currencyFilter) ? currencyFilter : "الكل");
    const opts = { currency: effectiveCur, showPreviousBalance: true, currencies: ctx.currencies, localCurrency: ctx.workspace?.defaultCurrency ?? "ريال", allowReconciliation: true };
    const rows=ordered.flatMap(a=>{const report=buildStatementReport(a,periodLedger,opts,all);return report.totals.map(t=>({id:a.id+":"+t.currency,currency:t.currency,cells:[a.codeNumber,a.name,a.phone,t.debit,t.credit,t.balance,t.currency]}));});
    const totals=Object.values(rows.reduce((out,row)=>{const t=out[row.currency]??={currency:row.currency,debit:0,credit:0,balance:0};t.debit+=Number(row.cells[3]);t.credit+=Number(row.cells[4]);t.balance=Math.abs(t.credit-t.debit);return out;},{} as Record<string,{currency:string;debit:number;credit:number;balance:number}>));
    return {kind:"accounts",title:"حسابات المحل",scope:{from:fromDate,to:toDate,search:searchQuery,currency:effectiveCur},columns:["الرقم","الحساب","الهاتف","عليه","له","الرصيد","العملة"],rows,totals};
  });
  return (
    <div className="nasqo-pinned-layout shop-layout" dir="rtl">
      <UnifiedSearchFilterBar
        testId="shop-search-bar"
        inputTestId="shop-search-input"
        ariaLabel="بحث في حسابات المحل"
        placeholder="ابحث بالاسم أو الرقم أو التاريخ..."
        query={searchQuery}
        matchedCount={ordered.length}
        totalCount={shopAccounts.length}
        unitLabel="حساب"
        isFocused={searchState.isFocused}
        onFocus={() => setSearchState((prev) => onSearchFocus(prev))}
        onBlur={() => setSearchState((prev) => onSearchBlur(prev))}
        onQueryChange={(next) => setSearchState((prev) => onSearchQueryChange(prev, next))}
        onClear={() => setSearchState((prev) => onSearchClear(prev))}
        onExitSearch={() => setSearchState(onSearchExit())}
        panelToggles={[
          {
            id: "filters",
            label: "الفلاتر والتاريخ",
            activeCount: activeFilterCount,
            expanded: searchState.activePanel === "filters",
            testId: "shop-toggle-filters",
            onClick: () => setSearchState((prev) => onTogglePanel(prev, "filters")),
          },
        ]}
        compactSummary={
          <div className="nasqo-summary-inline">
            <span>{currencyFilter === "الكل" ? "جميع العملات" : currencyFilter}</span>
            {dateRangeLabel ? (
              <span>
                {" "}
                · <bdi>{dateRangeLabel}</bdi>
              </span>
            ) : null}
            <span> · <b><bdi>{ordered.length}</bdi></b> حساب</span>
          </div>
        }
        expandedPanel={
          searchState.activePanel === "filters" ? (
            <section className="shop-filters nasqo-inline-filter-card">
              <DateRangeFields
                fromDate={fromDate}
                toDate={toDate}
                onFromDateChange={setFromDate}
                onToDateChange={setToDate}
                fromTestId="shop-from-date"
                toTestId="shop-to-date"
              />
              <div className="shop-sort">
                <select
                  aria-label="ترتيب الحسابات"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value === "name" ? "name" : "date")}
                >
                  <option value="date">ترتيب حسب التاريخ</option>
                  <option value="name">ترتيب حسب الاسم</option>
                </select>
                <div>
                  {["تصاعدي", "تنازلي"].map((item) => (
                    <label key={item}>
                      <input type="radio" name="shop-sort" checked={sort === item} onChange={() => setSort(item)} />
                      {item}
                    </label>
                  ))}
                </div>
              </div>
              <div className="shop-currency">
                <span>العملة</span>
                <select
                  aria-label="عملة حسابات المحل"
                  value={currencyFilter}
                  onChange={(e) => setCurrencyFilter(e.target.value)}
                >
                  <option value="الكل">جميع العملات</option>
                  {ctx.currencyCodes.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <label>
                  <input
                    type="checkbox"
                    checked={byCurrency}
                    onChange={(e) => setByCurrency(e.target.checked)}
                  />
                  حسب العملة
                </label>
              </div>
            </section>
          ) : null
        }
      />
      <MobileScroll className="nasqo-flex-scroll app-screen">
        <main className="shop-page page-with-footer" data-testid="shop-screen">
          {ordered.length === 0 ? (
            <div className="nasqo-empty-card">
              <p className="cash-empty">
                {searchQuery.trim()
                  ? `لا توجد حسابات محل مطابقة لـ «${searchQuery.trim()}».`
                  : "لا توجد حسابات في المحل بعد — اضغط + لإضافة حساب."}
              </p>
              {searchQuery.trim() ? (
                <button
                  type="button"
                  className="nasqo-reset-search-btn"
                  onClick={() => setSearchState(onSearchExit())}
                >
                  مسح البحث
                </button>
              ) : null}
            </div>
          ) : null}
          {ordered.slice(0, visibleCount).map((acc) => {
            const s = buildStatementReport(acc,shopLedgerByAccount.get(acc.id)??[],{currency:byCurrency?currencyFilter:"الكل",showPreviousBalance:true});
            return (
              <article className="shop-account-card" key={acc.id}>
                <button
                  className="warehouse-icon"
                  aria-label={`عرض ${acc.name}`}
                  onClick={() => flow.push(supplierScreen(acc.id))}
                >
                  <MobileIcon />
                </button>
                <strong>{acc.name}</strong>
                <span>{reportTotalText(s,"balance")}</span>
                <button aria-label={`إضافة سند لـ ${acc.name}`} onClick={() => ctx.openTransaction(acc)}>
                  <PlusIcon />
                </button>
              </article>
            );
          })}
          {ordered.length > visibleCount ? (
            <div className="load-more-list-wrap">
              <button
                type="button"
                className="load-more-list-btn"
                onClick={() => setVisibleCount((v) => v + 80)}
              >
                عرض المزيد (المعروض {visibleCount} من {ordered.length} حساب)
              </button>
            </div>
          ) : null}
        </main>
      </MobileScroll>
      <button
        className="fab fixed-fab"
        aria-label="إنشاء حساب بالمحل"
        onClick={() => ctx.openAccountCreate("extended", "shop")}
      >
        <PlusIcon />
      </button>
    </div>
  );
}
