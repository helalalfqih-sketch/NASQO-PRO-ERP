import { buildWhatsAppMessageUrl, formatAmount } from "../accounting.ts";
import type { AccountRecord, InvoiceLineInput, LedgerEntryRecord } from "../types.ts";
import { triggerHaptic } from "./haptics.ts";

export interface BalanceDirectionInfo {
  label: "لكم" | "عليكم" | "متزن";
  tone: "credit" | "debit" | "neutral";
}

export type WhatsAppActionMode =
  | "save-and-share"
  | "share-persisted-only"
  | "save-metadata-then-share"
  | "block-unsaved-immutable";

/**
 * V23.4 Read-only vs save-once WhatsApp action policy:
 * - New documents: validate & save once before sharing.
 * - Existing unchanged/posted/imported documents: display "إرسال واتساب" and share persisted record directly with ZERO DB writes/reposting.
 * - Modified existing documents: preserve authorized metadata-only or draft save, and NEVER silently share unsaved modifications on immutable documents.
 */
export function resolveWhatsAppActionPolicy(params: {
  hasEditingEntry: boolean;
  dirty: boolean;
  metadataOnly: boolean;
  isImmutablePostedOrImported: boolean;
  hybridLocal: boolean;
}): { mode: WhatsAppActionMode; label: string } {
  if (!params.hasEditingEntry) {
    return {
      mode: "save-and-share",
      label: params.hybridLocal ? "حفظ وفتح واتساب" : "حفظ وإرسال واتس",
    };
  }
  if (!params.dirty) {
    return {
      mode: "share-persisted-only",
      label: "إرسال واتساب",
    };
  }
  if (params.metadataOnly) {
    return {
      mode: "save-metadata-then-share",
      label: "حفظ البيان وواتساب",
    };
  }
  if (params.isImmutablePostedOrImported) {
    return {
      mode: "block-unsaved-immutable",
      label: "إرسال واتساب",
    };
  }
  return {
    mode: "save-and-share",
    label: params.hybridLocal ? "حفظ التعديل وواتساب" : "حفظ وإرسال واتس",
  };
}

/**
 * NASQO authoritative balance direction convention:
 * signedMinor = creditMinor - debitMinor
 *   > 0 => credit => "لكم"
 *   < 0 => debit  => "عليكم"
 *   = 0 => neutral => "متزن"
 */
export function formatBalanceDirection(signedMinor: number): BalanceDirectionInfo {
  if (signedMinor > 0) return { label: "لكم", tone: "credit" };
  if (signedMinor < 0) return { label: "عليكم", tone: "debit" };
  return { label: "متزن", tone: "neutral" };
}

export function formatMinorAmount(minor: number): string {
  return formatAmount(Math.abs(minor) / 100);
}

export function formatMinorBalance(signedMinor: number, currency: string): string {
  const dir = formatBalanceDirection(signedMinor);
  return `${formatMinorAmount(signedMinor)} ${currency} (${dir.label})`;
}

export interface WhatsAppDocumentCaptionInput {
  companyName: string;
  accountName: string;
  documentType: string;
  entryNumber: number;
  documentNumber?: string;
  entryDate: string;
  amountMinor: number;
  currency: string;
  previousBalanceMinor: number;
  postTransactionBalanceMinor: number;
  currentBalanceMinor: number;
  isHistorical: boolean;
}

/**
 * V23.4 Authoritative Arabic accounting caption for financial documents
 * (sales/purchase invoices, receipt/payment vouchers, sales/purchase returns).
 * Explicitly distinguishes historical post-transaction balance from current balance.
 */
export function buildDocumentWhatsAppCaption(input: WhatsAppDocumentCaptionInput): string {
  const company = input.companyName.trim() || "نسقو برو";
  const docNumExtra =
    input.documentNumber &&
    input.documentNumber.trim() !== "" &&
    input.documentNumber.trim() !== String(input.entryNumber) &&
    input.documentNumber.trim() !== `#${input.entryNumber}`
      ? ` (مرجع: ${input.documentNumber.trim()})`
      : "";

  const lines: string[] = [
    `*${company}*`,
    `${input.documentType} رقم #${input.entryNumber}${docNumExtra}`,
    `التاريخ: ${input.entryDate}`,
    `العميل / المورد: ${input.accountName}`,
    `مبلغ العملية: ${formatMinorAmount(input.amountMinor)} ${input.currency}`,
    `الرصيد السابق: ${formatMinorBalance(input.previousBalanceMinor, input.currency)}`,
  ];

  if (input.isHistorical) {
    lines.push(
      `الرصيد بعد هذه العملية (تاريخي): ${formatMinorBalance(input.postTransactionBalanceMinor, input.currency)}`,
    );
    lines.push(
      `الرصيد الحالي للحساب: ${formatMinorBalance(input.currentBalanceMinor, input.currency)}`,
    );
  } else {
    lines.push(
      `الرصيد بعد العملية (الحالي): ${formatMinorBalance(input.postTransactionBalanceMinor, input.currency)}`,
    );
  }

  return lines.join("\n");
}

