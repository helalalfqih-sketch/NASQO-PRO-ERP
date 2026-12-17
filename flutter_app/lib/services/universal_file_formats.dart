import 'dart:convert';
import 'dart:typed_data';

enum UniversalFileFormatId {
  pdf,
  xlsx,
  xls,
  csv,
  txt,
  json,
  xml,
  png,
  jpeg,
  webp,
  zip,
  nasqoBackup,
}

class UniversalFormatSpec {
  const UniversalFormatSpec({
    required this.id,
    required this.idWire,
    required this.labelAr,
    required this.extensions,
    required this.primaryExtension,
    required this.mimeTypes,
    required this.primaryMimeType,
    required this.maxBytes,
    required this.canPreview,
    required this.canShare,
    required this.canDownload,
    required this.canSaveAs,
    required this.canOpenWith,
    required this.canPrint,
    required this.canExport,
    required this.canImport,
    required this.canRestore,
    required this.canAttach,
    required this.canReceive,
  });

  final UniversalFileFormatId id;
  final String idWire;
  final String labelAr;
  final List<String> extensions;
  final String primaryExtension;
  final List<String> mimeTypes;
  final String primaryMimeType;
  final int maxBytes;
  final bool canPreview;
  final bool canShare;
  final bool canDownload;
  final bool canSaveAs;
  final bool canOpenWith;
  final bool canPrint;
  final bool canExport;
  final bool canImport;
  final bool canRestore;
  final bool canAttach;
  final bool canReceive;

  Map<String, dynamic> toJson() => {
        'id': idWire,
        'labelAr': labelAr,
        'extensions': extensions,
        'primaryExtension': primaryExtension,
        'primaryMimeType': primaryMimeType,
        'maxBytes': maxBytes,
        'capabilities': {
          'preview': canPreview,
          'share': canShare,
          'download': canDownload,
          'saveAs': canSaveAs,
          'openWith': canOpenWith,
          'print': canPrint,
          'export': canExport,
          'import': canImport,
          'restore': canRestore,
          'attach': canAttach,
          'receive': canReceive,
        },
      };
}

class FileInspectionResult {
  const FileInspectionResult({
    required this.ok,
    required this.format,
    required this.safeFileName,
    required this.mimeType,
    required this.sizeBytes,
    this.error,
    this.warnings = const [],
    this.zipEntries = const [],
  });

  final bool ok;
  final UniversalFormatSpec? format;
  final String safeFileName;
  final String mimeType;
  final int sizeBytes;
  final String? error;
  final List<String> warnings;
  final List<String> zipEntries;
}

class UniversalFileFormats {
  static const int maxDocumentBytes = 32 * 1024 * 1024;
  static const int maxBackupBytes = 128 * 1024 * 1024;
  static const int maxArchiveEntries = 500;
  static const int maxArchiveUncompressedBytes = 128 * 1024 * 1024;
  static const int maxArchiveRatio = 50;

