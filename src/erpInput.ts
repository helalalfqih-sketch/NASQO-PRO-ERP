import { formNumber } from './utils/financialInput.ts';
import { parseFinancialNumber } from './utils/moneyMath.ts';

/** Strict editor conversion. Keep partially typed decimals in the form. */
export function parseErpNumber(value: unknown, label: string): number {
  try {
    return parseFinancialNumber(value);
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) {
      throw new Error(`أدخل رقمًا صالحًا وقابلًا للتمثيل بدقة في «${label}».`);
    }
    throw error;
  }
}

/** A zero tax rate is explicit. A missing or invalid draft disables quoting and saving. */
export function vatPercent(raw: string): number | null {
  // The configuration accepts historical rates with more precision than invoice tax money.
  if (/[.٫]$/.test(raw.trim())) return null;
  const value = formNumber(raw);
  return value !== null && value >= 0 && value <= 100 ? value : null;
}