export interface WhatsAppStatementRow {
  entryNumber: number;
  entryDate: string;
  typeLabel: string;
  details: string;
  debitMinor: number;
  creditMinor: number;
  balanceAfterMinor: number;
}

export interface WhatsAppStatementCaptionInput {
  companyName: string;
  accountName: string;
  statementDate: string;
  currency: string;
  openingBalanceMinor: number;
  totalDebitMinor: number;
  totalCreditMinor: number;
  currentBalanceMinor: number;
  balanceGreeting?: string;
}

export function buildAccountStatementWhatsAppCaption(
  input: WhatsAppStatementCaptionInput,
): string {
  const company = input.companyName.trim() || "نسقو برو";
  const greeting = input.balanceGreeting?.trim();
  return [
    `*${company}*`,
    `كشف حساب: ${input.accountName}`,
    `التاريخ: ${input.statementDate}`,
    `العملة: ${input.currency}`,
    `إجمالي المدين (عليكم): ${formatMinorAmount(input.totalDebitMinor)} ${input.currency}`,
    `إجمالي الدائن (لكم): ${formatMinorAmount(input.totalCreditMinor)} ${input.currency}`,
    `الرصيد الحالي للحساب: ${formatMinorBalance(input.currentBalanceMinor, input.currency)}`,
    ...(greeting ? ["──────────────", greeting] : []),
  ].join("\n");
}

export interface AuthoritativeBalanceBreakdown {
  openingBalanceMinor: number;
  previousBalanceMinor: number;
  transactionDeltaMinor: number;
  postTransactionBalanceMinor: number;
  currentBalanceMinor: number;
  totalDebitMinor: number;
  totalCreditMinor: number;
  isHistorical: boolean;
  statementRows: WhatsAppStatementRow[];
}

/**
 * Deterministic exact minor-unit balance computation matching SQLite's
 * `readWhatsAppShareContext` for non-native/web environments and tests.
 */
