import { jsPDF } from "jspdf";
import { hybridBridge } from "../hybrid/bridge";
import type { HybridCommandPayloadMap } from "../hybrid/contracts";
import { usesNativeDocumentOutput } from "../hybrid/documentOutput";
import {
  detectFormatIdFromHint,
  formatSupportsCapability,
  inspectFileSignatureAndSafety,
  resolveCollisionFileName,
  sanitizeSafeFileName,
  SUPPORTED_FILE_FORMATS,
  validatePrintJobSpec,
  type SupportedFileFormatId,
  type UniversalPrintJobSpec,
} from "./universalDocumentContract";

export type ManagedFileBucket = "incoming" | "downloads" | "exports" | "attachments" | "backups";

export type ManagedFileEntityType = "invoice" | "voucher" | "account" | "item" | "backup" | "report";

export interface ManagedFileRecord {
  id: string;
  workspaceId: string;
  bucket: ManagedFileBucket;
  fileName: string;
  mimeType: string;
  formatId: SupportedFileFormatId;
  sizeBytes: number;
  sha256: string;
  sourceOrigin: string;
  entityType?: ManagedFileEntityType | null;
  entityId?: string | null;
  status: string;
  sensitive: boolean;
  duplicateOfId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FileTransferRecord {
  id: string;
  workspace_id: string;
  direction: string;
  file_id?: string | null;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  transferred_bytes: number;
  destination_kind: string;
  destination_uri?: string | null;
  status: string;
  error_message?: string | null;
  created_at: string;
  updated_at: string;
}

export interface StorageDestinationRecord {
  id: string;
  kind: string;
  labelAr: string;
  labelEn: string;
  uri?: string | null;
  available: boolean;
  revoked?: boolean;
  writable: boolean;
}

export interface FileDiagnosticRecord {
  id: string;
  workspace_id: string;
  severity: string;
  category: string;
  file_name: string;
  message: string;
  created_at: string;
}

export interface FileStorageStats {
  availableBytes?: number;
  totalBytes?: number;
  vaultBytes?: number;
  stagingBytes?: number;
}

export interface FileEngineState {
  files: ManagedFileRecord[];
  transfers: FileTransferRecord[];
  destinations: StorageDestinationRecord[];
  diagnostics: FileDiagnosticRecord[];
  storageStats: FileStorageStats;
  pendingIncomingCount: number;
}

export interface FilePreviewResult {
  file: ManagedFileRecord;
  capabilities: Record<string, boolean>;
  previewKind: "text" | "archive" | "image" | "backup" | "metadata";
  textPreview: string;
  zipEntries: string[];
}

export type UploadPostAction = "save_downloads" | "save_as" | "saf_tree" | "share" | "open_with" | "print";

export interface UploadManagedFileOptions {
  workspaceId?: string;
  bucket?: ManagedFileBucket;
  fileName: string;
  mimeType?: string;
  sourceOrigin?: string;
  entityType?: ManagedFileEntityType;
  entityId?: string;
  sensitive?: boolean;
  postAction?: UploadPostAction;
  treeUri?: string;
  title?: string;
  text?: string;
  confirmedSensitive?: boolean;
  onProgress?: (sentBytes: number, totalBytes: number) => void;
}

const DEFAULT_WORKSPACE_ID = "local-erp-workspace";
const UPLOAD_CHUNK_BYTES = 20 * 1024;

type FileEngineOp = HybridCommandPayloadMap["fileEngineAction"]["operation"];

function encodeBytesBase64(bytes: Uint8Array): string {
  let raw = "";
  for (let i = 0; i < bytes.length; i++) {
    raw += String.fromCharCode(bytes[i]);
  }
  return btoa(raw);
}

function decodeBase64Bytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle && typeof crypto.subtle.digest === "function") {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
    const view = new Uint8Array(digest);
    let hex = "";
    for (let i = 0; i < view.length; i++) {
      hex += view[i].toString(16).padStart(2, "0");
    }
    return hex;
  }
  let h = 2166136261;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(64, "0");
}

function randomWebId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

const webFileBytes = new Map<string, Uint8Array>();
const webFiles: ManagedFileRecord[] = [];
const webTransfers: FileTransferRecord[] = [];
const webDiagnostics: FileDiagnosticRecord[] = [];
const webListeners = new Set<(event: { type: string; payload?: Record<string, unknown> }) => void>();

