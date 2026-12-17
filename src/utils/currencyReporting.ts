import type { AccountRecord, CurrencyRecord, LedgerEntryRecord } from "../types.ts";

export type CurrencyReportingMode = "specific" | "all" | "local_reconciliation";

export const ALL_CURRENCIES_OPTIONS = [
  "الكل",
  "جميع العملات بدون مصارفة",
  "جميع العملات",
] as const;

export function localReconciliationLabel(localCurrency = "ريال"): string {
  const clean = localCurrency.trim() || "ريال";
  return `مصارفة الكل بعملة ${clean}`;
}

export function isUnknownCurrencyLabel(currency: string | null | undefined): boolean {
  const clean = String(currency ?? "").trim();
  return clean.length === 0 || clean === "عملة غير معرّفة" || clean.startsWith("عملة غير معرّفة ");
}

export function extractUndefinedCurrencyId(currency: string | null | undefined): number | null {
  const clean = String(currency ?? "").trim();
  const match = /^عملة غير معرّفة\s*\(([0-9]+)\)$/.exec(clean);
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) ? id : null;
}

export function isAllCurrenciesMode(filter?: string): boolean {
  const clean = String(filter ?? "").trim();
  return !clean || clean === "الكل" || clean === "جميع العملات بدون مصارفة" || clean === "جميع العملات";
}

export function isLocalReconciliationMode(filter?: string): boolean {
  const clean = String(filter ?? "").trim();
  return clean === "مصارفة الكل بعملة ريال" || clean.startsWith("مصارفة الكل بعملة ");
}

export function extractReconciliationTargetCurrency(filter: string | undefined, fallback = "ريال"): string {
  const clean = String(filter ?? "").trim();
  if (clean.startsWith("مصارفة الكل بعملة ")) {
    const target = clean.slice("مصارفة الكل بعملة ".length).trim();
    if (target) return target;
  }
  return fallback.trim() || "ريال";
}

export function getCurrencyReportingMode(filter?: string): CurrencyReportingMode {
  if (isLocalReconciliationMode(filter)) return "local_reconciliation";
  if (isAllCurrenciesMode(filter)) return "all";
  return "specific";
}

export type VerifiedLocalConversionResult =
  | { status: "verified"; rate: number; source: "local" | "document" | "catalog" }
  | { status: "unverified_rate"; rate: null }
  | { status: "unresolved_currency"; rate: null; legacyCurrencyId: number | null };

export function findCurrencyRecord(
  currency: string,
  currencies?: readonly CurrencyRecord[],
): CurrencyRecord | undefined {
  if (!currencies?.length) return undefined;
  const clean = currency.trim();
  return currencies.find(
    (c) => !isUnknownCurrencyLabel(c.name) && (c.name.trim() === clean || c.code.trim() === clean),
  );
}

/**
 * Resolves the SmartPro-compatible exchange rate to `localCurrency`.
 * Never guesses 1:1 for foreign currencies lacking an approved document or catalog rate,
 * and never classifies undefined historical currencies as local currency.
 */