export function computeWebAuthoritativeBalances(
  account: Pick<AccountRecord, "id" | "currency" | "openingBalance" | "openingDirection" | "isCashAccount">,
  ledger: readonly LedgerEntryRecord[],
  targetEntry?: LedgerEntryRecord | null,
  currencyOverride?: string,
): AuthoritativeBalanceBreakdown {
  const currency = (targetEntry?.currency || currencyOverride || account.currency || "ريال").trim();
  let openingSignedMinor = 0;
  if (account.openingBalance > 0 && (!account.currency || account.currency.trim() === currency)) {
    const openMinor = Math.round(account.openingBalance * 100);
    openingSignedMinor = account.openingDirection === "credit" ? openMinor : -openMinor;
  }

  const relevant = ledger
    .filter(
      (e) =>
        !e.deleted &&
        e.postingStatus !== "draft" &&
        e.kind !== "quote" &&
        e.kind !== "order" &&
        (e.accountId === account.id || e.counterpartAccountId === account.id) &&
        (e.currency?.trim() || "") === currency,
    )
    .sort((a, b) => {
      const dc = (a.entryDate || "").localeCompare(b.entryDate || "");
      if (dc !== 0) return dc;
      const nc = (a.entryNumber || 0) - (b.entryNumber || 0);
      if (nc !== 0) return nc;
      return a.id.localeCompare(b.id);
    });

  let previousBalanceMinor = openingSignedMinor;
  let targetDeltaMinor = 0;
  let laterDeltaMinor = 0;
  let hasLaterEntries = false;
  let totalDebitMinor = openingSignedMinor < 0 ? -openingSignedMinor : 0;
  let totalCreditMinor = openingSignedMinor > 0 ? openingSignedMinor : 0;
  let runningMinor = openingSignedMinor;
  const statementRows: WhatsAppStatementRow[] = [];

  for (const r of relevant) {
    let debitMinor = 0;
    let creditMinor = 0;
    if (r.journalLines?.length) {
      for (const jl of r.journalLines) {
        if (jl.accountId === account.id) {
          debitMinor += jl.debitMinor;
          creditMinor += jl.creditMinor;
        }
      }
    } else {
      const amtMinor = Math.round((r.amount || 0) * 100);
      const isPrimary = r.accountId === account.id;
      const isCounterpart = r.counterpartAccountId === account.id;
      const washCash = Boolean((account.isCashAccount && r.payment === "cash") || r.settledOnReceipt);
      if (isPrimary) {
        if (washCash) {
          debitMinor = amtMinor;
          creditMinor = amtMinor;
        } else if (r.direction === "credit") {
          creditMinor = amtMinor;
        } else {
          debitMinor = amtMinor;
        }
      } else if (isCounterpart) {
        if (r.direction === "credit") {
          debitMinor = amtMinor;
        } else {
          creditMinor = amtMinor;
        }
      }
    }

    const deltaMinor = creditMinor - debitMinor;
    totalDebitMinor += debitMinor;
    totalCreditMinor += creditMinor;
    runningMinor += deltaMinor;

    if (targetEntry) {
      if (r.id === targetEntry.id) {
        targetDeltaMinor = deltaMinor;
      } else {
        const dc = (r.entryDate || "").localeCompare(targetEntry.entryDate || "");
        const cmp =
          dc !== 0
            ? dc
            : (r.entryNumber || 0) !== (targetEntry.entryNumber || 0)
              ? (r.entryNumber || 0) - (targetEntry.entryNumber || 0)
              : r.id.localeCompare(targetEntry.id);
        if (cmp < 0) {
          previousBalanceMinor += deltaMinor;
        } else {
          laterDeltaMinor += deltaMinor;
          hasLaterEntries = true;
        }
      }
    } else {
      statementRows.push({
        entryNumber: r.entryNumber,
        entryDate: r.entryDate,
        typeLabel: r.typeLabel,
        details: r.details,
        debitMinor,
        creditMinor,
        balanceAfterMinor: runningMinor,
      });
    }
  }

  const postTransactionBalanceMinor = targetEntry
    ? previousBalanceMinor + targetDeltaMinor
    : runningMinor;
  const currentBalanceMinor = targetEntry
    ? postTransactionBalanceMinor + laterDeltaMinor
    : runningMinor;
  const isHistorical = Boolean(
    targetEntry && (hasLaterEntries || currentBalanceMinor !== postTransactionBalanceMinor),
  );

  return {
    openingBalanceMinor: openingSignedMinor,
    previousBalanceMinor,
    transactionDeltaMinor: targetDeltaMinor,
    postTransactionBalanceMinor,
    currentBalanceMinor,
    totalDebitMinor,
    totalCreditMinor,
    isHistorical,
    statementRows: statementRows.slice(-25),
  };
}

const MAX_STATEMENT_PNG_CACHE = 3;
const statementPngCache = new Map<string, { bytes: Uint8Array; filename: string }>();

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(",")[1] ?? "";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Renders a high-resolution (1240x1754) Arabic RTL Account Statement PNG
 * matching the original NASQO document template (never a UI screenshot).
 */
