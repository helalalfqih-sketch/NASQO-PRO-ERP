package com.indexesstore.nasqo_pro_erp;

import java.io.File;
import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.URI;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Pure Java security policy for NASQO Universal File & Share Engine 360.
 * Enforces filename hygiene, MIME/signature alignment, XML XXE rejection,
 * ZIP-slip/zip-bomb protection, private-DB isolation, and SSRF-safe HTTPS downloads.
 */
public final class NasqoFileSecurityPolicy {
    public static final long MAX_DOCUMENT_BYTES = 32L * 1024L * 1024L;
    public static final long MAX_BACKUP_BYTES = 128L * 1024L * 1024L;
    public static final int MAX_ARCHIVE_ENTRIES = 500;
    public static final long MAX_ARCHIVE_UNCOMPRESSED_BYTES = 128L * 1024L * 1024L;
    public static final int MAX_ARCHIVE_RATIO = 50;

    private static final Pattern BIDI_AND_CONTROL = Pattern.compile("[\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069\\x00-\\x1F\\x7F]");
    private static final Pattern XML_XXE = Pattern.compile("<!\\s*(DOCTYPE|ENTITY)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern DANGEROUS_ARCHIVE_EXT = Pattern.compile(".*\\.(apk|dex|so|exe|dll|bat|cmd|ps1|sh)$", Pattern.CASE_INSENSITIVE);
    private static final Pattern WINDOWS_DRIVE = Pattern.compile("^[A-Za-z]:.*");

    private static final Set<String> RESERVED_PRIVATE_NAMES = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "nasqo_pro_erp.db",
            "nasqo_pro_erp.db-wal",
            "nasqo_pro_erp.db-shm",
            "nasqo_pro_erp.db-journal",
            "nasqo_file_engine.db",
            "nasqo_file_engine.db-wal",
            "nasqo_file_engine.db-shm",
            ".htaccess",
            "desktop.ini"
    )));

    private static final Map<String, Set<String>> MIME_TO_EXTENSIONS;
    static {
        Map<String, Set<String>> m = new HashMap<>();
        m.put("application/pdf", setOf(".pdf"));
        m.put("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", setOf(".xlsx"));
        m.put("application/vnd.ms-excel", setOf(".xls"));
        m.put("text/csv", setOf(".csv", ".tsv"));
        m.put("text/tab-separated-values", setOf(".tsv", ".csv"));
        m.put("application/csv", setOf(".csv"));
        m.put("text/plain", setOf(".txt", ".csv", ".sql"));
        m.put("application/json", setOf(".json", ".back"));
        m.put("text/json", setOf(".json"));
        m.put("application/xml", setOf(".xml"));
        m.put("text/xml", setOf(".xml"));
        m.put("image/png", setOf(".png"));
        m.put("image/jpeg", setOf(".jpg", ".jpeg"));
        m.put("image/webp", setOf(".webp"));
        m.put("application/zip", setOf(".zip"));
        m.put("application/x-zip-compressed", setOf(".zip"));
        m.put("application/octet-stream", setOf(".back", ".encrypted.back", ".sqlite", ".db", ".sql", ".xlsx", ".xls", ".zip"));
        m.put("application/x-sqlite3", setOf(".sqlite", ".db", ".back"));
        m.put("application/vnd.sqlite3", setOf(".sqlite", ".db", ".back"));
        MIME_TO_EXTENSIONS = Collections.unmodifiableMap(m);
    }

    private static Set<String> setOf(String... items) {
        return Collections.unmodifiableSet(new HashSet<>(Arrays.asList(items)));
    }

    private NasqoFileSecurityPolicy() {}

    public static String sanitizeFileName(String rawName, String fallbackExt) {
        String cleaned = BIDI_AND_CONTROL.matcher(rawName == null ? "" : rawName).replaceAll("").trim();
        String[] parts = cleaned.split("[\\\\/]");
        String base = parts.length == 0 ? "" : parts[parts.length - 1];
        base = base.replaceAll("\\.\\.+", ".")
                .replaceAll("[<>:\"|?*]", "_")
                .replaceAll("^\\.+", "")
                .trim();
        if (base.isEmpty()) {
            String ext = (fallbackExt == null || fallbackExt.isEmpty()) ? ".bin"
                    : (fallbackExt.startsWith(".") ? fallbackExt : "." + fallbackExt);
            base = "nasqo-document" + ext;
        }
        if (RESERVED_PRIVATE_NAMES.contains(base.toLowerCase(Locale.ROOT))) {
            base = "external-" + base;
        }
        if (base.length() > 120) {
            int dot = base.lastIndexOf('.');
            if (dot > 0 && base.length() - dot <= 16) {
                String ext = base.substring(dot);
                base = base.substring(0, 120 - ext.length()) + ext;
            } else {
                base = base.substring(0, 120);
            }
        }
        return base;
    }

    public static String resolveCollision(String desiredName, Set<String> existingLowerNames) {
        String safe = sanitizeFileName(desiredName, ".bin");
        if (existingLowerNames == null || !existingLowerNames.contains(safe.toLowerCase(Locale.ROOT))) {
            return safe;
        }
        int dot = safe.lastIndexOf('.');
        String stem = dot > 0 ? safe.substring(0, dot) : safe;
        String ext = dot > 0 ? safe.substring(dot) : "";
        for (int i = 1; i <= 999; i++) {
            String candidate = stem + " (" + i + ")" + ext;
            if (!existingLowerNames.contains(candidate.toLowerCase(Locale.ROOT))) {
                return candidate;
            }
        }
        return stem + "-" + System.currentTimeMillis() + ext;
    }

    public static String detectExtension(String fileName) {
        String lower = fileName == null ? "" : fileName.trim().toLowerCase(Locale.ROOT);
        if (lower.endsWith(".encrypted.back")) return ".encrypted.back";
        int dot = lower.lastIndexOf('.');
        return dot >= 0 ? lower.substring(dot) : "";
    }

    public static String canonicalMimeForFile(String fileName, String claimedMime) {
        String ext = detectExtension(fileName);
        switch (ext) {
            case ".pdf": return "application/pdf";
            case ".xlsx": return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
            case ".xls": return "application/vnd.ms-excel";
            case ".csv": return "text/csv";
            case ".tsv": return "text/tab-separated-values";
            case ".txt": return "text/plain";
            case ".json": return "application/json";
            case ".xml": return "application/xml";
            case ".png": return "image/png";
            case ".jpg":
            case ".jpeg": return "image/jpeg";
            case ".webp": return "image/webp";
            case ".zip": return "application/zip";
            case ".sqlite":
            case ".db": return "application/x-sqlite3";
            case ".back":
            case ".encrypted.back":
            case ".sql": return "application/octet-stream";
            default:
                String clean = claimedMime == null ? "" : claimedMime.trim().toLowerCase(Locale.ROOT).split(";")[0];
                return MIME_TO_EXTENSIONS.containsKey(clean) ? clean : "";
        }
    }

    public static boolean isSupportedMimeAndFile(String fileName, String claimedMime) {
        String ext = detectExtension(fileName);
        if (ext.isEmpty()) return false;
        String canonical = canonicalMimeForFile(fileName, claimedMime);
        if (canonical.isEmpty()) return false;
        if (claimedMime != null && !claimedMime.trim().isEmpty()) {
            String clean = claimedMime.trim().toLowerCase(Locale.ROOT).split(";")[0];
            if (!"*/*".equals(clean) && !"application/octet-stream".equals(clean)) {
                Set<String> allowed = MIME_TO_EXTENSIONS.get(clean);
                if (allowed != null && !allowed.contains(ext)) {
                    return false;
                }
            }
        }
        return true;
    }

    public static long maxBytesForExtension(String ext) {
        if (".back".equals(ext) || ".encrypted.back".equals(ext) || ".sqlite".equals(ext) || ".db".equals(ext) || ".sql".equals(ext) || ".json".equals(ext)) {
            return MAX_BACKUP_BYTES;
        }
        if (".zip".equals(ext)) return 64L * 1024L * 1024L;
        if (".png".equals(ext) || ".jpg".equals(ext) || ".jpeg".equals(ext) || ".webp".equals(ext)) return 24L * 1024L * 1024L;
        if (".csv".equals(ext) || ".tsv".equals(ext) || ".xml".equals(ext)) return 16L * 1024L * 1024L;
        if (".txt".equals(ext)) return 8L * 1024L * 1024L;
        return MAX_DOCUMENT_BYTES;
    }

    private static boolean startsWith(byte[] data, int offset, byte[] prefix) {
        if (data == null || data.length < offset + prefix.length) return false;
        for (int i = 0; i < prefix.length; i++) {
            if (data[offset + i] != prefix[i]) return false;
        }
        return true;
    }

    private static int u16(byte[] b, int off) {
        return (b[off] & 0xFF) | ((b[off + 1] & 0xFF) << 8);
    }

    private static long u32(byte[] b, int off) {
        return ((long) (b[off] & 0xFF))
                | (((long) (b[off + 1] & 0xFF)) << 8)
                | (((long) (b[off + 2] & 0xFF)) << 16)
                | (((long) (b[off + 3] & 0xFF)) << 24);
    }

    public static String validateContentSafety(byte[] bytes, String fileName) {
        if (bytes == null || bytes.length == 0) return "الملف فارغ؛ اختر ملفًا صالحًا.";
        String ext = detectExtension(fileName);
        if (bytes.length > maxBytesForExtension(ext)) return "حجم الملف يتجاوز الحد الأقصى المدعوم لهذه الصيغة.";
        // Reject MZ / ELF executables regardless of extension
        if (startsWith(bytes, 0, new byte[]{0x4D, 0x5A}) || startsWith(bytes, 0, new byte[]{0x7F, 0x45, 0x4C, 0x46})) {
            return "تم رفض الملف لأن توقيعه يشير إلى ملف تنفيذي غير مصرح به.";
        }
        switch (ext) {
            case ".pdf":
                return startsWith(bytes, 0, "%PDF-".getBytes(StandardCharsets.US_ASCII)) ? null : "توقيع ملف PDF غير صالح.";
            case ".png":
                return startsWith(bytes, 0, new byte[]{(byte) 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}) ? null : "توقيع صورة PNG غير صالح.";
            case ".jpg":
            case ".jpeg":
                return startsWith(bytes, 0, new byte[]{(byte) 0xFF, (byte) 0xD8, (byte) 0xFF}) ? null : "توقيع صورة JPEG غير صالح.";
            case ".webp":
                return (startsWith(bytes, 0, "RIFF".getBytes(StandardCharsets.US_ASCII))
                        && startsWith(bytes, 8, "WEBP".getBytes(StandardCharsets.US_ASCII))) ? null : "توقيع صورة WebP غير صالح.";
            case ".zip":
            case ".xlsx":
                return inspectZipBytes(bytes);
            case ".xls": {
                if (startsWith(bytes, 0, new byte[]{(byte) 0xD0, (byte) 0xCF, 0x11, (byte) 0xE0, (byte) 0xA1, (byte) 0xB1, 0x1A, (byte) 0xE1})) {
                    return null;
                }
                String head = new String(bytes, 0, Math.min(bytes.length, 512), StandardCharsets.UTF_8).trim();
                if (!head.startsWith("<html") && !head.startsWith("<HTML") && !head.startsWith("<?xml")) {
                    return "توقيع ملف XLS غير صالح.";
                }
                if (XML_XXE.matcher(head).find()) return "تم رفض ملف XLS لاحتوائه على إعلان كيان XML غير آمن.";
                return null;
            }
            case ".xml": {
                if (startsWith(bytes, 0, new byte[]{0x50, 0x4B, 0x03, 0x04}) || startsWith(bytes, 0, "%PDF-".getBytes(StandardCharsets.US_ASCII))) {
                    return "امتداد XML لا يطابق محتوى الملف.";
                }
                String text = new String(bytes, StandardCharsets.UTF_8);
                if (text.indexOf('\0') >= 0) return "ملف XML يحتوي على بايتات ثنائية غير صالحة.";
                if (XML_XXE.matcher(text).find()) return "تم رفض ملف XML لاحتوائه على DOCTYPE أو ENTITY (حماية XXE).";
                String trimmed = text.trim();
                if (!trimmed.startsWith("<") || !trimmed.endsWith(">")) return "بنية مستند XML غير صالحة.";
                return null;
            }
            case ".json": {
                String text = new String(bytes, StandardCharsets.UTF_8).trim();
                if (text.indexOf('\0') >= 0 || !(text.startsWith("{") || text.startsWith("["))) {
                    return "بنية ملف JSON غير صالحة.";
                }
                return null;
            }
            case ".csv":
            case ".tsv":
            case ".txt": {
                if (startsWith(bytes, 0, new byte[]{0x50, 0x4B, 0x03, 0x04}) || startsWith(bytes, 0, "%PDF-".getBytes(StandardCharsets.US_ASCII))) {
                    return "امتداد الملف النصي لا يطابق محتواه الفعلي.";
                }
                for (int i = 0; i < Math.min(bytes.length, 8192); i++) {
                    if (bytes[i] == 0) return "الملف النصي يحتوي على بايتات ثنائية غير صالحة.";
                }
                return null;
            }
            case ".back":
            case ".encrypted.back":
            case ".sqlite":
            case ".db":
            case ".sql": {
                byte[] sqliteSig = "SQLite format 3\0".getBytes(StandardCharsets.US_ASCII);
                if (startsWith(bytes, 0, sqliteSig)) return null;
                String head = new String(bytes, 0, Math.min(bytes.length, 1024), StandardCharsets.UTF_8).trim();
                if (head.startsWith("{") || head.startsWith("--") || head.toUpperCase(Locale.ROOT).contains("CREATE TABLE") || head.toUpperCase(Locale.ROOT).contains("INSERT INTO")) {
                    return null;
                }
                return "صيغة النسخة الاحتياطية غير معروفة أو تالفة.";
            }
            default:
                return "صيغة الملف غير مدعومة.";
        }
    }

    public static String inspectZipBytes(byte[] bytes) {
        if (!startsWith(bytes, 0, new byte[]{0x50, 0x4B, 0x03, 0x04})) {
            return "توقيع ملف ZIP/XLSX غير صالح أو تالف.";
        }
        int eocd = -1;
        int minScan = Math.max(0, bytes.length - 65557);
        for (int i = bytes.length - 22; i >= minScan; i--) {
            if (bytes[i] == 0x50 && bytes[i + 1] == 0x4B && bytes[i + 2] == 0x05 && bytes[i + 3] == 0x06) {
                eocd = i;
                break;
            }
        }
        List<String> entries = new ArrayList<>();
        long totalComp = 0;
        long totalUncomp = 0;

        if (eocd >= 0 && eocd + 22 <= bytes.length) {
            int count = u16(bytes, eocd + 10);
            long cdSize = u32(bytes, eocd + 12);
            long cdOffset = u32(bytes, eocd + 16);
            if (count > MAX_ARCHIVE_ENTRIES) return "الأرشيف يحتوي على أكثر من " + MAX_ARCHIVE_ENTRIES + " ملف.";
            if (cdOffset + cdSize > bytes.length) return "فهرس الأرشيف غير مكتمل أو تالف.";
            int pos = (int) cdOffset;
            long end = cdOffset + cdSize;
            for (int i = 0; i < count && pos + 46 <= end; i++) {
                if (!startsWith(bytes, pos, new byte[]{0x50, 0x4B, 0x01, 0x02})) return "رأس مدخل الأرشيف تالف.";
                long comp = u32(bytes, pos + 20);
                long uncomp = u32(bytes, pos + 24);
                int nameLen = u16(bytes, pos + 28);
                int extraLen = u16(bytes, pos + 30);
                int commentLen = u16(bytes, pos + 32);
                long extAttr = u32(bytes, pos + 38);
                if (pos + 46 + nameLen > bytes.length) return "اسم ملف داخل الأرشيف مبتور.";
                String name = new String(bytes, pos + 46, nameLen, StandardCharsets.UTF_8);
                if (isUnsafeArchiveEntryName(name)) {
                    return "تم رفض الأرشيف لوجود مسار اختراق (" + name + ").";
                }
                if (((extAttr >> 16) & 0xF000L) == 0xA000L) {
                    return "الأرشيف يحتوي على روابط رمزية غير مسموحة.";
                }
                totalComp += comp;
                totalUncomp += uncomp;
                if (totalUncomp > MAX_ARCHIVE_UNCOMPRESSED_BYTES) return "الحجم غير المضغوط للأرشيف يتجاوز 128 MB.";
                if (totalComp > 0 && totalUncomp > 1024L * 1024L && (totalUncomp / totalComp) > MAX_ARCHIVE_RATIO) {
                    return "تم رفض الأرشيف لاشتباه تضخم الضغط (Zip Bomb).";
                }
                entries.add(name);
                pos += 46 + nameLen + extraLen + commentLen;
            }
        } else {
            int pos = 0;
            while (pos + 30 <= bytes.length && startsWith(bytes, pos, new byte[]{0x50, 0x4B, 0x03, 0x04})) {
                if (entries.size() >= MAX_ARCHIVE_ENTRIES) return "الأرشيف تجاوز الحد المسموح للملفات.";
                long comp = u32(bytes, pos + 18);
                long uncomp = u32(bytes, pos + 22);
                int nameLen = u16(bytes, pos + 26);
                int extraLen = u16(bytes, pos + 28);
                if (pos + 30 + nameLen > bytes.length) break;
                String name = new String(bytes, pos + 30, nameLen, StandardCharsets.UTF_8);
                if (isUnsafeArchiveEntryName(name)) return "تم رفض الأرشيف لوجود مسار غير آمن.";
                totalComp += comp;
                totalUncomp += uncomp;
                if (totalUncomp > MAX_ARCHIVE_UNCOMPRESSED_BYTES) return "الحجم غير المضغوط للأرشيف يتجاوز 128 MB.";
                entries.add(name);
                pos += 30 + nameLen + extraLen + (int) comp;
                if (comp == 0 && extraLen == 0 && nameLen == 0) break;
            }
        }
        for (String name : entries) {
            if (DANGEROUS_ARCHIVE_EXT.matcher(name).matches()) {
                return "الأرشيف يحتوي على ملف تنفيذي غير مسموح (" + name + ").";
            }
        }
        return null;
    }

    private static boolean isUnsafeArchiveEntryName(String name) {
        return name == null || name.isEmpty() || name.contains("..") || name.startsWith("/") || name.startsWith("\\")
                || WINDOWS_DRIVE.matcher(name).matches() || name.indexOf('\0') >= 0;
    }

    public static boolean isBlockedAppPrivatePath(String canonicalPath, String appDataDir) {
        if (canonicalPath == null || canonicalPath.isEmpty()) return true;
        String lower = canonicalPath.toLowerCase(Locale.ROOT);
        if (lower.contains("nasqo_pro_erp.db") || lower.contains("nasqo_file_engine.db") || lower.contains("shared_prefs")) {
            return true;
        }
        if (appDataDir != null && !appDataDir.isEmpty()) {
            String normalizedApp = appDataDir.endsWith(File.separator) ? appDataDir : appDataDir + File.separator;
            String databasesPrefix = normalizedApp + "databases" + File.separator;
            if (canonicalPath.startsWith(databasesPrefix)) return true;
        }
        return false;
    }

    public static boolean isRejectedSelfOwnedUri(int fileUid, int myUid, boolean isExplicitAppExport) {
        return fileUid >= 0 && fileUid == myUid && !isExplicitAppExport;
    }

    public static boolean allowsHttpsDownloadUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.length() > 2048) return false;
        try {
            URI uri = new URI(rawUrl.trim());
            if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
            String host = uri.getHost();
            if (host == null || host.isEmpty()) return false;
            if (uri.getUserInfo() != null) return false;
            int port = uri.getPort();
            if (port != -1 && port != 443) return false;
            String lowerHost = host.toLowerCase(Locale.ROOT);
            if ("localhost".equals(lowerHost) || lowerHost.endsWith(".local") || lowerHost.endsWith(".internal")) {
                return false;
            }
            return true;
        } catch (URISyntaxException e) {
            return false;
        }
    }

    public static boolean isPublicRoutableAddress(InetAddress addr) {
        if (addr == null) return false;
        if (addr.isAnyLocalAddress() || addr.isLoopbackAddress() || addr.isLinkLocalAddress()
                || addr.isSiteLocalAddress() || addr.isMulticastAddress()) {
            return false;
        }
        byte[] raw = addr.getAddress();
        if (addr instanceof Inet4Address && raw.length == 4) {
            int b0 = raw[0] & 0xFF;
            int b1 = raw[1] & 0xFF;
            // 0.0.0.0/8, 100.64.0.0/10 (CGNAT), 169.254.0.0/16, 192.0.0.0/24, 198.18.0.0/15, 224.0.0.0/4+
            if (b0 == 0 || b0 == 10 || b0 == 127 || b0 >= 224) return false;
            if (b0 == 100 && (b1 >= 64 && b1 <= 127)) return false;
            if (b0 == 169 && b1 == 254) return false;
            if (b0 == 172 && (b1 >= 16 && b1 <= 31)) return false;
            if (b0 == 192 && b1 == 168) return false;
            if (b0 == 198 && (b1 == 18 || b1 == 19)) return false;
        } else if (addr instanceof Inet6Address && raw.length == 16) {
            int b0 = raw[0] & 0xFF;
            // Unique Local Address fc00::/7
            if ((b0 & 0xFE) == 0xFC) return false;
        }
        return true;
    }
}