function emitWebEvent(type: string, payload?: Record<string, unknown>): void {
  for (const listener of webListeners) {
    try {
      listener({ type, payload });
    } catch {
      // ignore listener error
    }
  }
}

export function isNativeFileEngineAvailable(): boolean {
  return usesNativeDocumentOutput() && hybridBridge.hasNativeTransport();
}

async function invokeNativeEngine<T = Record<string, unknown>>(
  operation: FileEngineOp,
  args?: Record<string, unknown>,
  timeoutMs = 120_000,
): Promise<T> {
  return hybridBridge.invoke<"fileEngineAction", T>(
    "fileEngineAction",
    {
      workspaceId: DEFAULT_WORKSPACE_ID,
      operation,
      ...(args ? { args } : {}),
    },
    { timeoutMs },
  );
}

export function subscribeFileEngineEvents(
  listener: (event: { type: string; payload?: Record<string, unknown> }) => void,
): () => void {
  webListeners.add(listener);
  const unsubBridge = hybridBridge.onHostEvent<Record<string, unknown>>("incomingFilesUpdated", (payload) => {
    const type = typeof payload?.type === "string" ? payload.type : "incomingFilesUpdated";
    listener({ type, payload });
  });
  return () => {
    webListeners.delete(listener);
    unsubBridge();
  };
}

function getWebDestinations(): StorageDestinationRecord[] {
  return [
    {
      id: "web-downloads",
      kind: "browser_downloads",
      labelAr: "تنزيلات المتصفح الافتراضية",
      labelEn: "Browser Downloads",
      uri: null,
      available: true,
      writable: true,
    },
  ];
}

function filterWebFiles(filters?: {
  bucket?: string;
  formatId?: string;
  query?: string;
  entityType?: string;
  entityId?: string;
}): ManagedFileRecord[] {
  const bucket = filters?.bucket?.trim();
  const formatId = filters?.formatId?.trim();
  const query = filters?.query?.trim().toLowerCase();
  const entityType = filters?.entityType?.trim();
  const entityId = filters?.entityId?.trim();
  return webFiles.filter((f) => {
    if (bucket && bucket !== "all" && f.bucket !== bucket) return false;
    if (formatId && formatId !== "all" && f.formatId !== formatId) return false;
    if (entityType && f.entityType !== entityType) return false;
    if (entityId && f.entityId !== entityId) return false;
    if (query && !f.fileName.toLowerCase().includes(query) && !f.sha256.toLowerCase().includes(query)) return false;
    return true;
  });
}

export async function getFileEngineState(filters?: {
  bucket?: string;
  formatId?: string;
  query?: string;
}): Promise<FileEngineState> {
  if (isNativeFileEngineAvailable()) {
    return invokeNativeEngine<FileEngineState>("getState", filters ? { ...filters } : undefined);
  }
  const files = filterWebFiles(filters);
  const pendingIncomingCount = webFiles.filter((f) => f.bucket === "incoming" && f.status === "pending_review").length;
  return {
    files,
    transfers: [...webTransfers],
    destinations: getWebDestinations(),
    diagnostics: [...webDiagnostics],
    storageStats: {
      availableBytes: 512 * 1024 * 1024,
      totalBytes: 1024 * 1024 * 1024,
      vaultBytes: webFiles.reduce((sum, item) => sum + item.sizeBytes, 0),
    },
    pendingIncomingCount,
  };
}