export async function renderAccountStatementPngBytes(input: {
  companyName: string;
  accountName: string;
  statementDate: string;
  currency: string;
  openingBalanceMinor: number;
  totalDebitMinor: number;
  totalCreditMinor: number;
  currentBalanceMinor: number;
  rows: readonly WhatsAppStatementRow[];
}): Promise<{ bytes: Uint8Array; filename: string }> {
  const cacheKey = JSON.stringify([
    input.companyName,
    input.accountName,
    input.statementDate,
    input.currency,
    input.openingBalanceMinor,
    input.totalDebitMinor,
    input.totalCreditMinor,
    input.currentBalanceMinor,
    input.rows,
  ]);
  const cached = statementPngCache.get(cacheKey);
  if (cached) {
    statementPngCache.delete(cacheKey);
    statementPngCache.set(cacheKey, cached);
    return { bytes: new Uint8Array(cached.bytes), filename: cached.filename };
  }

  const width = 1240;
  const displayRows = input.rows.slice(-20);
  const height = Math.max(1754, 620 + displayRows.length * 48);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("تعذر تجهيز صورة كشف الحساب");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);

  // Header band matching original NASQO A4 document template
  ctx.fillStyle = "#0b5ca8";
  ctx.fillRect(0, 0, width, 156);
  ctx.direction = "rtl";
  ctx.textAlign = "right";
  ctx.fillStyle = "#ffffff";
  ctx.font = 'bold 38px "Segoe UI", Tahoma, Arial, sans-serif';
  ctx.fillText(input.companyName || "نسقو برو", width - 64, 68);
  ctx.font = 'bold 24px "Segoe UI", Tahoma, Arial, sans-serif';
  ctx.fillStyle = "#dbeafe";
  ctx.fillText(`كشف حساب: ${input.accountName}`, width - 64, 118);

  ctx.textAlign = "left";
  ctx.font = '20px "Segoe UI", Tahoma, Arial, sans-serif';
  ctx.fillStyle = "#ffffff";
  ctx.fillText(`التاريخ: ${input.statementDate}`, 64, 72);
  ctx.fillText(`العملة: ${input.currency}`, 64, 116);

  // Summary strip
  const boxY = 190;
  const boxW = (width - 128 - 32) / 3;
  const cards = [
    { label: "إجمالي المدين (عليكم)", value: `${formatMinorAmount(input.totalDebitMinor)} ${input.currency}` },
    { label: "إجمالي الدائن (لكم)", value: `${formatMinorAmount(input.totalCreditMinor)} ${input.currency}` },
    { label: "الرصيد الحالي للحساب", value: formatMinorBalance(input.currentBalanceMinor, input.currency) },
  ];
  cards.forEach((c, idx) => {
    const x = width - 64 - boxW * (idx + 1) - 16 * idx;
    ctx.fillStyle = idx === 2 ? "#eef6ff" : "#f8fafc";
    ctx.strokeStyle = idx === 2 ? "#0b5ca8" : "#cbd5e1";
    ctx.lineWidth = 2;
    ctx.fillRect(x, boxY, boxW, 116);
    ctx.strokeRect(x, boxY, boxW, 116);
    ctx.textAlign = "right";
    ctx.fillStyle = "#475569";
    ctx.font = '600 18px "Segoe UI", Tahoma, Arial, sans-serif';
    ctx.fillText(c.label, x + boxW - 20, boxY + 40);
    ctx.fillStyle = idx === 2 ? "#0b5ca8" : "#0f172a";
    ctx.font = 'bold 24px "Segoe UI", Tahoma, Arial, sans-serif';
    ctx.fillText(c.value.slice(0, 30), x + boxW - 20, boxY + 86);
  });

  // Table header
  let y = 344;
  ctx.fillStyle = "#0b5ca8";
  ctx.fillRect(64, y, width - 128, 48);
  ctx.fillStyle = "#ffffff";
  ctx.font = 'bold 19px "Segoe UI", Tahoma, Arial, sans-serif';
  ctx.textAlign = "right";
  ctx.fillText("التاريخ", width - 84, y + 31);
  ctx.fillText("المستند / البيان", width - 250, y + 31);
  ctx.fillText("مدين", width - 680, y + 31);
  ctx.fillText("دائن", width - 840, y + 31);
  ctx.textAlign = "left";
  ctx.fillText("الرصيد", 84, y + 31);
  y += 48;

  // Opening balance row
  ctx.fillStyle = "#f1f5f9";
  ctx.fillRect(64, y, width - 128, 44);
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 1;
  ctx.strokeRect(64, y, width - 128, 44);
  ctx.textAlign = "right";
  ctx.fillStyle = "#334155";
  ctx.font = 'bold 18px "Segoe UI", Tahoma, Arial, sans-serif';
  ctx.fillText("الرصيد الافتتاحي", width - 84, y + 29);
  ctx.textAlign = "left";
  ctx.fillText(formatMinorBalance(input.openingBalanceMinor, input.currency), 84, y + 29);
  y += 44;

  displayRows.forEach((row, idx) => {
    ctx.fillStyle = idx % 2 === 0 ? "#ffffff" : "#f8fafc";
    ctx.fillRect(64, y, width - 128, 46);
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 1;
    ctx.strokeRect(64, y, width - 128, 46);
    ctx.textAlign = "right";
    ctx.fillStyle = "#475569";
    ctx.font = '17px "Segoe UI", Tahoma, Arial, sans-serif';
    ctx.fillText(row.entryDate.slice(0, 10), width - 84, y + 30);
    ctx.fillStyle = "#0f172a";
    ctx.font = '600 18px "Segoe UI", Tahoma, Arial, sans-serif';
    const desc = `${row.typeLabel} #${row.entryNumber}${row.details ? ` · ${row.details}` : ""}`;
    ctx.fillText(desc.slice(0, 34), width - 250, y + 30);
    ctx.fillStyle = "#b91c1c";
    ctx.fillText(row.debitMinor > 0 ? formatMinorAmount(row.debitMinor) : "—", width - 680, y + 30);
    ctx.fillStyle = "#15803d";
    ctx.fillText(row.creditMinor > 0 ? formatMinorAmount(row.creditMinor) : "—", width - 840, y + 30);
    ctx.textAlign = "left";
    ctx.fillStyle = "#0b5ca8";
    ctx.font = 'bold 18px "Segoe UI", Tahoma, Arial, sans-serif';
    ctx.fillText(formatMinorBalance(row.balanceAfterMinor, input.currency), 84, y + 30);
    y += 46;
  });

  // Footer
  ctx.fillStyle = "#64748b";
  ctx.font = '18px "Segoe UI", Tahoma, Arial, sans-serif';
  ctx.textAlign = "right";
  ctx.fillText(`صادر عن قاعدة بيانات ${input.companyName || "نسقو برو"}`, width - 64, height - 48);

  const blob = await new Promise<Blob | null>((resolve) => {
    if (typeof canvas.toBlob === "function") canvas.toBlob((b) => resolve(b), "image/png");
    else resolve(null);
  });
  const bytes = blob ? new Uint8Array(await blob.arrayBuffer()) : dataUrlToBytes(canvas.toDataURL("image/png"));
  const safeDate = input.statementDate.replace(/[^0-9-]/g, "");
  const filename = `nasqo-statement-${safeDate}.png`;
  if (statementPngCache.size >= MAX_STATEMENT_PNG_CACHE) {
    const oldest = statementPngCache.keys().next().value;
    if (oldest !== undefined) statementPngCache.delete(oldest);
  }
  statementPngCache.set(cacheKey, { bytes, filename });
  return { bytes: new Uint8Array(bytes), filename };
}

