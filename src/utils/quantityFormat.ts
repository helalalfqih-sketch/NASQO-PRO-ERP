// Native quantities support thousandths. Web documents can also carry a fourth
// digit. Keep these values distinct from the two decimal places used for money.
const fractionDigits = 4;
const scale = 10 ** fractionDigits;
const formatter = new Intl.NumberFormat("en-US", { maximumFractionDigits: fractionDigits });

export function formatQuantity(value: number): string {
  return formatter.format(Number.isFinite(value) ? value : 0);
}

/** Normalize floating-point noise in read-only movement summaries. */
export function roundDisplayQuantity(value: number): number {
  return Number.isFinite(value) ? Math.round(value * scale) / scale : 0;
}
