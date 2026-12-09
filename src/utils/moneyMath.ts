/**
 * Exact decimal & integer minor-unit financial math engine for NASQO-PRO-ERP.
 *
 * Eliminates IEEE-754 binary floating-point drift (e.g., 0.1 + 0.2 = 0.30000000000000004
 * and Math.round(1.005 * 100) = 100 instead of 101) by performing all monetary
 * operations on scaled BigInt minor units with deterministic Half-Up rounding.
 */

export const DEFAULT_MONEY_DECIMALS = 2;
export const DEFAULT_QTY_DECIMALS = 4;

const ARABIC_INDIC = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN_INDIC = "۰۱۲۳۴۵۶۷۸۹";

// Validate grouping and decimal syntax before removing any separators.
// Explicit text accepts plain decimal notation; scientific notation is only
// needed to expand JavaScript's representation of already finite numbers.
const MAX_NUMERIC_TEXT_LENGTH = 256;
const PLAIN_DECIMAL = /^[+-]?(?:\d+(?:[.٫]\d*)?|[.٫]\d+)$/;
const WESTERN_GROUPED_DECIMAL = /^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d*)?$/;
const ARABIC_GROUPED_DECIMAL = /^[+-]?\d{1,3}(?:٬\d{3})+(?:٫\d*)?$/;

export function normalizeNumericString(raw: string | number): string {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return "";
    const str = raw.toString();
    return /[eE]/.test(str) ? expandScientific(str) : str;
  }
  if (typeof raw !== "string" || raw.length > MAX_NUMERIC_TEXT_LENGTH) return "";
  const digits = raw.trim()
    .replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_INDIC.indexOf(d)));
  if (!PLAIN_DECIMAL.test(digits) && !WESTERN_GROUPED_DECIMAL.test(digits) && !ARABIC_GROUPED_DECIMAL.test(digits)) {
    return "";
  }
  return digits.replace(/[,٬]/g, "").replace(/٫/g, ".");
}

function expandScientific(sci: string): string {
  const match = /^([+-]?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(sci.trim());
  if (!match) return sci;
  const sign = match[1] === "-" ? "-" : "";
  const intPart = match[2];
  const fracPart = match[3] ?? "";
  const exp = Number(match[4]);
  if (!Number.isSafeInteger(exp) || Math.abs(exp) > 324) return "";
  const digits = intPart + fracPart;
  const pointPos = intPart.length + exp;
  if (pointPos <= 0) {
    return `${sign}0.${"0".repeat(-pointPos)}${digits}`;
  }
  if (pointPos >= digits.length) {
    return `${sign}${digits}${"0".repeat(pointPos - digits.length)}`;
  }
  return `${sign}${digits.slice(0, pointPos)}.${digits.slice(pointPos)}`;
}

/**
 * Parses a decimal number or string into an exact { value: bigint, scale: number } pair.
 * Returns null if the input is not a valid finite decimal number.
 */
export function parseExactDecimal(raw: unknown): { value: bigint; scale: number } | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
  } else if (typeof raw !== "string") {
    return null;
  }
  const s = normalizeNumericString(raw);
  if (!s) return null;
  const m = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))$/.exec(s);
  if (!m) return null;
  const neg = m[1] === "-";
  const intPart = m[2] ?? "0";
  const fracPart = m[3] ?? m[4] ?? "";
  const digits = (intPart + fracPart).replace(/^0+(?=\d)/, "") || "0";
  const scale = fracPart.length;
  const big = BigInt(digits);
  return { value: neg && big !== 0n ? -big : big, scale };
}

function requireExactDecimal(raw: unknown): { value: bigint; scale: number } {
  const parsed = parseExactDecimal(raw);
  if (!parsed) throw new TypeError("أدخل قيمة مالية رقمية صالحة وغير ملتبسة.");
  return parsed;
}

/** Convert to Number only if its decimal representation preserves the input. */
export function parseFinancialNumber(raw: unknown): number {
  const expected = requireExactDecimal(raw);
  const value = Number(normalizeNumericString(raw as string | number));
  const actual = parseExactDecimal(value);
  if (!actual || expected.value * pow10(actual.scale) !== actual.value * pow10(expected.scale)) {
    throw new RangeError("لا يمكن تمثيل المبلغ بالدقة المالية المطلوبة.");
  }
  return value;
}

/**
 * Rounds a BigInt integer numerator / denominator using Half-Up (away from zero on exact ties).
 * Example: 100.5 -> 101, -100.5 -> -101.
 */
