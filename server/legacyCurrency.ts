import { normalizeNumericString } from "./moneyMath.ts";
import { SqliteValidationError } from "./sqliteDb.ts";
import { isValidCurrency } from "./sqliteRuntimeSupport.ts";

type SourceRow = Record<string, unknown>;

function currencyId(raw: unknown): number | null {
  if (raw == null || (typeof raw === "string" && !raw.trim())) return null;
  const text = String(raw).trim();
  const normalized = normalizeNumericString(text);
  const id = Number(normalized);
  if (!normalized || !/^[0-9٠-٩۰-۹]+$/u.test(text) || !Number.isSafeInteger(id)) {
    throw new SqliteValidationError("معرّف العملة غير صالح في النسخة. لم تتغير البيانات.");
  }
  return id;
}

// Resolve against the source catalog only. Destination IDs can refer to a
// different currency, even when the numeric key and the account both match.
export function registerLegacyCurrency(row: SourceRow, catalog: Map<number, string>) {
  const id = currencyId(row.id);
  const name = typeof row.name === "string" ? row.name.trim() : "";
  if (!id || !isValidCurrency(name) || name.startsWith("عملة غير معرّفة") || catalog.has(id)) {
    throw new SqliteValidationError("تعريف العملة مفقود أو مكرر في النسخة. لم تتغير البيانات.");
  }
  catalog.set(id, name);
  return { id, name };
}

export function resolveLegacyCurrency(
  row: SourceRow,
  catalog: ReadonlyMap<number, string>,
  missingCurrencyIds?: Record<string, number>,
) {
  const cur = currencyId(row.cur);
  const alias = currencyId(row.cur_id);
  if (cur !== null && alias !== null && cur !== alias) {
    throw new SqliteValidationError("تعارض معرّفا العملة في السجل نفسه. لم تتغير البيانات.");
  }
  const id = cur ?? alias;
  const name = id && catalog.get(id)?.trim();
  if (name) return { currency: name, resolved: true, currencyId: id };
  const key = id === null ? "missing" : String(id);
  if (missingCurrencyIds) missingCurrencyIds[key] = (missingCurrencyIds[key] ?? 0) + 1;
  // Match the historical display convention. Never register this label as
  // spendable currency or infer posting eligibility by parsing a display name.
  return { currency: id === null ? "عملة غير معرّفة" : `عملة غير معرّفة (${id})`, resolved: false, currencyId: id };
}

export function isUnknownCurrencyLabel(currency: unknown): boolean {
  if (typeof currency !== "string") return false;
  const clean = currency.trim();
  return clean === "عملة غير معرّفة" || clean.startsWith("عملة غير معرّفة ");
}

export function legacyMasterCurrencyInfo(
  row: SourceRow,
  catalog: ReadonlyMap<number, string>,
): { currency: string; resolved: boolean } {
  const reference = "cur" in row || "cur_id" in row ? row : { cur: 1 };
  return resolveLegacyCurrency(reference, catalog);
}

// Some older master tables lack both currency columns. Preserve their implicit
// first catalog reference without applying that rule to financial documents.
export function legacyMasterCurrency(row: SourceRow, catalog: ReadonlyMap<number, string>): string {
  return legacyMasterCurrencyInfo(row, catalog).currency;
}