let lastPreparedShare: {
  bytes: Uint8Array;
  filename: string;
  caption: string;
  phone?: string;
} | null = null;

function extractCleanPhone(phone: string | undefined, message: string): string | undefined {
  if (!phone || !phone.trim()) return undefined;
  try {
    const digits = new URL(buildWhatsAppMessageUrl(phone, message)).pathname.replace(/^\//, "");
    return /^[0-9]{7,15}$/.test(digits) ? digits : undefined;
  } catch {
    const fallback = phone.replace(/\D/g, "");
    return /^[0-9]{7,15}$/.test(fallback) ? fallback : undefined;
  }
}

async function deliverWhatsAppImageAndCaption(
  payload: { bytes: Uint8Array; filename: string; caption: string; phone?: string },
  showToast: (msg: string) => void,
): Promise<boolean> {
  lastPreparedShare = payload;
  const { shareNativeWhatsAppDocument, usesNativeDocumentOutput } = await import(
    "../hybrid/documentOutput"
  );
  if (usesNativeDocumentOutput()) {
    const opened = await shareNativeWhatsAppDocument(
      payload.bytes,
      payload.filename,
      payload.caption,
      payload.phone,
    );
    if (opened) {
      showToast("تم فتح واتساب مع صورة المستند وتفاصيل الرصيد؛ راجع وأكّد الإرسال");
    }
    return opened;
  }

  // Web fallback: Web Share API with PNG file + caption, else PNG download + WhatsApp URL
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      const fileBytes = new Uint8Array(payload.bytes.byteLength);
      fileBytes.set(payload.bytes);
      const file = new File([fileBytes], payload.filename, { type: "image/png" });
      if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: payload.filename,
          text: payload.caption,
          files: [file],
        });
        showToast("تم فتح المشاركة مع صورة المستند وتفاصيل الرصيد");
        return true;
      }
    } catch {
      // Fall back below
    }
  }

  if (typeof document !== "undefined") {
    const blobBytes = new Uint8Array(payload.bytes.byteLength);
    blobBytes.set(payload.bytes);
    const blob = new Blob([blobBytes], { type: "image/png" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = payload.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);

    const waUrl = buildWhatsAppMessageUrl(payload.phone, payload.caption);
    const waLink = document.createElement("a");
    waLink.href = waUrl;
    waLink.target = "_blank";
    waLink.rel = "noopener noreferrer";
    document.body.appendChild(waLink);
    waLink.click();
    waLink.remove();
  }
  showToast("تم تنزيل صورة المستند وفتح واتساب بنص الرصيد");
  return true;
}

