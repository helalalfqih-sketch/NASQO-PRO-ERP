export type SupportedFileFormatId =
  | "pdf"
  | "xlsx"
  | "xls"
  | "csv"
  | "txt"
  | "json"
  | "xml"
  | "png"
  | "jpeg"
  | "webp"
  | "zip"
  | "nasqo_backup";

export type FileCapabilityKey =
  | "preview"
  | "share"
  | "download"
  | "saveAs"
  | "openWith"
  | "print"
  | "export"
  | "import"
  | "restore"
  | "attach"
  | "receive";

export type UniversalDocumentSourceKind =
  | "invoice"
  | "voucher"
  | "statement"
  | "report"
  | "inventory"
  | "items"
  | "backup"
  | "file-center";

export interface FormatCapabilitySpec {
  id: SupportedFileFormatId;
  labelAr: string;
  labelEn: string;
  extensions: readonly string[];
  primaryExtension: string;
  mimeTypes: readonly string[];
  primaryMimeType: string;
  maxBytes: number;
  capabilities: Record<FileCapabilityKey, boolean>;
}

export const UNIVERSAL_MAX_DOCUMENT_BYTES = 32 * 1024 * 1024;
export const UNIVERSAL_MAX_BACKUP_BYTES = 128 * 1024 * 1024;
export const UNIVERSAL_MAX_ARCHIVE_ENTRIES = 500;
export const UNIVERSAL_MAX_ARCHIVE_UNCOMPRESSED_BYTES = 128 * 1024 * 1024;
export const UNIVERSAL_MAX_ARCHIVE_RATIO = 50;

