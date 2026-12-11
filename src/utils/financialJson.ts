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

/** Parse and inspect every number token in syntax-validated JSON. The scanner
 * skips strings (including escaped quotes) and does not require the optional
 * JSON.parse reviver context.source API, so older WebViews remain supported.
 */
export function parseFinancialJsonPortable(text: string): unknown {
  const parsed: unknown = JSON.parse(text);
  const numberToken = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  for (let index = 0; index < text.length;) {
    const ch = text[index];
    if (ch === '"') {
      // JSON.parse has already verified the string grammar and closing quote.
      index++;
      while (index < text.length) {
        const next = text[index++];
        if (next === '\\') index++;
        else if (next === '"') break;
      }
    } else if (ch === '-' || (ch >= '0' && ch <= '9')) {
      numberToken.lastIndex = index;
      const match = numberToken.exec(text);
      if (!match) throw new FinancialJsonPrecisionError();
      validateJsonNumberToken(Number(match[0]), match[0]);
      index = numberToken.lastIndex;
    } else {
      index++;
    }
  }
  return parsed;
}

/** JSON.stringify otherwise silently encodes NaN and Infinity as null. */
export function stringifyFinancialJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item === 'number' && !Number.isFinite(item)) throw new FinancialJsonPrecisionError();
    return item;
  });
}

/** A decoded object has no raw decimal tokens; check at least its actual numbers. */
export function hasFiniteJsonNumbers(value: unknown): boolean {
  const pending: unknown[] = [value];
  const seen = new WeakSet<object>();
  while (pending.length) {
    const item = pending.pop();
    if (typeof item === 'number' && !Number.isFinite(item)) return false;
    if (item !== null && typeof item === 'object' && !seen.has(item)) {
      seen.add(item);
      for (const child of Object.values(item)) pending.push(child);
    }
  }
  return true;
}
