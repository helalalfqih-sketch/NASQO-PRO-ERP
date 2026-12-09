/** Verify JSON numbers against the original parser-delimited decimal tokens.
 * The native JSON parser handles the full grammar. Only number tokens are
 * examined here; strings and the structure of the document are unchanged.
 */
export class FinancialJsonPrecisionError extends Error {
  readonly status = 400;
  constructor() {
    super('قيمة رقمية في الطلب لا يمكن تمثيلها بالدقة المطلوبة؛ أرسل قيمة صالحة دون فقدان الدقة.');
    this.name = 'FinancialJsonPrecisionError';
  }
}

type JsonSourceContext = { source?: string };

/** Exact decimal identity: sign, significant digits and base-10 exponent.
 * No Number conversion of the coefficient, rounding, or exponent expansion.
 * This operates only on an already delimited JSON number, not arbitrary JSON.
 */
function decimalIdentity(token: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(token);
  if (!match) throw new FinancialJsonPrecisionError();
  const fraction = match[3] ?? '';
  const exponent = Number(match[4] ?? 0);
  if (!Number.isSafeInteger(exponent)) throw new FinancialJsonPrecisionError();
  const digits = (match[2] + fraction).replace(/^0+/, '');
  if (!digits) return '0';
  const significant = digits.replace(/0+$/, '');
  const power = exponent - fraction.length + digits.length - significant.length;
  if (!Number.isSafeInteger(power)) throw new FinancialJsonPrecisionError();
  return `${match[1]}${significant}e${power}`;
}

export function validateJsonNumberToken(value: number, source: string | undefined): number {
  // Do not fall back to validating a rounded Number on an unsupported runtime.
  // Field-specific monetary precision and range checks still run downstream.
  if (!Number.isFinite(value) || typeof source !== 'string') throw new FinancialJsonPrecisionError();
  const canonical = String(value);
  if (source !== canonical && decimalIdentity(source) !== decimalIdentity(canonical)) {
    throw new FinancialJsonPrecisionError();
  }
  return value;
}

/** Express/body-parser forwards this reviver to JSON.parse (Node 22+/24). */
export function financialJsonReviver(_key: string, value: unknown, context?: JsonSourceContext): unknown {
  return typeof value === 'number' ? validateJsonNumberToken(value, context?.source) : value;
}

/** For chunked JSON restores whose bytes are decoded outside express.json(). */
export function parseFinancialJson(text: string): unknown {
  return JSON.parse(text, financialJsonReviver);
}
