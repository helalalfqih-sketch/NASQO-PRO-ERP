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