  static const List<UniversalFormatSpec> all = [
    UniversalFormatSpec(
      id: UniversalFileFormatId.pdf,
      idWire: 'pdf',
      labelAr: 'مستند PDF',
      extensions: ['.pdf'],
      primaryExtension: '.pdf',
      mimeTypes: ['application/pdf'],
      primaryMimeType: 'application/pdf',
      maxBytes: maxDocumentBytes,
      canPreview: true,
      canShare: true,
      canDownload: true,
      canSaveAs: true,
      canOpenWith: true,
      canPrint: true,
      canExport: true,
      canImport: false,
      canRestore: false,
      canAttach: true,
      canReceive: true,
    ),
    UniversalFormatSpec(
      id: UniversalFileFormatId.xlsx,
      idWire: 'xlsx',
      labelAr: 'جدول Excel (XLSX)',
      extensions: ['.xlsx'],
      primaryExtension: '.xlsx',
      mimeTypes: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
      primaryMimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      maxBytes: maxDocumentBytes,
      canPreview: true,
      canShare: true,
      canDownload: true,
      canSaveAs: true,
      canOpenWith: true,
      canPrint: true,
      canExport: true,
      canImport: true,
      canRestore: false,
      canAttach: true,
      canReceive: true,
    ),
    UniversalFormatSpec(
      id: UniversalFileFormatId.xls,
      idWire: 'xls',
      labelAr: 'جدول Excel قديم (XLS)',
      extensions: ['.xls'],
      primaryExtension: '.xls',
      mimeTypes: ['application/vnd.ms-excel'],
      primaryMimeType: 'application/vnd.ms-excel',
      maxBytes: maxDocumentBytes,
      canPreview: true,
      canShare: true,
      canDownload: true,
      canSaveAs: true,
      canOpenWith: true,
      canPrint: false,
      canExport: false,
      canImport: true,
      canRestore: false,
      canAttach: true,
      canReceive: true,
    ),
    UniversalFormatSpec(
      id: UniversalFileFormatId.csv,
      idWire: 'csv',
      labelAr: 'ملف قيم مفصولة (CSV)',
      extensions: ['.csv', '.tsv'],
      primaryExtension: '.csv',
      mimeTypes: ['text/csv', 'text/tab-separated-values', 'application/csv'],
      primaryMimeType: 'text/csv',
      maxBytes: 16 * 1024 * 1024,
      canPreview: true,
      canShare: true,
      canDownload: true,
      canSaveAs: true,
      canOpenWith: true,
      canPrint: true,
      canExport: true,
      canImport: true,
      canRestore: false,
      canAttach: true,
      canReceive: true,
    ),
    UniversalFormatSpec(
      id: UniversalFileFormatId.txt,
      idWire: 'txt',
      labelAr: 'ملف نصي (TXT)',
      extensions: ['.txt'],
      primaryExtension: '.txt',
      mimeTypes: ['text/plain'],
      primaryMimeType: 'text/plain',
      maxBytes: 8 * 1024 * 1024,
      canPreview: true,
      canShare: true,
      canDownload: true,
      canSaveAs: true,
      canOpenWith: true,
      canPrint: true,
      canExport: true,
      canImport: true,
      canRestore: false,
      canAttach: true,
      canReceive: true,
    ),
    UniversalFormatSpec(
      id: UniversalFileFormatId.json,
      idWire: 'json',
      labelAr: 'بيانات JSON',
      extensions: ['.json'],
      primaryExtension: '.json',
      mimeTypes: ['application/json', 'text/json'],
      primaryMimeType: 'application/json',
      maxBytes: maxBackupBytes,
      canPreview: true,
      canShare: true,
      canDownload: true,
      canSaveAs: true,
      canOpenWith: true,
      canPrint: true,
      canExport: true,
      canImport: false,
      canRestore: true,
      canAttach: true,
      canReceive: true,
    ),
    UniversalFormatSpec(
      id: UniversalFileFormatId.xml,
      idWire: 'xml',
      labelAr: 'مستند XML',
      extensions: ['.xml'],
      primaryExtension: '.xml',
      mimeTypes: ['application/xml', 'text/xml'],
      primaryMimeType: 'application/xml',
      maxBytes: 16 * 1024 * 1024,
      canPreview: true,
      canShare: true,
      canDownload: true,
      canSaveAs: true,
      canOpenWith: true,
      canPrint: true,
      canExport: true,
      canImport: false,
      canRestore: false,
      canAttach: true,
      canReceive: true,
    ),
    UniversalFormatSpec(
      id: UniversalFileFormatId.png,
      idWire: 'png',
      labelAr: 'صورة PNG',
      extensions: ['.png'],
      primaryExtension: '.png',
      mimeTypes: ['image/png'],
      primaryMimeType: 'image/png',
      maxBytes: 24 * 1024 * 1024,
      canPreview: true,
      canShare: true,
      canDownload: true,
      canSaveAs: true,
      canOpenWith: true,
      canPrint: true,
      canExport: true,
      canImport: false,
      canRestore: false,
      canAttach: true,
      canReceive: true,
    ),
    UniversalFormatSpec(
      id: UniversalFileFormatId.jpeg,
      idWire: 'jpeg',
      labelAr: 'صورة JPEG',
      extensions: ['.jpg', '.jpeg'],
      primaryExtension: '.jpg',
      mimeTypes: ['image/jpeg'],
      primaryMimeType: 'image/jpeg',
      maxBytes: 24 * 1024 * 1024,
      canPreview: true,
      canShare: true,
      canDownload: true,
      canSaveAs: true,
      canOpenWith: true,
      canPrint: true,
      canExport: false,
      canImport: false,
      canRestore: false,
      canAttach: true,
      canReceive: true,
    ),
    UniversalFormatSpec(
      id: UniversalFileFormatId.webp,
      idWire: 'webp',
      labelAr: 'صورة WebP',
      extensions: ['.webp'],
      primaryExtension: '.webp',
      mimeTypes: ['image/webp'],
      primaryMimeType: 'image/webp',
      maxBytes: 24 * 1024 * 1024,
      canPreview: true,
      canShare: true,
      canDownload: true,
      canSaveAs: true,
      canOpenWith: true,
      canPrint: true,
      canExport: false,
      canImport: false,
      canRestore: false,
      canAttach: true,
      canReceive: true,
    ),
    UniversalFormatSpec(
      id: UniversalFileFormatId.zip,
      idWire: 'zip',
      labelAr: 'أرشيف مضغوط (ZIP)',
      extensions: ['.zip'],
      primaryExtension: '.zip',
      mimeTypes: ['application/zip', 'application/x-zip-compressed'],
      primaryMimeType: 'application/zip',
      maxBytes: 64 * 1024 * 1024,
      canPreview: true,
      canShare: true,
      canDownload: true,
      canSaveAs: true,
      canOpenWith: true,
      canPrint: false,
      canExport: true,
      canImport: false,
      canRestore: false,
      canAttach: true,
      canReceive: true,
    ),
    UniversalFormatSpec(
      id: UniversalFileFormatId.nasqoBackup,
      idWire: 'nasqo_backup',
      labelAr: 'نسخة NASQO الاحتياطية',
      extensions: ['.back', '.encrypted.back', '.sqlite', '.db', '.sql'],
      primaryExtension: '.back',
      mimeTypes: ['application/octet-stream', 'application/x-sqlite3', 'application/vnd.sqlite3'],
      primaryMimeType: 'application/octet-stream',
      maxBytes: maxBackupBytes,
      canPreview: true,
      canShare: true,
      canDownload: true,
      canSaveAs: true,
      canOpenWith: false,
      canPrint: false,
      canExport: true,
      canImport: false,
      canRestore: true,
      canAttach: false,
      canReceive: true,
    ),
  ];