function triggerWebBlobDownload(bytes: Uint8Array, fileName: string, mimeType: string): void {
  if (typeof document === "undefined" || typeof URL === "undefined") return;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function uploadManagedFile(
  bytes: Uint8Array,
  options: UploadManagedFileOptions,
): Promise<{ file: ManagedFileRecord; actionResult?: Record<string, unknown> }> {
  const safeName = sanitizeSafeFileName(options.fileName);
  const inspection = inspectFileSignatureAndSafety(bytes, safeName, options.mimeType);
  if (!inspection.ok || !inspection.formatId) {
    throw new Error(inspection.error || "فشل فحص سلامة الملف.");
  }

  const bucket: ManagedFileBucket = options.bucket || "exports";
  const sensitive = Boolean(options.sensitive || inspection.formatId === "nasqo_backup");

  if (isNativeFileEngineAvailable()) {
    const { uploadId } = await invokeNativeEngine<{ uploadId: string; received: number }>("beginFileUpload", {
      bucket,
      fileName: safeName,
      mimeType: inspection.mimeType,
      sizeBytes: bytes.byteLength,
      sourceOrigin: options.sourceOrigin || "app_action",
      entityType: options.entityType,
      entityId: options.entityId,
      sensitive,
    });

    let finished = false;
    try {
      for (let offset = 0; offset < bytes.length; offset += UPLOAD_CHUNK_BYTES) {
        const part = bytes.subarray(offset, offset + UPLOAD_CHUNK_BYTES);
        const res = await invokeNativeEngine<{ received: number }>("appendFileUpload", {
          uploadId,
          offset,
          base64: encodeBytesBase64(part),
        });
        if (res.received !== offset + part.length) {
          throw new Error("فشل التحقق من تسلسل أجزاء الملف المنقولة.");
        }
        options.onProgress?.(res.received, bytes.byteLength);
      }

      const result = await invokeNativeEngine<{ file: ManagedFileRecord; actionResult?: Record<string, unknown> }>(
        "finishFileUpload",
        {
          uploadId,
          ...(options.postAction ? { postAction: options.postAction } : {}),
          ...(options.treeUri ? { treeUri: options.treeUri } : {}),
          ...(options.title ? { title: options.title } : {}),
          ...(options.text ? { text: options.text } : {}),
          confirmedSensitive: options.confirmedSensitive === true,
        },
        300_000,
      );
      finished = true;
      return result;
    } finally {
      if (!finished) {
        await invokeNativeEngine("abortFileUpload", { uploadId }).catch(() => {});
      }
    }
  }

  // Web standalone mode
  const existingNames = webFiles.filter((f) => f.bucket === bucket).map((f) => f.fileName);
  const finalName = resolveCollisionFileName(safeName, existingNames);
  const sha256 = await computeSha256Hex(bytes);
  const dup = webFiles.find((f) => f.sha256 === sha256);
  const now = new Date().toISOString();
  const id = randomWebId("file");
  const record: ManagedFileRecord = {
    id,
    workspaceId: options.workspaceId || DEFAULT_WORKSPACE_ID,
    bucket,
    fileName: finalName,
    mimeType: inspection.mimeType,
    formatId: inspection.formatId,
    sizeBytes: bytes.byteLength,
    sha256,
    sourceOrigin: options.sourceOrigin || "app_action",
    entityType: options.entityType || null,
    entityId: options.entityId || null,
    status: bucket === "incoming" ? "pending_review" : options.entityType ? "attached" : "ready",
    sensitive,
    duplicateOfId: dup ? dup.id : null,
    createdAt: now,
    updatedAt: now,
  };
  webFileBytes.set(id, new Uint8Array(bytes));
  webFiles.unshift(record);
  webTransfers.unshift({
    id: randomWebId("tr"),
    workspace_id: record.workspaceId,
    direction: bucket === "incoming" ? "inbound" : "outbound",
    file_id: id,
    file_name: finalName,
    mime_type: inspection.mimeType,
    size_bytes: bytes.byteLength,
    transferred_bytes: bytes.byteLength,
    destination_kind: options.postAction || "vault",
    destination_uri: null,
    status: "completed",
    error_message: null,
    created_at: now,
    updated_at: now,
  });
  options.onProgress?.(bytes.byteLength, bytes.byteLength);

  let actionResult: Record<string, unknown> | undefined;
  if (options.postAction === "save_downloads" || options.postAction === "save_as" || options.postAction === "saf_tree") {
    actionResult = await saveManagedFile(id, options.postAction === "save_downloads" ? "mediastore_downloads" : "saf_save_as");
  } else if (options.postAction === "share") {
    actionResult = await shareManagedFiles([id], {
      title: options.title || finalName,
      text: options.text || "",
      confirmedSensitive: options.confirmedSensitive,
    });
  } else if (options.postAction === "open_with") {
    actionResult = await openManagedFileWith(id);
  } else if (options.postAction === "print") {
    actionResult = await printManagedFile(id, { title: options.title || finalName });
  }
  emitWebEvent("transferProgress", { status: "completed", fileId: id });
  return { file: record, actionResult };
}

export async function readManagedFilePreview(fileId: string): Promise<FilePreviewResult> {
  if (isNativeFileEngineAvailable()) {
    return invokeNativeEngine<FilePreviewResult>("readFilePreview", { fileId });
  }
  const file = webFiles.find((f) => f.id === fileId);
  const bytes = webFileBytes.get(fileId);
  if (!file || !bytes) throw new Error("الملف المطلوب غير موجود.");
  const spec = SUPPORTED_FILE_FORMATS[file.formatId];
  let previewKind: FilePreviewResult["previewKind"] = "metadata";
  let textPreview = "";
  let zipEntries: string[] = [];

  if (file.formatId === "txt" || file.formatId === "csv" || file.formatId === "json" || file.formatId === "xml") {
    previewKind = "text";
    textPreview = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, Math.min(bytes.length, 65536)));
  } else if (file.formatId === "zip" || file.formatId === "xlsx") {
    previewKind = "archive";
    const info = inspectFileSignatureAndSafety(bytes, file.fileName, file.mimeType);
    zipEntries = info.warnings;
  } else if (file.formatId === "png" || file.formatId === "jpeg" || file.formatId === "webp") {
    previewKind = "image";
    textPreview = `data:${file.mimeType};base64,${encodeBytesBase64(bytes)}`;
  } else if (file.formatId === "nasqo_backup") {
    previewKind = "backup";
    textPreview = `نسخة NASQO (${file.sizeBytes} بايت)`;
  }

  return {
    file,
    capabilities: spec ? { ...spec.capabilities } : {},
    previewKind,
    textPreview,
    zipEntries,
  };
}

