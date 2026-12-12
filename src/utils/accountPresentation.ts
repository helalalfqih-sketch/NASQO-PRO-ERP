import { formatAmount } from "../accounting";
import type { AccountCategory, AccountRecord } from "../types";
import type { ExtendedAppSettings } from "./appSettings";

export function buildAccountBalanceMessage(
  account: AccountRecord,
  balance: number,
  tone: "credit" | "debit" | "neutral",
  companyName?: string,
  ext?: ExtendedAppSettings,
): string {
  const creditLabel = ext?.creditBalanceLabel?.trim() || "له";
  const debitLabel = ext?.debitBalanceLabel?.trim() || "عليه";
  const directionLabel = tone === "credit" ? creditLabel : tone === "debit" ? debitLabel : "متزن";
  const formattedAbs = ext?.useTwoDecimals
    ? `${formatAmount(Math.abs(balance))}.00`
    : formatAmount(Math.abs(balance));
  const signedText = `${formattedAbs}${tone === "credit" ? "-" : ""}`;
  const intro = ext?.messageIntro?.trim() ? `${ext.messageIntro.trim()}\n` : "";
  const outro = ext?.messageOutro?.trim() ? `\n${ext.messageOutro.trim()}` : "";
  return `${intro}السلام عليكم ${account.name}، تحية طيبة من ${companyName || "نسقو برو"}. صافي الرصيد الحالي: ${signedText} ${account.currency} (${directionLabel}).${outro}`;
}

export function categoryTitle(category: AccountCategory): string {
  const map: Record<AccountCategory, string> = {
    purchases: "المشتريات",
    sales: "المبيعات",
    clients: "العملاء",
    employees: "الموظفين",
    transfers: "الحوالات",
    shop: "المحل",
  };
  return map[category];
}