function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) {
    throw new Error("القسمة على صفر غير مسموحة في العمليات المالية.");
  }
  let num = numerator;
  let den = denominator;
  if (den < 0n) {
    num = -num;
    den = -den;
  }
  const neg = num < 0n;
  const absNum = neg ? -num : num;
  const quotient = absNum / den;
  const remainder = absNum % den;
  const rounded = remainder * 2n >= den ? quotient + 1n : quotient;
  return neg ? -rounded : rounded;
}

function pow10(exp: number): bigint {
  if (!Number.isSafeInteger(exp) || exp < 0 || exp > 1024) {
    throw new RangeError("نطاق الدقة المالية غير مدعوم.");
  }
  return 10n ** BigInt(exp);
}

const MAX_SAFE_MINOR = BigInt(Number.MAX_SAFE_INTEGER);

function checkedMinorNumber(value: bigint): number {
  if (value > MAX_SAFE_MINOR || value < -MAX_SAFE_MINOR) {
    throw new RangeError("المبلغ يتجاوز نطاق الدقة المالية المدعوم.");
  }
  return Number(value);
}

function checkedMajorNumber(value: bigint, decimals: number): number {
  const minor = checkedMinorNumber(value);
  const amount = minor / 10 ** decimals;
  if (!Number.isFinite(amount) || toMinorUnits(amount, decimals) !== minor) {
    throw new RangeError("لا يمكن تمثيل المبلغ بالدقة المالية المطلوبة.");
  }
  return amount;
}

/**
 * Converts a finite value into integer minor units (e.g. halalas/cents for decimals = 2)
 * using exact decimal parsing and Half-Up rounding.
 */
export function toMinorUnits(raw: number | string, decimals = DEFAULT_MONEY_DECIMALS): number {
  const parsed = requireExactDecimal(raw);
  const diff = decimals - parsed.scale;
  let scaled: bigint;
  if (diff >= 0) {
    scaled = parsed.value * pow10(diff);
  } else {
    scaled = divRoundHalfUp(parsed.value, pow10(-diff));
  }
  return checkedMinorNumber(scaled);
}

/**
 * Converts integer minor units back to a standard JS number with `decimals` places.
 */
export function fromMinorUnits(minorUnits: number, decimals = DEFAULT_MONEY_DECIMALS): number {
  if (!Number.isSafeInteger(minorUnits)) {
    throw new RangeError("المبلغ يتجاوز نطاق الدقة المالية المدعوم.");
  }
  return checkedMajorNumber(BigInt(minorUnits), decimals);
}

/**
 * Exact Half-Up decimal rounding (default 2 decimal places for currency).
 * Unlike Math.round(v * 100) / 100, roundMoney(1.005) === 1.01 accurately.
 */
export function roundMoney(value: number | string, decimals = DEFAULT_MONEY_DECIMALS): number {
  const parsed = requireExactDecimal(value);
  const diff = decimals - parsed.scale;
  let scaled: bigint;
  if (diff >= 0) {
    scaled = parsed.value * pow10(diff);
  } else {
    scaled = divRoundHalfUp(parsed.value, pow10(-diff));
  }
  return checkedMajorNumber(scaled, decimals);
}

export function addMoney(a: number, b: number, decimals = DEFAULT_MONEY_DECIMALS): number {
  return checkedMajorNumber(BigInt(toMinorUnits(a, decimals)) + BigInt(toMinorUnits(b, decimals)), decimals);
}

export function subMoney(a: number, b: number, decimals = DEFAULT_MONEY_DECIMALS): number {
  return checkedMajorNumber(BigInt(toMinorUnits(a, decimals)) - BigInt(toMinorUnits(b, decimals)), decimals);
}

export function sumMoney(values: readonly number[], decimals = DEFAULT_MONEY_DECIMALS): number {
  let acc = 0n;
  for (const v of values) {
    acc += BigInt(toMinorUnits(v, decimals));
  }
  return checkedMajorNumber(acc, decimals);
}

/**
 * Exact decimal multiplication rounded Half-Up to `decimals` places.
 */
export function mulMoney(a: number | string, b: number | string, decimals = DEFAULT_MONEY_DECIMALS): number {
  const pa = requireExactDecimal(a);
  const pb = requireExactDecimal(b);
  const product = pa.value * pb.value;
  const totalScale = pa.scale + pb.scale;
  const diff = decimals - totalScale;
  const scaled = diff >= 0 ? product * pow10(diff) : divRoundHalfUp(product, pow10(-diff));
  return checkedMajorNumber(scaled, decimals);
}