/** Retries ONLY the last sharing handoff without mutating or re-saving any financial record. */
export async function retryLastWhatsAppShare(showToast: (msg: string) => void): Promise<boolean> {
  if (!lastPreparedShare) {
    showToast("لا توجد مشاركة سابقة لإعادة المحاولة.");
    return false;
  }
  try {
    return await deliverWhatsAppImageAndCaption(lastPreparedShare, showToast);
  } catch (err) {
    showToast(err instanceof Error ? err.message : "تعذر إعادة فتح مشاركة واتساب");
    return false;
  }
}

/**
 * V23.4 Share any financial document (sales/purchase invoice, receipt/payment voucher,
 * sales/purchase return) as high-res original PNG + authoritative Arabic balance caption.
 */
export async function shareDocumentViaWhatsApp(params: {
  account: AccountRecord;
  entry: LedgerEntryRecord;
  lines?: readonly InvoiceLineInput[];
  ledger: readonly LedgerEntryRecord[];
  companyName?: string;
  showToast: (msg: string) => void;
}): Promise<boolean> {
  triggerHaptic("light");
  try {
    let companyName = params.companyName?.trim() || "نسقو برو";
    let accountName = params.account.name;
    let accountPhone = params.account.phone;
    let resolvedEntry: LedgerEntryRecord = params.lines?.length
      ? { ...params.entry, lines: params.lines.map((l) => ({ ...l })) }
      : params.entry;
    let currency = resolvedEntry.currency || params.account.currency || "ريال";
    let amountMinor = Math.round((resolvedEntry.amount || 0) * 100);
    let previousBalanceMinor = 0;
    let postTransactionBalanceMinor = 0;
    let currentBalanceMinor = 0;
    let isHistorical = false;

    const { fetchNativeWhatsAppShareContext, usesNativeDocumentOutput } = await import(
      "../hybrid/documentOutput"
    );
    if (usesNativeDocumentOutput()) {
      const nativeCtx = await fetchNativeWhatsAppShareContext({
        accountId: params.account.id,
        entryId: params.entry.id,
        currency: params.entry.currency,
      });
      companyName = nativeCtx.companyName || companyName;
      accountName = nativeCtx.account.name || accountName;
      accountPhone = nativeCtx.account.phone || accountPhone;
      currency = nativeCtx.currency || currency;
      amountMinor = nativeCtx.transactionAmountMinor;
      previousBalanceMinor = nativeCtx.previousBalanceMinor;
      postTransactionBalanceMinor = nativeCtx.postTransactionBalanceMinor;
      currentBalanceMinor = nativeCtx.currentBalanceMinor;
      isHistorical = nativeCtx.isHistorical;
      if (nativeCtx.entry) {
        resolvedEntry = {
          ...resolvedEntry,
          ...(nativeCtx.entry as unknown as Partial<LedgerEntryRecord>),
          ...(nativeCtx.lines?.length
            ? { lines: nativeCtx.lines as unknown as InvoiceLineInput[] }
            : {}),
        };
      }
    } else {
      const breakdown = computeWebAuthoritativeBalances(
        params.account,
        params.ledger,
        resolvedEntry,
        currency,
      );
      previousBalanceMinor = breakdown.previousBalanceMinor;
      postTransactionBalanceMinor = breakdown.postTransactionBalanceMinor;
      currentBalanceMinor = breakdown.currentBalanceMinor;
      isHistorical = breakdown.isHistorical;
    }

    const caption = buildDocumentWhatsAppCaption({
      companyName,
      accountName,
      documentType: resolvedEntry.typeLabel || "مستند مالي",
      entryNumber: resolvedEntry.entryNumber,
      documentNumber: resolvedEntry.documentNumber,
      entryDate: resolvedEntry.entryDate,
      amountMinor,
      currency,
      previousBalanceMinor,
      postTransactionBalanceMinor,
      currentBalanceMinor,
      isHistorical,
    });

    const { buildInvoicePdfSummaryData, renderInvoiceSummaryPngBytes } = await import("./exportPdf");
    const summary = buildInvoicePdfSummaryData(resolvedEntry, { companyName });
    const { bytes, filename } = await renderInvoiceSummaryPngBytes(summary);
    const cleanPhone = extractCleanPhone(accountPhone, caption);
    return await deliverWhatsAppImageAndCaption({ bytes, filename, caption, phone: cleanPhone }, params.showToast);
  } catch (err) {
    triggerHaptic("warning");
    params.showToast(
      err instanceof Error && err.message
        ? `${err.message} — حُفظ المستند ويمكنك إعادة المشاركة فقط`
        : "تعذر فتح مشاركة واتساب — يمكنك إعادة المحاولة دون تكرار الحفظ",
    );
    return false;
  }
}