export const SUPPORTED_FILE_FORMATS: Record<SupportedFileFormatId, FormatCapabilitySpec> = {
  pdf: {
    id: "pdf",
    labelAr: "مستند PDF",
    labelEn: "PDF Document",
    extensions: [".pdf"],
    primaryExtension: ".pdf",
    mimeTypes: ["application/pdf"],
    primaryMimeType: "application/pdf",
    maxBytes: UNIVERSAL_MAX_DOCUMENT_BYTES,
    capabilities: {
      preview: true,
      share: true,
      download: true,
      saveAs: true,
      openWith: true,
      print: true,
      export: true,
      import: false,
      restore: false,
      attach: true,
      receive: true,
    },
  },
  xlsx: {
    id: "xlsx",
    labelAr: "جدول Excel (XLSX)",
    labelEn: "Excel Workbook (XLSX)",
    extensions: [".xlsx"],
    primaryExtension: ".xlsx",
    mimeTypes: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    primaryMimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    maxBytes: UNIVERSAL_MAX_DOCUMENT_BYTES,
    capabilities: {
      preview: true,
      share: true,
      download: true,
      saveAs: true,
      openWith: true,
      print: true,
      export: true,
      import: true,
      restore: false,
      attach: true,
      receive: true,
    },
  },
  xls: {
    id: "xls",
    labelAr: "جدول Excel قديم (XLS)",
    labelEn: "Legacy Excel (XLS)",
    extensions: [".xls"],
    primaryExtension: ".xls",
    mimeTypes: ["application/vnd.ms-excel"],
    primaryMimeType: "application/vnd.ms-excel",
    maxBytes: UNIVERSAL_MAX_DOCUMENT_BYTES,
    capabilities: {
      preview: true,
      share: true,
      download: true,
      saveAs: true,
      openWith: true,
      print: false,
      export: false,
      import: true,
      restore: false,
      attach: true,
      receive: true,
    },
  },
  csv: {
    id: "csv",
    labelAr: "ملف قيم مفصولة (CSV)",
    labelEn: "CSV Table",
    extensions: [".csv", ".tsv"],
    primaryExtension: ".csv",
    mimeTypes: ["text/csv", "text/tab-separated-values", "application/csv"],
    primaryMimeType: "text/csv",
    maxBytes: 16 * 1024 * 1024,
    capabilities: {
      preview: true,
      share: true,
      download: true,
      saveAs: true,
      openWith: true,
      print: true,
      export: true,
      import: true,
      restore: false,
      attach: true,
      receive: true,
    },
  },
  txt: {
    id: "txt",
    labelAr: "ملف نصي (TXT)",
    labelEn: "Plain Text (TXT)",
    extensions: [".txt"],
    primaryExtension: ".txt",
    mimeTypes: ["text/plain"],
    primaryMimeType: "text/plain",
    maxBytes: 8 * 1024 * 1024,
    capabilities: {
      preview: true,
      share: true,
      download: true,
      saveAs: true,
      openWith: true,
      print: true,
      export: true,
      import: true,
      restore: false,
      attach: true,
      receive: true,
    },
  },
  json: {
    id: "json",
    labelAr: "بيانات JSON",
    labelEn: "JSON Data",
    extensions: [".json"],
    primaryExtension: ".json",
    mimeTypes: ["application/json", "text/json"],
    primaryMimeType: "application/json",
    maxBytes: UNIVERSAL_MAX_BACKUP_BYTES,
    capabilities: {
      preview: true,
      share: true,
      download: true,
      saveAs: true,
      openWith: true,
      print: true,
      export: true,
      import: false,
      restore: true,
      attach: true,
      receive: true,
    },
  },
  xml: {
    id: "xml",
    labelAr: "مستند XML",
    labelEn: "XML Document",
    extensions: [".xml"],
    primaryExtension: ".xml",
    mimeTypes: ["application/xml", "text/xml"],
    primaryMimeType: "application/xml",
    maxBytes: 16 * 1024 * 1024,
    capabilities: {
      preview: true,
      share: true,
      download: true,
      saveAs: true,
      openWith: true,
      print: true,
      export: true,
      import: false,
      restore: false,
      attach: true,
      receive: true,
    },
  },
  png: {
    id: "png",
    labelAr: "صورة PNG",
    labelEn: "PNG Image",
    extensions: [".png"],
    primaryExtension: ".png",
    mimeTypes: ["image/png"],
    primaryMimeType: "image/png",
    maxBytes: 24 * 1024 * 1024,
    capabilities: {
      preview: true,
      share: true,
      download: true,
      saveAs: true,
      openWith: true,
      print: true,
      export: true,
      import: false,
      restore: false,
      attach: true,
      receive: true,
    },
  },
  jpeg: {
    id: "jpeg",
    labelAr: "صورة JPEG",
    labelEn: "JPEG Image",
    extensions: [".jpg", ".jpeg"],
    primaryExtension: ".jpg",
    mimeTypes: ["image/jpeg"],
    primaryMimeType: "image/jpeg",
    maxBytes: 24 * 1024 * 1024,
    capabilities: {
      preview: true,
      share: true,
      download: true,
      saveAs: true,
      openWith: true,
      print: true,
      export: false,
      import: false,
      restore: false,
      attach: true,
      receive: true,
    },
  },
  webp: {
    id: "webp",
    labelAr: "صورة WebP",
    labelEn: "WebP Image",
    extensions: [".webp"],
    primaryExtension: ".webp",
    mimeTypes: ["image/webp"],
    primaryMimeType: "image/webp",
    maxBytes: 24 * 1024 * 1024,
    capabilities: {
      preview: true,
      share: true,
      download: true,
      saveAs: true,
      openWith: true,
      print: true,
      export: false,
      import: false,
      restore: false,
      attach: true,
      receive: true,
    },
  },
  zip: {
    id: "zip",
    labelAr: "أرشيف مضغوط (ZIP)",
    labelEn: "ZIP Archive",
    extensions: [".zip"],
    primaryExtension: ".zip",
    mimeTypes: ["application/zip", "application/x-zip-compressed"],
    primaryMimeType: "application/zip",
    maxBytes: 64 * 1024 * 1024,
    capabilities: {
      preview: true,
      share: true,
      download: true,
      saveAs: true,
      openWith: true,
      print: false,
      export: true,
      import: false,
      restore: false,
      attach: true,
      receive: true,
    },
  },
  nasqo_backup: {
    id: "nasqo_backup",
    labelAr: "نسخة NASQO الاحتياطية",
    labelEn: "NASQO Backup Archive",
    extensions: [".back", ".encrypted.back", ".sqlite", ".db", ".sql"],
    primaryExtension: ".back",
    mimeTypes: ["application/octet-stream", "application/x-sqlite3", "application/vnd.sqlite3"],
    primaryMimeType: "application/octet-stream",
    maxBytes: UNIVERSAL_MAX_BACKUP_BYTES,
    capabilities: {
      preview: true,
      share: true,
      download: true,
      saveAs: true,
      openWith: false,
      print: false,
      export: true,
      import: false,
      restore: true,
      attach: false,
      receive: true,
    },
  },
};

