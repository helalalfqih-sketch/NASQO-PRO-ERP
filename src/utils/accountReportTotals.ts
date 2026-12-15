import { sumReportAmounts } from "../accounting.ts";
import type { ReportDocument } from "./reportDocument.ts";

type AccountReportRow = Pick<ReportDocument["rows"][number], "currency" | "cells">;

/** Shop and category exports share the same debit/credit columns. Their
 * signed balance is credit minus debit, independent of row display order. */
export function accountReportTotals(rows: readonly AccountReportRow[]): ReportDocument["totals"] {
  const groups = new Map<string, { debits: number[]; credits: number[] }>();
  for (const { currency, cells } of rows) {
    const debit = cells[3], credit = cells[4];
    if (typeof debit !== "number" || typeof credit !== "number") {
      throw new TypeError("تعذّر قراءة المدين والدائن في تقرير الحسابات.");
    }
    let group = groups.get(currency);
    if (!group) {
      group = { debits: [], credits: [] };
      groups.set(currency, group);
    }
    group.debits.push(debit);
    group.credits.push(credit);
  }
  return Array.from(groups, ([currency, group]) => {
    const debit = sumReportAmounts(group.debits);
    const credit = sumReportAmounts(group.credits);
    return { currency, debit, credit, balance: sumReportAmounts([credit, -debit]) };
  });
}