  static const Set<String> _reservedPrivateNames = {
    'nasqo_pro_erp.db',
    'nasqo_pro_erp.db-wal',
    'nasqo_pro_erp.db-shm',
    'nasqo_pro_erp.db-journal',
    'nasqo_file_engine.db',
    'nasqo_file_engine.db-wal',
    'nasqo_file_engine.db-shm',
    '.htaccess',
    'desktop.ini',
  };

  static UniversalFormatSpec? byWireId(String? idWire) {
    if (idWire == null) return null;
    for (final spec in all) {
      if (spec.idWire == idWire) return spec;
    }
    return null;
  }

  static UniversalFormatSpec? detect(String fileName, [String? mimeType]) {
    final lower = fileName.trim().toLowerCase();
    for (final spec in all) {
      if (spec.extensions.any((ext) => lower.endsWith(ext))) {
        return spec;
      }
    }
    final cleanMime = (mimeType ?? '').trim().toLowerCase().split(';').first;
    if (cleanMime.isNotEmpty) {
      for (final spec in all) {
        if (spec.mimeTypes.contains(cleanMime)) return spec;
      }
    }
    return null;
  }

  static String sanitizeFileName(String rawName, {String fallbackExt = '.bin'}) {
    final cleaned = rawName
        .replaceAll(RegExp(r'[\u200E\u200F\u202A-\u202E\u2066-\u2069]'), '')
        .replaceAll(RegExp(r'[\x00-\x1f\x7f]'), '')
        .trim();
    final lastSegment = cleaned.split(RegExp(r'[\\/]')).last;
    var safe = lastSegment
        .replaceAll(RegExp(r'\.\.+'), '.')
        .replaceAll(RegExp(r'[<>:"|?*]'), '_')
        .replaceFirst(RegExp(r'^\.+'), '')
        .trim();
    if (safe.isEmpty) {
      final ext = fallbackExt.startsWith('.') ? fallbackExt : '.$fallbackExt';
      safe = 'nasqo-document$ext';
    }
    if (_reservedPrivateNames.contains(safe.toLowerCase())) {
      safe = 'external-$safe';
    }
    if (safe.length > 120) {
      final dot = safe.lastIndexOf('.');
      if (dot > 0 && safe.length - dot <= 16) {
        final ext = safe.substring(dot);
        safe = safe.substring(0, 120 - ext.length) + ext;
      } else {
        safe = safe.substring(0, 120);
      }
    }
    return safe;
  }

