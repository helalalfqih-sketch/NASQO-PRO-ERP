import { hybridBridge } from "./bridge";

export interface PrinterProfile {
  id: string;
  name: string;
  transport: string;
  address: string;
  port: number;
  path: string;
  protocol: string;
  paper: string;
  widthMm: number;
  heightMm: number;
  dpi: number;
  dots: number;
  header: string;
  footer: string;
  logo: boolean;
  code: string;
  branchId: string;
  bleProfile?: string;
  sdkId?: string;
  cutMode?: "auto" | "manual";
  density?: number;
  fontScale?: number;
  feedLines?: number;
  compatibilityMode?: boolean;
  cashDrawer?: boolean;
  calibrated?: boolean;
}

export interface PrintState {
  profiles: PrinterProfile[];
  routes: { branchId: string; kind: string; id: string; automatic: boolean }[];
  jobs: {
    id: string; name: string; kind: string; state: string; error: string;
    attempts: number; canRetry?: boolean; created: number; hasFile: boolean;
  }[];
  devices?: {name: string; transport: string; address: string; port?: number; path?: string; bleProfile?: string; hint?: string}[];
  preview?: string;
  pages?: number;
  duplicate?: boolean;
}

export const canManagePrinters = () =>
  import.meta.env?.VITE_NASQO_HYBRID === "1" && hybridBridge.hasNativeTransport();

export async function printer(command: string, data: Record<string,unknown> = {}): Promise<PrintState> {
  if (!canManagePrinters()) throw new Error("خدمة الطباعة المحلية غير متاحة.");
  return hybridBridge.invoke<"printerAction",PrintState>("printerAction",
    { workspaceId: "local-erp-workspace", command, data }, { timeoutMs: 120_000 });
}

export async function queuePrint(command: "document" | "label", id: string, notify: (s: string) => void) {
  try {
    const result = await printer(command, { id });
    notify(result.duplicate
      ? "المستند موجود في سجل الطباعة. اختر إعادة الطباعة لنسخة إضافية."
      : "أُضيف المستند إلى قائمة الطباعة. تابع حالته في إعدادات الطباعة.");
  } catch (error) {
    notify(error instanceof Error ? error.message : "تعذر تأكيد الطلب. راجع سجل الطباعة قبل المحاولة.");
  }
}