export async function readManagedFileBytes(fileId: string): Promise<{ file: ManagedFileRecord; bytes: Uint8Array }> {
  if (isNativeFileEngineAvailable()) {
    const preview = await readManagedFilePreview(fileId);
    const parts: Uint8Array[] = [];
    let offset = 0;
    let total = 0;
    for (;;) {
      const chunk = await invokeNativeEngine<{
        base64: string;
        offset: number;
        bytesRead: number;
        totalBytes: number;
        done: boolean;
      }>("readFileChunk", { fileId, offset });
      const decoded = decodeBase64Bytes(chunk.base64);
      parts.push(decoded);
      total += decoded.byteLength;
      offset += chunk.bytesRead;
      if (chunk.done || chunk.bytesRead <= 0) break;
    }
    const merged = new Uint8Array(total);
    let cursor = 0;
    for (const part of parts) {
      merged.set(part, cursor);
      cursor += part.byteLength;
    }
    return { file: preview.file, bytes: merged };
  }
  const file = webFiles.find((f) => f.id === fileId);
  const bytes = webFileBytes.get(fileId);
  if (!file || !bytes) throw new Error("الملف المطلوب غير موجود.");
  return { file, bytes: new Uint8Array(bytes) };
}

export async function shareManagedFiles(
  fileIds: string[],
  options?: { title?: string; text?: string; confirmedSensitive?: boolean },
): Promise<Record<string, unknown>> {
  if (!fileIds.length) throw new Error("اختر ملفًا واحدًا على الأقل للمشاركة.");
  if (isNativeFileEngineAvailable()) {
    return invokeNativeEngine("shareManagedFiles", {
      fileIds,
      title: options?.title || "مشاركة مستندات نسقو",
      text: options?.text || "",
      confirmedSensitive: options?.confirmedSensitive === true,
    });
  }
  const items: Array<{ file: ManagedFileRecord; bytes: Uint8Array }> = [];
  for (const id of fileIds) {
    const item = await readManagedFileBytes(id);
    if ((item.file.sensitive || item.file.formatId === "nasqo_backup") && !options?.confirmedSensitive) {
      throw new Error("يتطلب مشاركة الملفات أو النسخ الاحتياطية الحساسة تأكيدًا صريحًا من المستخدم.");
    }
    items.push(item);
  }
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    const shareFiles = items.map(({ file, bytes }) => {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      return new File([copy], file.fileName, { type: file.mimeType });
    });
    const navWithCanShare = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
    if (!navWithCanShare.canShare || navWithCanShare.canShare({ files: shareFiles })) {
      await navigator.share({
        title: options?.title || "مشاركة مستندات نسقو",
        text: options?.text || "",
        files: shareFiles,
      });
      return { opened: true, count: shareFiles.length };
    }
  }
  for (const { file, bytes } of items) {
    triggerWebBlobDownload(bytes, file.fileName, file.mimeType);
  }
  return { opened: true, count: items.length, fallback: "download" };
}