  static String resolveCollision(String desiredName, Iterable<String> existingNames) {
    final safe = sanitizeFileName(desiredName);
    final used = {for (final n in existingNames) n.toLowerCase()};
    if (!used.contains(safe.toLowerCase())) return safe;
    final dot = safe.lastIndexOf('.');
    final stem = dot > 0 ? safe.substring(0, dot) : safe;
    final ext = dot > 0 ? safe.substring(dot) : '';
    for (var i = 1; i <= 999; i++) {
      final candidate = '$stem ($i)$ext';
      if (!used.contains(candidate.toLowerCase())) return candidate;
    }
    return '$stem-${DateTime.now().millisecondsSinceEpoch}$ext';
  }

  static bool _startsWith(Uint8List bytes, int offset, List<int> sig) {
    if (bytes.length < offset + sig.length) return false;
    for (var i = 0; i < sig.length; i++) {
      if (bytes[offset + i] != sig[i]) return false;
    }
    return true;
  }

  static int _u16(Uint8List b, int off) => b[off] | (b[off + 1] << 8);
  static int _u32(Uint8List b, int off) =>
      b[off] | (b[off + 1] << 8) | (b[off + 2] << 16) | (b[off + 3] << 24);

  static ({bool valid, List<String> entries, String? error}) inspectZip(Uint8List bytes) {
    if (!_startsWith(bytes, 0, [0x50, 0x4B, 0x03, 0x04])) {
      return (valid: false, entries: const [], error: 'توقيع ملف ZIP/XLSX غير صالح أو تالف.');
    }
    var eocd = -1;
    final minScan = bytes.length > 65557 ? bytes.length - 65557 : 0;
    for (var i = bytes.length - 22; i >= minScan; i--) {
      if (bytes[i] == 0x50 && bytes[i + 1] == 0x4B && bytes[i + 2] == 0x05 && bytes[i + 3] == 0x06) {
        eocd = i;
        break;
      }
    }
    final entries = <String>[];
    var totalUncomp = 0;
    var totalComp = 0;

    if (eocd >= 0 && eocd + 22 <= bytes.length) {
      final count = _u16(bytes, eocd + 10);
      final cdSize = _u32(bytes, eocd + 12);
      final cdOffset = _u32(bytes, eocd + 16);
      if (count > maxArchiveEntries) {
        return (valid: false, entries: const [], error: 'الأرشيف يحتوي على أكثر من $maxArchiveEntries ملف.');
      }
      if (cdOffset + cdSize > bytes.length) {
        return (valid: false, entries: const [], error: 'فهرس الأرشيف غير مكتمل أو تالف.');
      }
      var pos = cdOffset;
      for (var i = 0; i < count && pos + 46 <= cdOffset + cdSize; i++) {
        if (!_startsWith(bytes, pos, [0x50, 0x4B, 0x01, 0x02])) {
          return (valid: false, entries: const [], error: 'رأس مدخل الأرشيف تالف.');
        }
        final comp = _u32(bytes, pos + 20);
        final uncomp = _u32(bytes, pos + 24);
        final nameLen = _u16(bytes, pos + 28);
        final extraLen = _u16(bytes, pos + 30);
        final commentLen = _u16(bytes, pos + 32);
        final extAttr = _u32(bytes, pos + 38);
        if (pos + 46 + nameLen > bytes.length) {
          return (valid: false, entries: const [], error: 'اسم ملف مبتور داخل الأرشيف.');
        }
        final name = utf8.decode(bytes.sublist(pos + 46, pos + 46 + nameLen), allowMalformed: true);
        if (name.isEmpty ||
            name.contains('..') ||
            name.startsWith('/') ||
            name.startsWith('\\') ||
            RegExp(r'^[A-Za-z]:').hasMatch(name) ||
            name.contains('\x00')) {
          return (valid: false, entries: const [], error: 'تم رفض الأرشيف لاحتوائه على مسار اختراق ($name).');
        }
        if (((extAttr >> 16) & 0xF000) == 0xA000) {
          return (valid: false, entries: const [], error: 'الأرشيف يحتوي على روابط رمزية غير مسموحة.');
        }
        totalComp += comp;
        totalUncomp += uncomp;
        if (totalUncomp > maxArchiveUncompressedBytes) {
          return (valid: false, entries: const [], error: 'الحجم غير المضغوط للأرشيف يتجاوز 128 MB.');
        }
        if (totalComp > 0 && totalUncomp > 1024 * 1024 && totalUncomp / totalComp > maxArchiveRatio) {
          return (valid: false, entries: const [], error: 'تم رفض الأرشيف لاشتباه تضخم الضغط (Zip Bomb).');
        }
        entries.add(name);
        pos += 46 + nameLen + extraLen + commentLen;
      }
    } else {
      var pos = 0;
      while (pos + 30 <= bytes.length && _startsWith(bytes, pos, [0x50, 0x4B, 0x03, 0x04])) {
        if (entries.length >= maxArchiveEntries) {
          return (valid: false, entries: const [], error: 'الأرشيف تجاوز عدد الملفات المسموح.');
        }
        final comp = _u32(bytes, pos + 18);
        final uncomp = _u32(bytes, pos + 22);
        final nameLen = _u16(bytes, pos + 26);
        final extraLen = _u16(bytes, pos + 28);
        if (pos + 30 + nameLen > bytes.length) break;
        final name = utf8.decode(bytes.sublist(pos + 30, pos + 30 + nameLen), allowMalformed: true);
        if (name.isEmpty || name.contains('..') || name.startsWith('/') || name.startsWith('\\')) {
          return (valid: false, entries: const [], error: 'تم رفض الأرشيف لوجود مسار غير آمن.');
        }
        totalComp += comp;
        totalUncomp += uncomp;
        if (totalUncomp > maxArchiveUncompressedBytes) {
          return (valid: false, entries: const [], error: 'الحجم غير المضغوط للأرشيف يتجاوز 128 MB.');
        }
        entries.add(name);
        pos += 30 + nameLen + extraLen + comp;
        if (comp == 0 && extraLen == 0 && nameLen == 0) break;
      }
    }
    final bad = entries.where((e) => RegExp(r'\.(apk|dex|so|exe|dll|bat|cmd|ps1)$', caseSensitive: false).hasMatch(e)).toList();
    if (bad.isNotEmpty) {
      return (valid: false, entries: const [], error: 'الأرشيف يحتوي على ملف تنفيذي غير مسموح (${bad.first}).');
    }
    return (valid: true, entries: entries, error: null);
  }