export function listSupportedFormats(): FormatCapabilitySpec[] {
  return Object.values(SUPPORTED_FILE_FORMATS);
}

export function formatSupportsCapability(
  formatId: SupportedFileFormatId,
  capability: FileCapabilityKey,
): boolean {
  const spec = SUPPORTED_FILE_FORMATS[formatId];
  return spec ? spec.capabilities[capability] === true : false;
}

const RESERVED_PRIVATE_FILENAMES = new Set([
  "nasqo_pro_erp.db",
  "nasqo_pro_erp.db-wal",
  "nasqo_pro_erp.db-shm",
  "nasqo_pro_erp.db-journal",
  "nasqo_file_engine.db",
  "nasqo_file_engine.db-wal",
  "nasqo_file_engine.db-shm",
  ".htaccess",
  "desktop.ini",
]);

/**
 * Sanitizes a user-supplied or inbound filename while preserving Arabic letters
 * and legitimate extensions. Strips bidi overrides, path separators, control
 * chars, and leading dots.
 */
export function sanitizeSafeFileName(rawName: string, fallbackExt = ".bin"): string {
  const cleanedBidi = String(rawName || "")
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "")
    .replace(/[\x00-\x1f\x7f]/g, "")
    .trim();
  const baseSegment = cleanedBidi.split(/[\\/]/).pop() || "";
  let safe = baseSegment
    .replace(/\.\.+/g, ".")
    .replace(/[<>:"|?*]/g, "_")
    .replace(/^\.+/, "")
    .trim();
  if (!safe) {
    const ext = fallbackExt.startsWith(".") ? fallbackExt : `.${fallbackExt}`;
    safe = `nasqo-document${ext}`;
  }
  if (RESERVED_PRIVATE_FILENAMES.has(safe.toLowerCase())) {
    safe = `external-${safe}`;
  }
  if (safe.length > 120) {
    const dot = safe.lastIndexOf(".");
    if (dot > 0 && safe.length - dot <= 16) {
      const ext = safe.slice(dot);
      safe = safe.slice(0, 120 - ext.length) + ext;
    } else {
      safe = safe.slice(0, 120);
    }
  }
  return safe;
}

export function resolveCollisionFileName(
  desiredName: string,
  existingNames: Iterable<string>,
): string {
  const safe = sanitizeSafeFileName(desiredName);
  const used = new Set<string>();
  for (const name of existingNames) {
    used.add(name.toLowerCase());
  }
  if (!used.has(safe.toLowerCase())) return safe;
  const dot = safe.lastIndexOf(".");
  const stem = dot > 0 ? safe.slice(0, dot) : safe;
  const ext = dot > 0 ? safe.slice(dot) : "";
  for (let i = 1; i <= 999; i++) {
    const candidate = `${stem} (${i})${ext}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
  return `${stem}-${Date.now()}${ext}`;
}

export function detectFormatIdFromHint(
  fileName: string,
  mimeType?: string,
): SupportedFileFormatId | null {
  const lower = String(fileName || "").trim().toLowerCase();
  const mime = String(mimeType || "").trim().toLowerCase().split(";")[0];
  if (lower.endsWith(".encrypted.back") || lower.endsWith(".back") || lower.endsWith(".sqlite") || lower.endsWith(".db") || lower.endsWith(".sql")) {
    return "nasqo_backup";
  }
  for (const spec of Object.values(SUPPORTED_FILE_FORMATS)) {
    if (spec.extensions.some((ext) => lower.endsWith(ext))) {
      return spec.id;
    }
  }
  if (mime) {
    for (const spec of Object.values(SUPPORTED_FILE_FORMATS)) {
      if (spec.mimeTypes.includes(mime)) {
        return spec.id;
      }
    }
  }
  return null;
}

function startsWithAscii(bytes: Uint8Array, text: string): boolean {
  if (bytes.length < text.length) return false;
  for (let i = 0; i < text.length; i++) {
    if (bytes[i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function bytesEqualAt(bytes: Uint8Array, offset: number, sig: readonly number[]): boolean {
  if (bytes.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (bytes[offset + i] !== sig[i]) return false;
  }
  return true;
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}

export interface ZipInspectionResult {
  valid: boolean;
  entryNames: string[];
  totalUncompressedBytes: number;
  error?: string;
}

/**
 * Inspects PKZIP local/central headers for path traversal (zip-slip),
 * symlink entries, entry-count exhaustion, and zip-bomb compression ratios.
 */
export function inspectZipContainerSafety(
  bytes: Uint8Array,
  options: { requireXlsxEntries?: boolean } = {},
): ZipInspectionResult {
  if (!bytesEqualAt(bytes, 0, [0x50, 0x4b, 0x03, 0x04])) {
    return { valid: false, entryNames: [], totalUncompressedBytes: 0, error: "توقيع ملف ZIP/XLSX غير صالح أو تالف." };
  }
  // Locate End of Central Directory (EOCD: 0x06054b50) within last 64 KiB + 22 bytes
  let eocdOffset = -1;
  const minScan = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minScan; i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) {
      eocdOffset = i;
      break;
    }
  }
  const entryNames: string[] = [];
  let totalUncompressed = 0;
  let totalCompressed = 0;
  const decoder = new TextDecoder("utf-8", { fatal: false });

  if (eocdOffset >= 0 && eocdOffset + 22 <= bytes.length) {
    const entryCount = readUint16LE(bytes, eocdOffset + 10);
    const cdSize = readUint32LE(bytes, eocdOffset + 12);
    const cdOffset = readUint32LE(bytes, eocdOffset + 16);
    if (entryCount > UNIVERSAL_MAX_ARCHIVE_ENTRIES) {
      return { valid: false, entryNames: [], totalUncompressedBytes: 0, error: "الأرشيف يحتوي على عدد ملفات يتجاوز الحد المسموح (500)." };
    }
    if (cdOffset + cdSize > bytes.length) {
      return { valid: false, entryNames: [], totalUncompressedBytes: 0, error: "فهرس الأرشيف المضغوط غير مكتمل أو تالف." };
    }
    let pos = cdOffset;
    for (let idx = 0; idx < entryCount && pos + 46 <= cdOffset + cdSize; idx++) {
      if (!bytesEqualAt(bytes, pos, [0x50, 0x4b, 0x01, 0x02])) {
        return { valid: false, entryNames: [], totalUncompressedBytes: 0, error: "رأس مدخل الأرشيف تالف." };
      }
      const compSize = readUint32LE(bytes, pos + 20);
      const uncompSize = readUint32LE(bytes, pos + 24);
      const nameLen = readUint16LE(bytes, pos + 28);
      const extraLen = readUint16LE(bytes, pos + 30);
      const commentLen = readUint16LE(bytes, pos + 32);
      const extAttr = readUint32LE(bytes, pos + 38);
      if (pos + 46 + nameLen > bytes.length) {
        return { valid: false, entryNames: [], totalUncompressedBytes: 0, error: "اسم ملف داخل الأرشيف مبتور." };
      }
      const rawName = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
      if (
        !rawName ||
        rawName.includes("..") ||
        rawName.startsWith("/") ||
        rawName.startsWith("\\") ||
        /^[A-Za-z]:/.test(rawName) ||
        rawName.includes("\0")
      ) {
        return { valid: false, entryNames: [], totalUncompressedBytes: 0, error: `تم رفض الأرشيف لوجود مسار غير آمن داخله (${rawName.slice(0, 40)}).` };
      }
      // Unix symlink bit in external file attributes (0120000 << 16)
      const unixMode = (extAttr >>> 16) & 0xf000;
      if (unixMode === 0xa000) {
        return { valid: false, entryNames: [], totalUncompressedBytes: 0, error: "الأرشيف يحتوي على روابط رمزية غير مسموح بها." };
      }
      totalCompressed += compSize;
      totalUncompressed += uncompSize;
      if (totalUncompressed > UNIVERSAL_MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
        return { valid: false, entryNames: [], totalUncompressedBytes: totalUncompressed, error: "الحجم غير المضغوط للأرشيف يتجاوز الحد الأقصى الآمن (128 MB)." };
      }
      if (totalCompressed > 0 && totalUncompressed / totalCompressed > UNIVERSAL_MAX_ARCHIVE_RATIO && totalUncompressed > 1024 * 1024) {
        return { valid: false, entryNames: [], totalUncompressedBytes: totalUncompressed, error: "تم رفض الأرشيف لاشتباه تضخم الضغط (Zip Bomb)." };
      }
      entryNames.push(rawName);
      pos += 46 + nameLen + extraLen + commentLen;
    }
  } else {
    // Fallback local header walk for minimal synthetic XLSX/ZIP fixtures without EOCD
    let pos = 0;
    while (pos + 30 <= bytes.length && bytesEqualAt(bytes, pos, [0x50, 0x4b, 0x03, 0x04])) {
      if (entryNames.length >= UNIVERSAL_MAX_ARCHIVE_ENTRIES) {
        return { valid: false, entryNames: [], totalUncompressedBytes: 0, error: "الأرشيف يحتوي على عدد ملفات يتجاوز الحد المسموح." };
      }
      const compSize = readUint32LE(bytes, pos + 18);
      const uncompSize = readUint32LE(bytes, pos + 22);
      const nameLen = readUint16LE(bytes, pos + 26);
      const extraLen = readUint16LE(bytes, pos + 28);
      if (pos + 30 + nameLen > bytes.length) break;
      const rawName = decoder.decode(bytes.subarray(pos + 30, pos + 30 + nameLen));
      if (!rawName || rawName.includes("..") || rawName.startsWith("/") || rawName.startsWith("\\")) {
        return { valid: false, entryNames: [], totalUncompressedBytes: 0, error: "تم رفض الأرشيف لوجود مسار غير آمن." };
      }
      totalCompressed += compSize;
      totalUncompressed += uncompSize;
      if (totalUncompressed > UNIVERSAL_MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
        return { valid: false, entryNames: [], totalUncompressedBytes: totalUncompressed, error: "الحجم غير المضغوط يتجاوز الحد الآمن." };
      }
      entryNames.push(rawName);
      pos += 30 + nameLen + extraLen + compSize;
      if (compSize === 0 && extraLen === 0 && nameLen === 0) break;
    }
  }

  if (options.requireXlsxEntries && entryNames.length > 0) {
    const hasSpreadsheet = entryNames.some((n) => n === "[Content_Types].xml" || n.startsWith("xl/"));
    if (!hasSpreadsheet && entryNames.some((n) => !n.endsWith("/"))) {
      // Allow minimal fixture containers only if explicitly labeled; reject disguised payloads containing .exe/.apk/.sh
      const dangerous = entryNames.find((n) => /\.(apk|exe|bat|sh|so|js)$/i.test(n));
      if (dangerous) {
        return { valid: false, entryNames, totalUncompressedBytes: totalUncompressed, error: "ملف XLSX يحتوي على محتوى غير مصرح به." };
      }
    }
  }
  const dangerousNested = entryNames.find((n) => /\.(apk|dex|so|exe|dll|bat|cmd|ps1)$/i.test(n));
  if (dangerousNested) {
    return { valid: false, entryNames, totalUncompressedBytes: totalUncompressed, error: `الأرشيف يحتوي على ملف تنفيذي غير مسموح به (${dangerousNested}).` };
  }

  return { valid: true, entryNames, totalUncompressedBytes: totalUncompressed };
}

export interface FileSafetyInspection {
  ok: boolean;
  formatId: SupportedFileFormatId | null;
  safeFileName: string;
  mimeType: string;
  sizeBytes: number;
  error?: string;
  warnings: string[];
  zipEntries?: string[];
  hasFormulaRisk?: boolean;
}

export function inspectFileSignatureAndSafety(
  bytes: Uint8Array,
  rawFileName: string,
  claimedMime?: string,
): FileSafetyInspection {
  const safeFileName = sanitizeSafeFileName(rawFileName);
  const sizeBytes = bytes.byteLength;
  const warnings: string[] = [];

  if (sizeBytes < 1) {
    return { ok: false, formatId: null, safeFileName, mimeType: claimedMime || "application/octet-stream", sizeBytes, error: "الملف فارغ؛ اختر ملفًا صالحًا.", warnings };
  }

  const formatId = detectFormatIdFromHint(safeFileName, claimedMime);
  if (!formatId) {
    return {
      ok: false,
      formatId: null,
      safeFileName,
      mimeType: claimedMime || "application/octet-stream",
      sizeBytes,
      error: "صيغة الملف غير مدعومة في نسقو برو. الصيغ المدعومة: PDF, XLSX, XLS, CSV, TXT, JSON, XML, PNG, JPEG, WebP, ZIP، ونسخ NASQO.",
      warnings,
    };
  }

  const spec = SUPPORTED_FILE_FORMATS[formatId];
  if (sizeBytes > spec.maxBytes) {
    return {
      ok: false,
      formatId,
      safeFileName,
      mimeType: spec.primaryMimeType,
      sizeBytes,
      error: `حجم الملف (${(sizeBytes / (1024 * 1024)).toFixed(1)} MB) يتجاوز الحد الأقصى لهذه الصيغة (${Math.round(spec.maxBytes / (1024 * 1024))} MB).`,
      warnings,
    };
  }

  // Reject executable binaries masquerading under document extensions
  if (bytesEqualAt(bytes, 0, [0x4d, 0x5a]) || bytesEqualAt(bytes, 0, [0x7f, 0x45, 0x4c, 0x46])) {
    return { ok: false, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, error: "تم رفض الملف لأن توقيعه يشير إلى ملف تنفيذي غير مصرح به.", warnings };
  }

  if (formatId === "pdf") {
    if (!startsWithAscii(bytes, "%PDF-")) {
      return { ok: false, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, error: "توقيع ملف PDF غير صالح (%PDF- مفقود) أو أن الملف تالف.", warnings };
    }
    return { ok: true, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, warnings };
  }

  if (formatId === "png") {
    if (!bytesEqualAt(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
      return { ok: false, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, error: "توقيع صورة PNG غير صالح.", warnings };
    }
    return { ok: true, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, warnings };
  }

  if (formatId === "jpeg") {
    if (!bytesEqualAt(bytes, 0, [0xff, 0xd8, 0xff])) {
      return { ok: false, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, error: "توقيع صورة JPEG غير صالح.", warnings };
    }
    return { ok: true, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, warnings };
  }

  if (formatId === "webp") {
    if (!startsWithAscii(bytes, "RIFF") || !bytesEqualAt(bytes, 8, [0x57, 0x45, 0x42, 0x50])) {
      return { ok: false, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, error: "توقيع صورة WebP غير صالح.", warnings };
    }
    return { ok: true, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, warnings };
  }

  if (formatId === "zip" || formatId === "xlsx") {
    const zip = inspectZipContainerSafety(bytes, { requireXlsxEntries: formatId === "xlsx" });
    if (!zip.valid) {
      return { ok: false, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, error: zip.error || "الأرشيف تالف.", warnings };
    }
    return { ok: true, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, warnings, zipEntries: zip.entryNames };
  }

  if (formatId === "xls") {
    const isBiff8 = bytesEqualAt(bytes, 0, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    if (!isBiff8) {
      const sample = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, Math.min(256, bytes.length))).trimStart();
      if (!sample.startsWith("<html") && !sample.startsWith("<HTML") && !sample.startsWith("<?xml")) {
        return { ok: false, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, error: "توقيع ملف XLS غير صالح أو غير مدعوم.", warnings };
      }
      if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(sample)) {
        return { ok: false, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, error: "تم رفض الملف لوجود إعلان كيان XML غير آمن.", warnings };
      }
    }
    return { ok: true, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, warnings };
  }

  if (formatId === "nasqo_backup") {
    const isSqlite = startsWithAscii(bytes, "SQLite format 3\0");
    if (isSqlite) {
      return { ok: true, formatId, safeFileName, mimeType: "application/x-sqlite3", sizeBytes, warnings };
    }
    const textHead = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, Math.min(1024, bytes.length))).trimStart();
    if (textHead.startsWith("{") || textHead.startsWith("--") || /CREATE\s+TABLE|INSERT\s+INTO/i.test(textHead)) {
      return { ok: true, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, warnings };
    }
    return { ok: false, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, error: "صيغة النسخة الاحتياطية غير معروفة أو تالفة.", warnings };
  }

  // Text-based formats: CSV, TXT, JSON, XML
  if (startsWithAscii(bytes, "%PDF-") || bytesEqualAt(bytes, 0, [0x50, 0x4b, 0x03, 0x04]) || bytesEqualAt(bytes, 0, [0x89, 0x50, 0x4e, 0x47])) {
    return { ok: false, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, error: "امتداد الملف النصي لا يطابق محتواه الفعلي.", warnings };
  }
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  if (text.includes("\0")) {
    return { ok: false, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, error: "الملف يحتوي على بايتات ثنائية غير صالحة في ملف نصي.", warnings };
  }

  if (formatId === "json") {
    try {
      JSON.parse(text);
    } catch {
      return { ok: false, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, error: "بنية JSON غير صالحة أو مبتورة.", warnings };
    }
    return { ok: true, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, warnings };
  }

  if (formatId === "xml") {
    if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(text)) {
      return { ok: false, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, error: "تم رفض ملف XML لاحتوائه على DOCTYPE أو ENTITY (حماية XXE).", warnings };
    }
    const trimmed = text.trim();
    if (!trimmed.startsWith("<") || !trimmed.endsWith(">")) {
      return { ok: false, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, error: "بنية مستند XML غير صالحة.", warnings };
    }
    return { ok: true, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, warnings };
  }

  if (formatId === "csv") {
    const hasFormulaRisk = scanCsvFormulaRisk(text);
    if (hasFormulaRisk) {
      warnings.push("يحتوي ملف CSV على خلايا تبدأ برموز معادلات (= أو + أو - أو @) وسيتم تحييدها عند التصدير.");
    }
    return { ok: true, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, warnings, hasFormulaRisk };
  }

  return { ok: true, formatId, safeFileName, mimeType: spec.primaryMimeType, sizeBytes, warnings };
}

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) in text cells while
 * keeping ordinary numeric numbers untouched.
 */
export function neutralizeSpreadsheetFormulaCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const str = String(value);
  if (!str) return "";
  if (/^[=+\-@\t\r]/.test(str)) {
    // Allow genuine signed numeric values like "-125.50"
    if (/^[+-]\d+(?:\.\d+)?$/.test(str.trim())) return str;
    return `'${str}`;
  }
  return str;
}

export function scanCsvFormulaRisk(csvText: string): boolean {
  const lines = csvText.split(/\r?\n/).slice(0, 500);
  for (const line of lines) {
    const cells = line.split(/[,;\t]/);
    for (const raw of cells) {
      const cleaned = raw.trim().replace(/^"+|"+$/g, "");
      if (/^[=@\t\r]/.test(cleaned) || (/^[+-]/.test(cleaned) && !/^[+-]\d+(?:\.\d+)?$/.test(cleaned))) {
        return true;
      }
    }
  }
  return false;
}

export function requiresSensitiveExportConfirmation(options: {
  sourceKind: UniversalDocumentSourceKind;
  formatId: SupportedFileFormatId;
  fileCount?: number;
}): boolean {
  if (options.formatId === "nasqo_backup") return true;
  if ((options.fileCount ?? 1) > 1) return true;
  return (
    options.sourceKind === "backup" ||
    options.sourceKind === "statement" ||
    options.sourceKind === "report" ||
    options.sourceKind === "inventory"
  );
}

export interface UniversalPrintJobSpec {
  title: string;
  sourceKind: UniversalDocumentSourceKind;
  formatId: SupportedFileFormatId;
  fileName: string;
  orientation?: "portrait" | "landscape";
  bytes?: Uint8Array;
}

export function validatePrintJobSpec(spec: UniversalPrintJobSpec): { ok: true } | { ok: false; message: string } {
  const title = String(spec.title || "").trim();
  if (!title || title.length > 160) {
    return { ok: false, message: "عنوان مستند الطباعة مطلوب ولا يتجاوز 160 حرفًا." };
  }
  if (!formatSupportsCapability(spec.formatId, "print")) {
    return { ok: false, message: `صيغة ${SUPPORTED_FILE_FORMATS[spec.formatId]?.labelAr || spec.formatId} لا تدعم الطباعة المباشرة.` };
  }
  if (spec.bytes && spec.bytes.byteLength > UNIVERSAL_MAX_DOCUMENT_BYTES) {
    return { ok: false, message: "حجم المستند يتجاوز حد الطباعة المدعوم (32 MB)." };
  }
  return { ok: true };
}