/**
 * V23.4 Share an authoritative Account Statement as high-res PNG + Arabic balance caption.
 */
export async function shareAccountStatementViaWhatsApp(params: {
  account: AccountRecord;
  ledger: readonly LedgerEntryRecord[];
  currency?: string;
  companyName?: string;
  formatBalanceGreeting?: (balanceAbs: number, tone: "credit" | "debit" | "neutral") => string;
  showToast: (msg: string) => void;
}): Promise<boolean> {
  triggerHaptic("light");
  try {
    let companyName = params.companyName?.trim() || "نسقو برو";
    let accountName = params.account.name;
    let accountPhone = params.account.phone;
    const requestedCurrency =
      params.currency &&
      !params.currency.includes("جميع") &&
      !params.currency.includes("مصارفة")
        ? params.currency
        : params.account.currency || "ريال";
    let currency = requestedCurrency;
    let openingBalanceMinor = 0;
    let totalDebitMinor = 0;
    let totalCreditMinor = 0;
    let currentBalanceMinor = 0;
    let rows: WhatsAppStatementRow[] = [];

    const { fetchNativeWhatsAppShareContext, usesNativeDocumentOutput } = await import(
      "../hybrid/documentOutput"
    );
    if (usesNativeDocumentOutput()) {
      const nativeCtx = await fetchNativeWhatsAppShareContext({
        accountId: params.account.id,
        currency: requestedCurrency,
      });
      companyName = nativeCtx.companyName || companyName;
      accountName = nativeCtx.account.name || accountName;
      accountPhone = nativeCtx.account.phone || accountPhone;
      currency = nativeCtx.currency || currency;
      openingBalanceMinor = nativeCtx.openingBalanceMinor;
      totalDebitMinor = nativeCtx.totalDebitMinor;
      totalCreditMinor = nativeCtx.totalCreditMinor;
      currentBalanceMinor = nativeCtx.currentBalanceMinor;
      rows = nativeCtx.statementRows ?? [];
    } else {
      const breakdown = computeWebAuthoritativeBalances(
        params.account,
        params.ledger,
        null,
        requestedCurrency,
      );
      openingBalanceMinor = breakdown.openingBalanceMinor;
      totalDebitMinor = breakdown.totalDebitMinor;
      totalCreditMinor = breakdown.totalCreditMinor;
      currentBalanceMinor = breakdown.currentBalanceMinor;
      rows = breakdown.statementRows;
    }

    const statementDate = new Date().toISOString().slice(0, 10);
    const dir = formatBalanceDirection(currentBalanceMinor);
    const balanceGreeting = params.formatBalanceGreeting
      ? params.formatBalanceGreeting(Math.abs(currentBalanceMinor) / 100, dir.tone)
      : undefined;
    const caption = buildAccountStatementWhatsAppCaption({
      companyName,
      accountName,
      statementDate,
      currency,
      openingBalanceMinor,
      totalDebitMinor,
      totalCreditMinor,
      currentBalanceMinor,
      balanceGreeting,
    });

    const { bytes, filename } = await renderAccountStatementPngBytes({
      companyName,
      accountName,
      statementDate,
      currency,
      openingBalanceMinor,
      totalDebitMinor,
      totalCreditMinor,
      currentBalanceMinor,
      rows,
    });
    const cleanPhone = extractCleanPhone(accountPhone, caption);
    return await deliverWhatsAppImageAndCaption({ bytes, filename, caption, phone: cleanPhone }, params.showToast);
  } catch (err) {
    triggerHaptic("warning");
    params.showToast(err instanceof Error && err.message ? err.message : "تعذر مشاركة كشف الحساب عبر واتساب");
    return false;
  }
}