/**
 * Exact decimal division rounded Half-Up to `decimals` places.
 */
export function divMoney(
  numerator: number | string,
  denominator: number | string,
  decimals = DEFAULT_MONEY_DECIMALS,
): number {
  const pn = requireExactDecimal(numerator);
  const pd = requireExactDecimal(denominator);
  if (pd.value === 0n) throw new Error("القسمة على صفر غير مسموحة في العمليات المالية.");
  const scaleAdjust = decimals + pd.scale - pn.scale;
  let num = pn.value;
  let den = pd.value;
  if (scaleAdjust >= 0) {
    num *= pow10(scaleAdjust);
  } else {
    den *= pow10(-scaleAdjust);
  }
  const scaled = divRoundHalfUp(num, den);
  return checkedMajorNumber(scaled, decimals);
}

/**
 * Exact invoice line net total: max(0, roundMoney(qty * price) - roundMoney(discount)).
 */
export function computeExactLineNet(
  quantity: number | string,
  price: number | string,
  discount: number | string = 0,
  decimals = DEFAULT_MONEY_DECIMALS,
): number {
  const gross = mulMoney(quantity, price, decimals);
  const disc = Math.max(0, roundMoney(discount, decimals));
  const netMinor = BigInt(toMinorUnits(gross, decimals)) - BigInt(toMinorUnits(disc, decimals));
  return netMinor > 0n ? checkedMajorNumber(netMinor, decimals) : 0;
}

/**
 * Computes Weighted Average Cost (WAC) after an inbound stock addition (purchase / production).
 *
 * Formula: WAC = (max(0, currentQty) * currentAvgCost + addedQty * addedUnitCost) / (max(0, currentQty) + addedQty)
 */
export function computeWeightedAverageCost(
  currentQty: number,
  currentAvgCost: number,
  addedQty: number,
  addedUnitCost: number,
  decimals = DEFAULT_MONEY_DECIMALS,
): number {
  // Invalid operands are not missing inventory or zero-cost receipts.
  if (![currentQty, currentAvgCost, addedQty, addedUnitCost].every(Number.isFinite)) {
    throw new TypeError("مدخلات متوسط التكلفة يجب أن تكون أرقامًا منتهية وصالحة.");
  }
  if (currentAvgCost < 0 || addedUnitCost < 0 || addedQty < 0) {
    throw new RangeError("التكلفة والكمية الواردة لا يجوز أن تكون سالبة.");
  }
  const safeAddedQty = addedQty;
  const safeAddedCost = addedUnitCost;
  if (safeAddedQty === 0) return roundMoney(currentAvgCost, decimals);
  // Keep existing behavior for historically negative opening stock.
  const safeCurQty = Math.max(0, currentQty);
  const safeCurCost = currentAvgCost;

  if (safeCurQty === 0) {
    return roundMoney(safeAddedCost, decimals);
  }

  const pCurQty = parseExactDecimal(safeCurQty)!;
  const pCurCost = parseExactDecimal(safeCurCost)!;
  const pAddQty = parseExactDecimal(safeAddedQty)!;
  const pAddCost = parseExactDecimal(safeAddedCost)!;

  const val1Scale = pCurQty.scale + pCurCost.scale;
  const val2Scale = pAddQty.scale + pAddCost.scale;
  const maxValScale = Math.max(val1Scale, val2Scale);
  const totalValBig =
    pCurQty.value * pCurCost.value * pow10(maxValScale - val1Scale) +
    pAddQty.value * pAddCost.value * pow10(maxValScale - val2Scale);

  const maxQtyScale = Math.max(pCurQty.scale, pAddQty.scale);
  const totalQtyBig =
    pCurQty.value * pow10(maxQtyScale - pCurQty.scale) +
    pAddQty.value * pow10(maxQtyScale - pAddQty.scale);

  if (totalQtyBig <= 0n) {
    return roundMoney(safeAddedCost, decimals);
  }

  const scaleAdjust = decimals + maxQtyScale - maxValScale;
  let num = totalValBig;
  let den = totalQtyBig;
  if (scaleAdjust >= 0) {
    num *= pow10(scaleAdjust);
  } else {
    den *= pow10(-scaleAdjust);
  }
  const scaled = divRoundHalfUp(num, den);
  return checkedMajorNumber(scaled, decimals);
}

/**
 * Validates that a raw input is a valid finite number (rejects NaN, Infinity, non-numeric strings).
 */
export function isStrictlyFiniteNumeric(raw: unknown): boolean {
  return parseExactDecimal(raw) !== null;
}
