import { validateJsonNumberToken } from "../src/utils/financialJson.ts";
export { FinancialJsonPrecisionError, validateJsonNumberToken } from "../src/utils/financialJson.ts";

type JsonSourceContext = { source?: string };

/** Express/body-parser forwards this reviver to JSON.parse (Node 22+/24). */
export function financialJsonReviver(_key: string, value: unknown, context?: JsonSourceContext): unknown {
  return typeof value === 'number' ? validateJsonNumberToken(value, context?.source) : value;
}

/** For chunked JSON restores whose bytes are decoded outside express.json(). */
export function parseFinancialJson(text: string): unknown {
  return JSON.parse(text, financialJsonReviver);
}
