import { computeExactLineNet, mulMoney, parseFinancialNumber, roundMoney } from "./moneyMath.ts";

/** Keep an incomplete/invalid draft distinct from a legitimate zero. */
export function formNumber(raw: string, decimals?: number): number | null {
  if (!raw.trim()) return null;
  try {
    const value = parseFinancialNumber(raw);
    if (decimals !== undefined && roundMoney(value, decimals) !== value) return null;
    return value;
  } catch (error) {
    if (error instanceof RangeError || error instanceof TypeError) return null;
    throw error;
  }
}

export function exchangeQuote(amount: string, rate: string) {
  const source = formNumber(amount, 2);
  const fx = formNumber(rate);
  if (source === null || source <= 0 || fx === null || fx < 0.0001) return null;
  try {
    const converted = mulMoney(source, fx);
    return converted > 0 ? { source, rate: fx, converted } : null;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

export function invoiceOperands(row: { quantity: string; price: string; discount?: string }, local: boolean) {
  const quantity = formNumber(row.quantity, local ? 3 : 4);
  const price = formNumber(row.price, local ? 2 : 4);
  const discount = row.discount?.trim() ? formNumber(row.discount, 2) : 0;
  if (quantity === null || quantity <= 0 || price === null || price < 0 ||
      discount === null || discount < 0) return null;
  try {
    if (discount > mulMoney(quantity, price)) return null;
    return { quantity, price, discount, total: computeExactLineNet(quantity, price, discount) };
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}