  static FileInspectionResult inspect(Uint8List bytes, String rawFileName, {String? claimedMime}) {
    final safeName = sanitizeFileName(rawFileName);
    if (bytes.isEmpty) {
      return FileInspectionResult(
        ok: false,
        format: null,
        safeFileName: safeName,
        mimeType: claimedMime ?? 'application/octet-stream',
        sizeBytes: 0,
        error: 'الملف فارغ؛ اختر ملفًا صالحًا.',
      );
    }
    final spec = detect(safeName, claimedMime);
    if (spec == null) {
      return FileInspectionResult(
        ok: false,
        format: null,
        safeFileName: safeName,
        mimeType: claimedMime ?? 'application/octet-stream',
        sizeBytes: bytes.length,
        error: 'صيغة الملف غير مدعومة في نسقو برو.',
      );
    }
    if (bytes.length > spec.maxBytes) {
      return FileInspectionResult(
        ok: false,
        format: spec,
        safeFileName: safeName,
        mimeType: spec.primaryMimeType,
        sizeBytes: bytes.length,
        error: 'حجم الملف يتجاوز الحد الأقصى المسموح لهذه الصيغة.',
      );
    }
    if (_startsWith(bytes, 0, [0x4D, 0x5A]) || _startsWith(bytes, 0, [0x7F, 0x45, 0x4C, 0x46])) {
      return FileInspectionResult(
        ok: false,
        format: spec,
        safeFileName: safeName,
        mimeType: spec.primaryMimeType,
        sizeBytes: bytes.length,
        error: 'تم رفض الملف لأن توقيعه يشير إلى ملف تنفيذي غير مصرح به.',
      );
    }

    switch (spec.id) {
      case UniversalFileFormatId.pdf:
        if (!_startsWith(bytes, 0, utf8.encode('%PDF-'))) {
          return FileInspectionResult(ok: false, format: spec, safeFileName: safeName, mimeType: spec.primaryMimeType, sizeBytes: bytes.length, error: 'توقيع PDF غير صالح.');
        }
        return FileInspectionResult(ok: true, format: spec, safeFileName: safeName, mimeType: spec.primaryMimeType, sizeBytes: bytes.length);
      case UniversalFileFormatId.png:
        if (!_startsWith(bytes, 0, [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])) {
          return FileInspectionResult(ok: false, format: spec, safeFileName: safeName, mimeType: spec.primaryMimeType, sizeBytes: bytes.length, error: 'توقيع PNG غير صالح.');
        }
        return FileInspectionResult(ok: true, format: spec, safeFileName: safeName, mimeType: spec.primaryMimeType, sizeBytes: bytes.length);
      case UniversalFileFormatId.jpeg:
        if (!_startsWith(bytes, 0, [0xFF, 0xD8, 0xFF])) {
          return FileInspectionResult(ok: false, format: spec, safeFileName: safeName, mimeType: spec.primaryMimeType, sizeBytes: bytes.length, error: 'توقيع JPEG غير صالح.');
        }
        return FileInspectionResult(ok: true, format: spec, safeFileName: safeName, mimeType: spec.primaryMimeType, sizeBytes: bytes.length);
      case UniversalFileFormatId.webp:
        if (!_startsWith(bytes, 0, utf8.encode('RIFF')) || !_startsWith(bytes, 8, utf8.encode('WEBP'))) {
          return FileInspectionResult(ok: false, format: spec, safeFileName: safeName, mimeType: spec.primaryMimeType, sizeBytes: bytes.length, error: 'توقيع WebP غير صالح.');
        }
        return FileInspectionResult(ok: true, format: spec, safeFileName: safeName, mimeType: spec.primaryMimeType, sizeBytes: bytes.length);
      case UniversalFileFormatId.zip:
      case UniversalFileFormatId.xlsx:
        final zip = inspectZip(bytes);
        if (!zip.valid) {
          return FileInspectionResult(ok: false, format: spec, safeFileName: safeName, mimeType: spec.primaryMimeType, sizeBytes: bytes.length, error: zip.error);
        }
        return FileInspectionResult(ok: true, format: spec, safeFileName: safeName, mimeType: spec.primaryMimeType, sizeBytes: bytes.length, zipEntries: zip.entries);
      case UniversalFileFormatId.xls:
        if (!_startsWith(bytes, 0, [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1])) {
          final sample = utf8.decode(bytes.sublist(0, bytes.length > 256 ? 256 : bytes.length), allowMalformed: true).trimLeft();
          if (!sample.startsWith('<html') && !sample.startsWith('<HTML') && !sample.startsWith('<?xml')) {
            return FileInspectionResult(ok: false, format: spec, safeFileName: safeName, mimeType: spec.primaryMimeType, sizeBytes: bytes.length, error: 'توقيع XLS غير صالح.');
          }
          if (RegExp(r'<!\s*(DOCTYPE|ENTITY)\b', caseSensitive: false).hasMatch(sample)) {
            return FileInspectionResult(ok: false, format: spec, safeFileName: safeName, mimeType: spec.primaryMimeType, sizeBytes: bytes.length, error: 'تم رفض الملف لاحتوائه على إعلان كيان XML غير آمن.');
          }
        }
        return FileInspectionResult(ok: true, format: spec, safeFileName: safeName, mimeType: spec.primaryMimeType, sizeBytes: bytes.length);
      case UniversalFileFormatId.nasqoBackup:
        final isSqlite = _startsWith(bytes, 0, [...utf8.encode('SQLite format 3'), 0]);
        if (isSqlite) {
          return FileInspectionResult(ok: true, format: spec, safeFileName: safeName, mimeType: 'application/x-sqlite3', sizeBytes: bytes.length);
        }
        final head = utf8.decode(bytes.sublist(0, bytes.length > 1024 ? 1024 : bytes.length), allowMalformed: true).trimLeft();
        if (head.startsWith('{') || head.startsWith('--') || RegExp(r'CREATE\s+TABLE|INSERT\s+INTO', caseSensitive: false).hasMatch(head)) {
          return FileInspectionResult(ok: true, format: spec, safeFileName: safeName, mimeType: spec.primaryMimeType, sizeBytes: bytes.length);
        }
        return FileInspectionResult(ok: false, format: spec, safeFileName: safeName, mimeType: spec.primaryMimeType, sizeBytes: bytes.length, error: 'صيغة النسخة الاحتياطية غير معروفة أو تالفة.');
      case UniversalFileFormatId.csv:
      case UniversalFileFormatId.txt:
      case UniversalFileFormatId.json:
      case UniversalFileFormatId.xml:
        if (_startsWith(bytes, 0, utf8.encode('%PDF-')) || _startsWith(bytes, 0, [0x50, 0x4B, 0x03, 0x04])) {
          return FileInspectionResult(ok: false, format: spec, safeFileName: safeName, mimeType: spec.primaryMimeType, sizeBytes: bytes.length, error: 'امتداد الملف النصي لا يطابق محتواه.');
        }
        final text = utf8.decode(bytes, allowMalformed: true);
        if (text.contains('\x00')) {
          return FileInspectionResult(ok: false, format: spec, safeFileName: safeName, mimeType: spec.primaryMimeType, sizeBytes: bytes.length, error: 'الملف النصي يحتوي على بايتات ثنائية غير صالحة.');
        }
        if (spec.id == UniversalFileFormatId.json) {
          try {
            jsonDecode(text);
          } catch (_) {
            return FileInspectionResult(ok: false, format: spec, safeFileName: safeName, mimeType: spec.primaryMimeType, sizeBytes: bytes.length, error: 'بنية JSON غير صالحة.');
          }
        }
        if (spec.id == UniversalFileFormatId.xml) {
          if (RegExp(r'<!\s*(DOCTYPE|ENTITY)\b', caseSensitive: false).hasMatch(text)) {
            return FileInspectionResult(ok: false, format: spec, safeFileName: safeName, mimeType: spec.primaryMimeType, sizeBytes: bytes.length, error: 'تم رفض ملف XML لاحتوائه على DOCTYPE أو ENTITY (حماية XXE).');
          }
          final trimmed = text.trim();
          if (!trimmed.startsWith('<') || !trimmed.endsWith('>')) {
            return FileInspectionResult(ok: false, format: spec, safeFileName: safeName, mimeType: spec.primaryMimeType, sizeBytes: bytes.length, error: 'بنية مستند XML غير صالحة.');
          }
        }
        return FileInspectionResult(ok: true, format: spec, safeFileName: safeName, mimeType: spec.primaryMimeType, sizeBytes: bytes.length);
    }
  }
}