export async function saveManagedFile(
  fileId: string,
  destination: "mediastore_downloads" | "saf_save_as" | "saf_tree",
  options?: { treeUri?: string },
): Promise<Record<string, unknown>> {
  if (isNativeFileEngineAvailable()) {
    return invokeNativeEngine(
      "saveManagedFile",
      {
        fileId,
        destination,
        ...(options?.treeUri ? { treeUri: options.treeUri } : {}),
      },
      300_000,
    );
  }
  const { file, bytes } = await readManagedFileBytes(fileId);
  triggerWebBlobDownload(bytes, file.fileName, file.mimeType);
  return { saved: true, cancelled: false, fileName: file.fileName };
}

export async function openManagedFileWith(fileId: string): Promise<Record<string, unknown>> {
  if (isNativeFileEngineAvailable()) {
    return invokeNativeEngine("openManagedFileWith", { fileId });
  }
  const { file, bytes } = await readManagedFileBytes(fileId);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: file.mimeType });
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank", "noopener,noreferrer");
  return { opened: true };
}

function buildPdfBytesFromTextOrImage(
  spec: UniversalPrintJobSpec,
  bytes?: Uint8Array,
): Uint8Array {
  const orientation = spec.orientation || "portrait";
  const doc = new jsPDF({ orientation, unit: "mm", format: "a4" });
  if (bytes && (spec.formatId === "png" || spec.formatId === "jpeg" || spec.formatId === "webp")) {
    const mime = SUPPORTED_FILE_FORMATS[spec.formatId].primaryMimeType;
    const dataUrl = `data:${mime};base64,${encodeBytesBase64(bytes)}`;
    const fmt = spec.formatId === "png" ? "PNG" : spec.formatId === "webp" ? "WEBP" : "JPEG";
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    doc.addImage(dataUrl, fmt, 10, 12, pageW - 20, pageH - 24, undefined, "FAST");
  } else {
    const text = bytes
      ? new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, Math.min(bytes.length, 32768)))
      : spec.title;
    doc.setFontSize(12);
    doc.text(spec.title, 15, 16);
    doc.setFontSize(9);
    const lines = doc.splitTextToSize(text, doc.internal.pageSize.getWidth() - 30) as string[];
    doc.text(lines.slice(0, 60), 15, 26);
  }
  return new Uint8Array(doc.output("arraybuffer"));
}

export async function printManagedFile(
  fileId: string,
  options?: { title?: string; landscape?: boolean },
): Promise<Record<string, unknown>> {
  if (isNativeFileEngineAvailable()) {
    const preview = await readManagedFilePreview(fileId);
    if (preview.file.formatId === "pdf") {
      return invokeNativeEngine("printManagedFile", {
        fileId,
        title: options?.title || preview.file.fileName,
        landscape: options?.landscape === true,
      });
    }
    if (!formatSupportsCapability(preview.file.formatId, "print")) {
      throw new Error(`صيغة ${SUPPORTED_FILE_FORMATS[preview.file.formatId]?.labelAr || preview.file.formatId} لا تدعم الطباعة المباشرة.`);
    }
    const { bytes } = await readManagedFileBytes(fileId);
    const pdfBytes = buildPdfBytesFromTextOrImage(
      {
        title: options?.title || preview.file.fileName,
        sourceKind: "file-center",
        formatId: preview.file.formatId,
        fileName: preview.file.fileName,
        orientation: options?.landscape ? "landscape" : "portrait",
        bytes,
      },
      bytes,
    );
    const pdfName = `${preview.file.fileName.replace(/\.[^.]+$/, "")}.pdf`;
    const uploaded = await uploadManagedFile(pdfBytes, {
      bucket: "exports",
      fileName: pdfName,
      mimeType: "application/pdf",
      sourceOrigin: "universal_print_engine",
      postAction: "print",
      title: options?.title || preview.file.fileName,
    });
    return uploaded.actionResult || { opened: true };
  }

  const { file, bytes } = await readManagedFileBytes(fileId);
  if (!formatSupportsCapability(file.formatId, "print")) {
    throw new Error(`صيغة ${SUPPORTED_FILE_FORMATS[file.formatId]?.labelAr || file.formatId} لا تدعم الطباعة المباشرة.`);
  }
  const pdfBytes = file.formatId === "pdf"
    ? bytes
    : buildPdfBytesFromTextOrImage({
        title: options?.title || file.fileName,
        sourceKind: "file-center",
        formatId: file.formatId,
        fileName: file.fileName,
        orientation: options?.landscape ? "landscape" : "portrait",
        bytes,
      }, bytes);
  const copy = new Uint8Array(pdfBytes.byteLength);
  copy.set(pdfBytes);
  const url = URL.createObjectURL(new Blob([copy], { type: "application/pdf" }));
  window.open(url, "_blank", "noopener,noreferrer");
  return { opened: true };
}

