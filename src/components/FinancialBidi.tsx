import type { ReactNode } from "react";

/** Display-only bidi isolation. Does not parse, round, trim or rewrite source text.
 * Keep stored amounts, document numbers and copy/selection values unchanged. */
export type FinancialBidiKind = "identifier" | "document" | "amount" | "currency" | "text";

type Props = {
  kind: FinancialBidiKind;
  value: string | number | null | undefined;
  fallback?: ReactNode;
  className?: string;
};

export function FinancialBidi({ kind, value, fallback = "—", className }: Props) {
  if (value === null || value === undefined || value === "") {
    return <span className={className}>{fallback}</span>;
  }
  // Unknown source language/currency must determine its own direction; ISO,
  // decimal and document identities stay in their original left-to-right order.
  const dir = kind === "text" || kind === "currency" ? "auto" : "ltr";
  return <bdi className={className} data-financial-bidi={kind} dir={dir}>{String(value)}</bdi>;
}
