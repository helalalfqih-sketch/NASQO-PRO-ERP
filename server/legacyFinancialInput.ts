/**
 * Validate numeric fields consumed by the historical SQL/SQLite importers.
 * Only the parsed import working rows are normalized, never source bytes.
 * Blank/null legacy placeholders retain their existing absent-field semantics.
 */
import { parseExactDecimal, parseFinancialNumber, roundMoney } from './moneyMath.ts';
import { SqliteValidationError } from './sqliteDb.ts';

type Fields = Readonly<Record<string, number | null>>;
const amounts: Fields = { dain: 2, madin: 2, discount: 2, bonus: 4 };
const invoiceLines: Fields = { price: 4, amount: 4, total: 2, discount: 2, bonus: 4 };
const fieldsByTable: Readonly<Record<string, Fields>> = {
  currencies: { amount: null, amount2: null },
  customers: { lim: 2 },
  accounts: { lim: 2 },
  products: { price: 4, price2: 4, buy_price: 4, sell_price: 4, count2: 4, count3: 4, sprice2: 2, sprice3: 2 },
  input_move: { ...amounts, curprice: null },
  bounds: { ...amounts, curprice: null },
  bill_details: invoiceLines,
  bill_details2: invoiceLines,
  trans_details: { amount: 4 },
  offers: amounts,
  offer_bill_details: invoiceLines,
  offer_sbill_details: invoiceLines,
  bin: { ...amounts, discount_amount: 2 },
  bin_bill_details: invoiceLines,
  bin_bill_details2: invoiceLines,
};

export function archiveNumber(raw: unknown, decimals: number | null): number {
  let value: number;
  // Machine-generated historical numeric literals can use scientific notation.
  // This is not a relaxation of the interactive financial-entry grammar.
  const text = typeof raw === 'string' ? raw.trim() : '';
  const scientific = text.length <= 256 ? /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))[eE]([+-]?\d+)$/.exec(text) : null;
  if (scientific) {
    const exponent = Number(scientific[2]);
    if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 324) throw new RangeError('Unsupported archive exponent');
    const exact = parseExactDecimal(scientific[1]);
    value = Number(text);
    const actual = parseExactDecimal(value);
    if (!exact || !actual) throw new RangeError('Unrepresentable archive number');
    const scale = exact.scale - exponent;
    const delta = actual.scale - scale;
    const same = delta >= 0
      ? exact.value * 10n ** BigInt(delta) === actual.value
      : exact.value === actual.value * 10n ** BigInt(-delta);
    if (!same) throw new RangeError('Lossy archive number');
  } else {
    value = parseFinancialNumber(raw);
  }
  if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) throw new RangeError('Unsupported archive magnitude');
  // A negative currency rate is invalid. Retain the existing zero/absent
  // placeholder semantics of the legacy source instead of reinterpreting them.
  if (decimals === null && value < 0) throw new RangeError('Negative archive exchange rate');
  // Check the supported accounting range without rounding the historical value.
  if (decimals !== null) roundMoney(value, decimals);
  return value;
}

export function normalizeLegacyFinancialRows<T extends Record<string, unknown>>(
  table: string, rows: readonly T[], encode: (value: number) => string | number,
): T[] {
  const fields = Object.prototype.hasOwnProperty.call(fieldsByTable, table) ? fieldsByTable[table] : undefined;
  if (!fields) return [...rows];
  return rows.map((row, index) => {
    const normalized: Record<string, unknown> = { ...row };
    for (const [field, decimals] of Object.entries(fields)) {
      const raw = row[field];
      if (raw === null || raw === undefined || raw === '') continue;
      try {
        normalized[field] = encode(archiveNumber(raw, decimals));
      } catch (error) {
        if (error instanceof TypeError || error instanceof RangeError) {
          throw new SqliteValidationError(`قيمة مالية غير صالحة في المصدر التاريخي (${table}.${field}، الصف ${index + 1})؛ لم تتغير البيانات.`);
        }
        throw error;
      }
    }
    return normalized as T;
  });
}
