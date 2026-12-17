import { hybridBridge } from "./bridge";

export function usesNativeDocumentOutput(): boolean {
  return import.meta.env?.VITE_NASQO_HYBRID === "1" ||
    (typeof window !== "undefined" && Boolean(window.__nasqoHybridReady));
}

const workspaceId = "local-erp-workspace";
const MAX_BYTES = 16 * 1024 * 1024;
const CHUNK = 192 * 1024;
function encodeChunk(bytes: Uint8Array): string {
  let raw = "";
  for (let i = 0; i < bytes.length; i++) raw += String.fromCharCode(bytes[i]);
  return btoa(raw);
}

type DocumentMime = "application/pdf" | "image/png" | "text/csv" | "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export function outputNativeDocument(bytes: Uint8Array, filename: string, mimeType: DocumentMime, mode?: "save"|"share"): Promise<boolean>;
export function outputNativeDocument(bytes: Uint8Array, filename: string, mimeType: DocumentMime, mode: "save"|"share"|"print"): Promise<boolean|"queued"|"duplicate">;
export async function outputNativeDocument(
  bytes: Uint8Array, filename: string, mimeType: "application/pdf" | "image/png" | "text/csv" | "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  mode: "save" | "share" | "print" = "save",
): Promise<boolean|"queued"|"duplicate"> {
  if (!usesNativeDocumentOutput() || !hybridBridge.hasNativeTransport()) throw new Error("خدمة الملفات المحلية غير متاحة");
  if (bytes.byteLength < 1 || bytes.byteLength > MAX_BYTES) throw new Error("حجم المستند خارج الحد المدعوم (16 MB)");
  const name = filename.replace(/[\\/\x00-\x1f\x7f]/g, "_").slice(0,120);
  const {exportId} = await hybridBridge.invoke<"beginDocumentExport",{exportId:string}>("beginDocumentExport",
    {workspaceId,fileName:name,mimeType,sizeBytes:bytes.byteLength,mode});
  let finished = false;
  try {
    for (let offset=0;offset<bytes.length;offset+=CHUNK) {
      const part=bytes.subarray(offset,offset+CHUNK);
      const result=await hybridBridge.invoke<"appendDocumentExport",{received:number}>("appendDocumentExport",
        {workspaceId,exportId,offset,base64:encodeChunk(part)});
      if(result.received!==offset+part.length)throw new Error("تعذر التحقق من نقل المستند");
    }
    const result=await hybridBridge.invoke<"finishDocumentExport",{completed:boolean;mode:string;printState?:string}>("finishDocumentExport",
      {workspaceId,exportId},{timeoutMs:300_000});
    finished=true;
    if(mode==="print" && result.completed===true && result.mode===mode &&
       (result.printState==="queued" || result.printState==="duplicate")) return result.printState;
    return result.completed===true&&result.mode===mode;
  } finally {
    if(!finished)await hybridBridge.invoke("abortDocumentExport",{workspaceId,exportId}).catch(()=>{});
  }
}

export async function shareNativeText(title:string,text:string,phone?:string):Promise<{opened:boolean;targeted:boolean}>{
  if(!hybridBridge.hasNativeTransport())throw new Error("خدمة المشاركة المحلية غير متاحة");
  return hybridBridge.invoke("shareText",{workspaceId,title,text,...(phone&&/^[0-9]{7,15}$/.test(phone)?{phone}:{})});
}

export interface NativeWhatsAppShareContext {
  companyName: string;
  account: {
    id: string;
    name: string;
    phone: string;
    category: string;
    currency: string;
  };
  currency: string;
  openingBalanceMinor: number;
  previousBalanceMinor: number;
  transactionAmountMinor: number;
  transactionDeltaMinor: number;
  postTransactionBalanceMinor: number;
  currentBalanceMinor: number;
  totalDebitMinor: number;
  totalCreditMinor: number;
  isHistorical: boolean;
  entry?: Record<string, unknown>;
  lines?: Array<Record<string, unknown>>;
  statementRows?: Array<{
    id: string;
    entryNumber: number;
    entryDate: string;
    typeLabel: string;
    details: string;
    debitMinor: number;
    creditMinor: number;
    balanceAfterMinor: number;
  }>;
}

export async function fetchNativeWhatsAppShareContext(params: {
  accountId: string;
  entryId?: string;
  currency?: string;
}): Promise<NativeWhatsAppShareContext> {
  if (!usesNativeDocumentOutput() || !hybridBridge.hasNativeTransport()) {
    throw new Error("خدمة قراءة الأرصدة المحلية غير متاحة");
  }
  return hybridBridge.invoke<"getWhatsAppShareContext", NativeWhatsAppShareContext>(
    "getWhatsAppShareContext",
    {
      workspaceId,
      accountId: params.accountId,
      ...(params.entryId ? { entryId: params.entryId } : {}),
      ...(params.currency ? { currency: params.currency } : {}),
    },
  );
}

/**
 * V23.4 Streams a high-resolution PNG document + authoritative Arabic caption
 * directly to native Android WhatsApp (ACTION_SEND image/png + EXTRA_TEXT + jid).
 */
export async function shareNativeWhatsAppDocument(
  bytes: Uint8Array,
  filename: string,
  caption: string,
  phone?: string,
): Promise<boolean> {
  if (!usesNativeDocumentOutput() || !hybridBridge.hasNativeTransport()) {
    throw new Error("خدمة مشاركة واتساب المحلية غير متاحة");
  }
  if (bytes.byteLength < 1 || bytes.byteLength > MAX_BYTES) {
    throw new Error("حجم المستند خارج الحد المدعوم (16 MB)");
  }
  const safeBase = filename.replace(/[\\/\x00-\x1f\x7f]/g, "_").slice(0, 116);
  const name = safeBase.toLowerCase().endsWith(".png") ? safeBase : `${safeBase}.png`;
  const cleanPhone = phone && /^[0-9]{7,15}$/.test(phone) ? phone : undefined;
  const { exportId } = await hybridBridge.invoke<"beginDocumentExport", { exportId: string }>(
    "beginDocumentExport",
    {
      workspaceId,
      fileName: name,
      mimeType: "image/png",
      sizeBytes: bytes.byteLength,
      mode: "whatsapp",
      caption: caption.slice(0, 12000),
      ...(cleanPhone ? { phone: cleanPhone } : {}),
    },
  );
  let finished = false;
  try {
    for (let offset = 0; offset < bytes.length; offset += CHUNK) {
      const part = bytes.subarray(offset, offset + CHUNK);
      const result = await hybridBridge.invoke<"appendDocumentExport", { received: number }>(
        "appendDocumentExport",
        { workspaceId, exportId, offset, base64: encodeChunk(part) },
      );
      if (result.received !== offset + part.length) {
        throw new Error("تعذر التحقق من نقل صورة المستند");
      }
    }
    const result = await hybridBridge.invoke<"finishDocumentExport", { completed: boolean; mode: string }>(
      "finishDocumentExport",
      { workspaceId, exportId },
      { timeoutMs: 120_000 },
    );
    finished = true;
    return result.completed === true && result.mode === "whatsapp";
  } finally {
    if (!finished) {
      await hybridBridge.invoke("abortDocumentExport", { workspaceId, exportId }).catch(() => {});
    }
  }
}