export async function universalPrintDocument(
  spec: UniversalPrintJobSpec,
  existingManagedFileId?: string,
): Promise<Record<string, unknown>> {
  const valid = validatePrintJobSpec(spec);
  if (!valid.ok) {
    throw new Error(valid.message);
  }
  if (existingManagedFileId) {
    return printManagedFile(existingManagedFileId, {
      title: spec.title,
      landscape: spec.orientation === "landscape",
    });
  }
  if (!spec.bytes) {
    if (typeof window !== "undefined" && typeof window.print === "function") {
      window.print();
      return { opened: true };
    }
    throw new Error("لا توجد بيانات مستند جاهزة للطباعة.");
  }
  const pdfBytes = spec.formatId === "pdf" ? spec.bytes : buildPdfBytesFromTextOrImage(spec, spec.bytes);
  const pdfName = spec.fileName.toLowerCase().endsWith(".pdf")
    ? spec.fileName
    : `${spec.fileName.replace(/\.[^.]+$/, "")}.pdf`;
  const res = await uploadManagedFile(pdfBytes, {
    bucket: "exports",
    fileName: pdfName,
    mimeType: "application/pdf",
    sourceOrigin: "universal_print_engine",
    postAction: "print",
    title: spec.title,
  });
  return res.actionResult || { opened: true, file: res.file };
}

export async function pickInboundFiles(options?: {
  multiple?: boolean;
  bucket?: ManagedFileBucket;
  mimeTypes?: string[];
}): Promise<{ cancelled: boolean; files: ManagedFileRecord[] }> {
  if (isNativeFileEngineAvailable()) {
    return invokeNativeEngine("pickInboundFiles", {
      multiple: options?.multiple !== false,
      bucket: options?.bucket || "incoming",
      ...(options?.mimeTypes ? { mimeTypes: options.mimeTypes } : {}),
    }, 300_000);
  }
  if (typeof document === "undefined") {
    return { cancelled: true, files: [] };
  }
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = options?.multiple !== false;
    input.onchange = async () => {
      const selected = input.files ? Array.from(input.files) : [];
      if (!selected.length) {
        resolve({ cancelled: true, files: [] });
        return;
      }
      const imported: ManagedFileRecord[] = [];
      try {
        for (const f of selected) {
          const buf = new Uint8Array(await f.arrayBuffer());
          const fmtId = detectFormatIdFromHint(f.name, f.type);
          const fmt = fmtId ? SUPPORTED_FILE_FORMATS[fmtId] : null;
          if (!fmt) {
            throw new Error(`صيغة الملف غير مدعومة: ${f.name}`);
          }
          const res = await uploadManagedFile(buf, {
            bucket: options?.bucket || "incoming",
            fileName: f.name,
            mimeType: f.type || fmt.primaryMimeType,
            sourceOrigin: "web_picker",
          });
          imported.push(res.file);
        }
        resolve({ cancelled: false, files: imported });
      } catch (err) {
        reject(err instanceof Error ? err : new Error("تعذر استقبال الملف."));
      }
    };
    input.click();
  });
}

export async function pickStorageDirectory(): Promise<Record<string, unknown>> {
  if (!isNativeFileEngineAvailable()) {
    throw new Error("اختيار مجلد خارجي أو وحدة USB/SD عبر SAF متاح في تطبيق Android.");
  }
  return invokeNativeEngine("pickStorageDirectory", {}, 300_000);
}

export async function releaseStorageDirectory(uri: string): Promise<void> {
  if (isNativeFileEngineAvailable()) {
    await invokeNativeEngine("releaseStorageDirectory", { uri });
  }
}