export function resolveVerifiedLocalConversion(
  currency: string | null | undefined,
  options: {
    localCurrency?: string;
    currencies?: readonly CurrencyRecord[];
    docExchangeRate?: number | null;
    sourceExchangeRate?: number | null;
    sourceOrigin?: LedgerEntryRecord["sourceOrigin"];
    legacyCurrencyId?: number | null;
    hasJournalLines?: boolean;
  } = {},
): VerifiedLocalConversionResult {
  const raw = String(currency ?? "").trim();
  const localCurrency = options.localCurrency?.trim() || "ريال";

  if (isUnknownCurrencyLabel(raw)) {
    return {
      status: "unresolved_currency",
      rate: null,
      legacyCurrencyId: options.legacyCurrencyId ?? extractUndefinedCurrencyId(raw),
    };
  }

  // Validate stored rate even if catalog checks run afterwards so corrupted inputs still throw.
  const docRate = options.docExchangeRate;
  if (docRate !== undefined && docRate !== null) {
    const legacyZero =
      docRate === 0 &&
      (options.sourceOrigin === "legacy_sqlite" || options.sourceOrigin === "smartpro_sql");
    if (!legacyZero && (typeof docRate !== "number" || !Number.isFinite(docRate) || docRate <= 0)) {
      throw new RangeError("سعر الصرف المحفوظ غير صالح للتقرير.");
    }
  }

  const catalogMatch = findCurrencyRecord(raw, options.currencies);
  // When a non-empty currency catalog is provided, require foreign currencies to be registered.
  if (options.currencies?.length && raw !== localCurrency && !catalogMatch) {
    return {
      status: "unresolved_currency",
      rate: null,
      legacyCurrencyId: options.legacyCurrencyId ?? null,
    };
  }

  if (raw === localCurrency) {
    if (options.hasJournalLines && docRate !== undefined && docRate !== null && docRate > 0) {
      return { status: "verified", rate: docRate, source: "document" };
    }
    return { status: "verified", rate: 1, source: "local" };
  }

  // SmartPro `curprice = 0` or empty meant "no document-specific FX rate".
  // Nominal `1` for a foreign currency is also treated as unverified unless a real rate exists.
  const srcRate = options.sourceExchangeRate;
  const hasExplicitZeroSource = srcRate === 0 || docRate === 0;
  if (
    !hasExplicitZeroSource &&
    docRate !== undefined &&
    docRate !== null &&
    Number.isFinite(docRate) &&
    docRate > 0 &&
    docRate !== 1
  ) {
    return { status: "verified", rate: docRate, source: "document" };
  }

  if (
    catalogMatch &&
    Number.isFinite(catalogMatch.ratePrimary) &&
    catalogMatch.ratePrimary > 0 &&
    catalogMatch.ratePrimary !== 1
  ) {
    return { status: "verified", rate: catalogMatch.ratePrimary, source: "catalog" };
  }

  return { status: "unverified_rate", rate: null };
}

export type UnresolvedCurrencyTotal = {
  currency: string;
  legacyCurrencyId: number | null;
  count: number;
  rawDebit: number;
  rawCredit: number;
};

export function collectDistinctCurrencies(
  accounts: readonly AccountRecord[],
  entries: readonly LedgerEntryRecord[],
  currenciesCatalog: readonly CurrencyRecord[] = [],
  localCurrency = "ريال",
): {
  registered: string[];
  unresolved: string[];
  allSelectable: string[];
} {
  const registeredSet = new Set<string>();
  const unresolvedSet = new Set<string>();

  if (currenciesCatalog.length > 0) {
    for (const c of currenciesCatalog) {
      const name = c.name.trim();
      if (name && !isUnknownCurrencyLabel(name)) {
        registeredSet.add(name);
      }
    }
  } else if (localCurrency.trim()) {
    registeredSet.add(localCurrency.trim());
  }

  for (const acc of accounts) {
    const c = String(acc.currency ?? "").trim();
    if (!c) continue;
    if (isUnknownCurrencyLabel(c)) unresolvedSet.add(c);
    else if (currenciesCatalog.length === 0 || findCurrencyRecord(c, currenciesCatalog) || c === localCurrency) {
      registeredSet.add(c);
    } else {
      unresolvedSet.add(c);
    }
  }

  for (const e of entries) {
    if (e.deleted) continue;
    const c = String(e.currency ?? "").trim();
    if (!c) continue;
    if (isUnknownCurrencyLabel(c)) unresolvedSet.add(c);
    else if (currenciesCatalog.length === 0 || findCurrencyRecord(c, currenciesCatalog) || c === localCurrency) {
      registeredSet.add(c);
    } else {
      unresolvedSet.add(c);
    }
  }

  const registered = [...registeredSet];
  const unresolved = [...unresolvedSet].sort((a, b) => a.localeCompare(b, "ar"));
  return {
    registered,
    unresolved,
    allSelectable: [...registered, ...unresolved],
  };
}