export async function attachFileToEntity(
  fileId: string,
  entityType: ManagedFileEntityType,
  entityId: string,
): Promise<{ file: ManagedFileRecord }> {
  if (isNativeFileEngineAvailable()) {
    return invokeNativeEngine("attachFileToEntity", { fileId, entityType, entityId });
  }
  const file = webFiles.find((f) => f.id === fileId);
  if (!file) throw new Error("الملف غير موجود.");
  file.bucket = "attachments";
  file.entityType = entityType;
  file.entityId = entityId;
  file.status = "attached";
  file.updatedAt = new Date().toISOString();
  return { file };
}

export async function listEntityAttachments(
  entityType: ManagedFileEntityType,
  entityId: string,
): Promise<ManagedFileRecord[]> {
  if (isNativeFileEngineAvailable()) {
    const res = await invokeNativeEngine<{ files: ManagedFileRecord[] }>("listEntityAttachments", { entityType, entityId });
    return res.files || [];
  }
  return filterWebFiles({ bucket: "attachments", entityType, entityId });
}

export async function confirmInboundFile(
  fileId: string,
  options: {
    confirmed: boolean;
    decision: "ready_import" | "ready_restore" | "attached" | "archived";
    entityType?: ManagedFileEntityType;
    entityId?: string;
  },
): Promise<{ file: ManagedFileRecord }> {
  if (!options.confirmed) {
    throw new Error("يتطلب اعتماد الملف الوارد موافقة صريحة من المستخدم.");
  }
  if (isNativeFileEngineAvailable()) {
    return invokeNativeEngine("confirmInboundFile", {
      fileId,
      confirmed: true,
      decision: options.decision,
      ...(options.entityType ? { entityType: options.entityType } : {}),
      ...(options.entityId ? { entityId: options.entityId } : {}),
    });
  }
  const file = webFiles.find((f) => f.id === fileId);
  if (!file) throw new Error("الملف غير موجود.");
  file.status = options.decision;
  if (options.decision === "attached") {
    file.bucket = "attachments";
    file.entityType = options.entityType || null;
    file.entityId = options.entityId || null;
  }
  file.updatedAt = new Date().toISOString();
  return { file };
}

export async function removeManagedFile(fileId: string): Promise<void> {
  if (isNativeFileEngineAvailable()) {
    await invokeNativeEngine("removeManagedFile", { fileId });
    return;
  }
  const idx = webFiles.findIndex((f) => f.id === fileId);
  if (idx >= 0) webFiles.splice(idx, 1);
  webFileBytes.delete(fileId);
}

export async function startAuthorizedDownload(
  url: string,
  options?: { fileName?: string; expectedSha256?: string },
): Promise<Record<string, unknown>> {
  const cleanUrl = url.trim();
  if (!cleanUrl.toLowerCase().startsWith("https://")) {
    throw new Error("التنزيلات البعيدة المصرّح بها تتطلب رابط HTTPS آمنًا.");
  }
  if (isNativeFileEngineAvailable()) {
    return invokeNativeEngine(
      "startAuthorizedDownload",
      {
        url: cleanUrl,
        ...(options?.fileName ? { fileName: sanitizeSafeFileName(options.fileName) } : {}),
        ...(options?.expectedSha256 ? { expectedSha256: options.expectedSha256 } : {}),
      },
      300_000,
    );
  }
  throw new Error("محرك التنزيل الخلفي الآمن عبر HTTPS متاح في تطبيق Android الأصلي.");
}

export async function cancelFileTransfer(transferId: string): Promise<void> {
  if (isNativeFileEngineAvailable()) {
    await invokeNativeEngine("cancelTransfer", { transferId });
  }
}

export function buildUniversalTextPdfBytes(
  title: string,
  bodyText: string,
  orientation: "portrait" | "landscape" = "portrait",
): Uint8Array {
  return buildPdfBytesFromTextOrImage(
    {
      title,
      sourceKind: "file-center",
      formatId: "txt",
      fileName: "document.txt",
      orientation,
    },
    new TextEncoder().encode(bodyText),
  );
}

export async function clearFileDiagnostics(): Promise<void> {
  if (isNativeFileEngineAvailable()) {
    await invokeNativeEngine("clearDiagnostics");
    return;
  }
  webDiagnostics.splice(0, webDiagnostics.length);
}
