import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:flutter/services.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';

import 'universal_file_formats.dart';

/// Isolated, offline-first file management, sharing, receiving, download,
/// attachment, and transfer-history engine for Android.
///
/// Uses a dedicated SQLite database (`nasqo_file_engine.db`) completely separate
/// from `nasqo_pro_erp.db` so file operations never alter accounting tables,
/// backup fingerprints, or schema v11 integrity.
class UniversalFileEngine {
  UniversalFileEngine({
    String? databasePath,
    Future<({String vaultPath, String stagingPath})> Function()? pathsProvider,
    Future<dynamic> Function(String method, Map<String, dynamic> args)? nativeInvoke,
  })  : _customDbPath = databasePath,
        _pathsProvider = pathsProvider ?? _defaultPathsProvider,
        _nativeInvoke = nativeInvoke ?? _defaultNativeInvoke;

  static const _methodChannel = MethodChannel('nasqo/file_engine');
  static const _eventChannel = EventChannel('nasqo/file_engine_events');
  static const String dbName = 'nasqo_file_engine.db';
  static const int maxUploadChunkBytes = 20 * 1024;
  static const int maxReadChunkBytes = 192 * 1024;

  final String? _customDbPath;
  final Future<({String vaultPath, String stagingPath})> Function() _pathsProvider;
  final Future<dynamic> Function(String method, Map<String, dynamic> args) _nativeInvoke;

  Database? _db;
  String? _vaultPath;
  String? _stagingPath;
  final Map<String, _UploadSession> _uploads = {};
  StreamSubscription<dynamic>? _nativeEventSub;

  static Future<({String vaultPath, String stagingPath})> _defaultPathsProvider() async {
    final map = await _methodChannel.invokeMapMethod<String, dynamic>('getPaths');
    if (map == null || map['vaultPath'] is! String || map['stagingPath'] is! String) {
      throw StateError('مسارات تخزين الملفات المحلية غير متاحة.');
    }
    return (vaultPath: map['vaultPath'] as String, stagingPath: map['stagingPath'] as String);
  }

  static Future<dynamic> _defaultNativeInvoke(String method, Map<String, dynamic> args) {
    return _methodChannel.invokeMethod<dynamic>(method, args);
  }

  void listenNativeEvents(void Function(String type, Map<String, dynamic> payload) onEvent) {
    _nativeEventSub?.cancel();
    _nativeEventSub = _eventChannel.receiveBroadcastStream().listen((raw) {
      if (raw is Map) {
        final type = raw['type']?.toString() ?? '';
        final payload = raw['payload'] is Map ? Map<String, dynamic>.from(raw['payload'] as Map) : <String, dynamic>{};
        onEvent(type, payload);
      }
    }, onError: (_) {});
  }

  Future<void> dispose() async {
    await _nativeEventSub?.cancel();
    _nativeEventSub = null;
    for (final s in _uploads.values.toList()) {
      await s.closeAndDelete();
    }
    _uploads.clear();
    await _db?.close();
    _db = null;
  }

  Future<void> _ensurePaths() async {
    if (_vaultPath != null && _stagingPath != null) return;
    final resolved = await _pathsProvider();
    _vaultPath = resolved.vaultPath;
    _stagingPath = resolved.stagingPath;
    await Directory(_vaultPath!).create(recursive: true);
    await Directory(_stagingPath!).create(recursive: true);
  }

  Future<Database> get database async {
    if (_db?.isOpen == true) return _db!;
    final path = _customDbPath ?? p.join(await getDatabasesPath(), dbName);
    _db = await openDatabase(
      path,
      version: 1,
      onConfigure: (db) async {
        await db.execute('PRAGMA foreign_keys = ON');
      },
      onCreate: (db, _) async {
        await db.execute('''
          CREATE TABLE managed_files (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            bucket TEXT NOT NULL,
            file_name TEXT NOT NULL,
            mime_type TEXT NOT NULL,
            format_id TEXT NOT NULL,
            size_bytes INTEGER NOT NULL,
            sha256 TEXT NOT NULL,
            vault_path TEXT NOT NULL,
            source_origin TEXT NOT NULL,
            entity_type TEXT,
            entity_id TEXT,
            status TEXT NOT NULL,
            sensitive INTEGER NOT NULL DEFAULT 0,
            duplicate_of_id TEXT,
            metadata_json TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          )
        ''');
        await db.execute('CREATE INDEX idx_managed_files_ws_bucket ON managed_files(workspace_id, bucket, created_at DESC)');
        await db.execute('CREATE INDEX idx_managed_files_sha ON managed_files(workspace_id, sha256)');
        await db.execute('CREATE INDEX idx_managed_files_entity ON managed_files(workspace_id, entity_type, entity_id)');

        await db.execute('''
          CREATE TABLE file_transfers (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            direction TEXT NOT NULL,
            file_id TEXT,
            file_name TEXT NOT NULL,
            mime_type TEXT NOT NULL,
            size_bytes INTEGER NOT NULL,
            transferred_bytes INTEGER NOT NULL,
            destination_kind TEXT NOT NULL,
            destination_uri TEXT,
            status TEXT NOT NULL,
            error_message TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          )
        ''');
        await db.execute('CREATE INDEX idx_file_transfers_ws ON file_transfers(workspace_id, created_at DESC)');

        await db.execute('''
          CREATE TABLE storage_destinations (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            kind TEXT NOT NULL,
            label TEXT NOT NULL,
            uri TEXT,
            available INTEGER NOT NULL DEFAULT 1,
            revoked INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL
          )
        ''');

        await db.execute('''
          CREATE TABLE file_diagnostics (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            severity TEXT NOT NULL,
            category TEXT NOT NULL,
            file_name TEXT NOT NULL,
            message TEXT NOT NULL,
            created_at TEXT NOT NULL
          )
        ''');
      },
    );
    await recoverInterruptedTransfers();
    return _db!;
  }

  Future<int> recoverInterruptedTransfers() async {
    final db = _db;
    if (db == null || !db.isOpen) return 0;
    final now = DateTime.now().toUtc().toIso8601String();
    final updated = await db.update(
      'file_transfers',
      {
        'status': 'interrupted',
        'error_message': 'توقف النقل بسبب إعادة تشغيل التطبيق؛ يمكنك إعادة المحاولة.',
        'updated_at': now,
      },
      where: "status IN ('running', 'in_progress')",
    );
    try {
      await _ensurePaths();
    } catch (_) {}
    if (_stagingPath != null) {
      final stagingDir = Directory(_stagingPath!);
      if (await stagingDir.exists()) {
        await for (final entity in stagingDir.list(followLinks: false)) {
          if (entity.path.endsWith('.part') || entity.path.contains('upload-')) {
            try {
              await entity.delete(recursive: true);
            } catch (_) {}
          }
        }
      }
    }
    return updated;
  }

  Future<void> _recordDiagnostic(
    Database db,
    String workspaceId,
    String severity,
    String category,
    String fileName,
    String message,
  ) async {
    await db.insert('file_diagnostics', {
      'id': _randomId('diag'),
      'workspace_id': workspaceId,
      'severity': severity,
      'category': category,
      'file_name': fileName,
      'message': message,
      'created_at': DateTime.now().toUtc().toIso8601String(),
    });
  }

  Future<List<Map<String, dynamic>>> drainNativeInbound(String workspaceId) async {
    final raw = await _nativeInvoke('drainPendingInboundIntents', {});
    if (raw is! List || raw.isEmpty) return const [];
    final db = await database;
    final registered = <Map<String, dynamic>>[];
    for (final entry in raw) {
      if (entry is! Map) continue;
      final map = Map<String, dynamic>.from(entry);
      final rec = await _registerNativeIngestedItem(db, workspaceId, map, defaultBucket: 'incoming');
      if (rec != null) registered.add(rec);
    }
    return registered;
  }

  Future<Map<String, dynamic>?> _registerNativeIngestedItem(
    Database db,
    String workspaceId,
    Map<String, dynamic> item, {
    required String defaultBucket,
  }) async {
    final now = DateTime.now().toUtc().toIso8601String();
    final rawName = (item['fileName'] ?? 'file.bin').toString();
    final safeName = UniversalFileFormats.sanitizeFileName(rawName);
    if (item['ok'] != true) {
      final err = (item['error'] ?? 'تم رفض الملف الوارد.').toString();
      await _recordDiagnostic(db, workspaceId, 'error', 'inbound_rejected', safeName, err);
      await db.insert('file_transfers', {
        'id': _randomId('tr'),
        'workspace_id': workspaceId,
        'direction': 'inbound',
        'file_id': null,
        'file_name': safeName,
        'mime_type': (item['mimeType'] ?? 'application/octet-stream').toString(),
        'size_bytes': (item['sizeBytes'] as int?) ?? 0,
        'transferred_bytes': 0,
        'destination_kind': (item['origin'] ?? 'intent').toString(),
        'destination_uri': null,
        'status': 'failed',
        'error_message': err,
        'created_at': now,
        'updated_at': now,
      });
      return null;
    }

    final vaultPath = item['vaultPath'] as String?;
    final sizeBytes = (item['sizeBytes'] as int?) ?? 0;
    final sha256Hex = (item['sha256'] ?? '').toString();
    final spec = UniversalFileFormats.detect(safeName, item['mimeType']?.toString());
    if (vaultPath == null || spec == null || sha256Hex.isEmpty) {
      await _recordDiagnostic(db, workspaceId, 'error', 'inbound_rejected', safeName, 'بيانات الملف الوارد غير مكتملة.');
      return null;
    }

    final dup = await db.query(
      'managed_files',
      columns: ['id'],
      where: 'workspace_id = ? AND sha256 = ?',
      whereArgs: [workspaceId, sha256Hex],
      limit: 1,
    );
    final duplicateOfId = dup.isNotEmpty ? dup.first['id'] as String : null;
    final id = (item['id'] as String?) ?? _randomId('file');
    final sensitive = spec.id == UniversalFileFormatId.nasqoBackup ? 1 : 0;

    final row = <String, dynamic>{
      'id': id,
      'workspace_id': workspaceId,
      'bucket': defaultBucket,
      'file_name': safeName,
      'mime_type': spec.primaryMimeType,
      'format_id': spec.idWire,
      'size_bytes': sizeBytes,
      'sha256': sha256Hex,
      'vault_path': vaultPath,
      'source_origin': (item['origin'] ?? 'android_intent').toString(),
      'entity_type': null,
      'entity_id': null,
      'status': defaultBucket == 'incoming' ? 'pending_review' : 'ready',
      'sensitive': sensitive,
      'duplicate_of_id': duplicateOfId,
      'metadata_json': jsonEncode({'untrusted': true, 'launchKind': item['origin'] ?? 'intent'}),
      'created_at': now,
      'updated_at': now,
    };
    await db.insert('managed_files', row, conflictAlgorithm: ConflictAlgorithm.replace);
    await db.insert('file_transfers', {
      'id': _randomId('tr'),
      'workspace_id': workspaceId,
      'direction': 'inbound',
      'file_id': id,
      'file_name': safeName,
      'mime_type': spec.primaryMimeType,
      'size_bytes': sizeBytes,
      'transferred_bytes': sizeBytes,
      'destination_kind': (item['origin'] ?? 'intent').toString(),
      'destination_uri': null,
      'status': 'completed',
      'error_message': duplicateOfId != null ? 'ملف مكرر مطابق بالبصمة SHA-256.' : null,
      'created_at': now,
      'updated_at': now,
    });
    return _formatManagedRow(row);
  }

  Future<Map<String, dynamic>> handle(String operation, Map<String, dynamic> args) async {
    final workspaceId = (args['workspaceId'] ?? 'local-erp-workspace').toString();
    if (workspaceId != 'local-erp-workspace') {
      throw ArgumentError('معرف المنشأة غير صالح.');
    }

    switch (operation) {
      case 'getState':
        await drainNativeInbound(workspaceId);
        return _getState(workspaceId, args);
      case 'listFiles':
        await drainNativeInbound(workspaceId);
        return {'files': await _listFiles(workspaceId, args)};
      case 'listTransfers':
        return {'transfers': await _listTransfers(workspaceId)};
      case 'listStorageDestinations':
        return {'destinations': await _listStorageDestinations(workspaceId)};
      case 'getDiagnostics':
        return {'diagnostics': await _listDiagnostics(workspaceId)};
      case 'clearDiagnostics':
        final db = await database;
        await db.delete('file_diagnostics', where: 'workspace_id = ?', whereArgs: [workspaceId]);
        return {'cleared': true};
      case 'beginFileUpload':
        return _beginUpload(workspaceId, args);
      case 'appendFileUpload':
        return _appendUpload(args);
      case 'finishFileUpload':
        return _finishUpload(workspaceId, args);
      case 'abortFileUpload':
        return _abortUpload(args);
      case 'readFilePreview':
        return _readPreview(workspaceId, args);
      case 'readFileChunk':
        return _readChunk(workspaceId, args);
      case 'shareManagedFiles':
        return _shareManagedFiles(workspaceId, args);
      case 'saveManagedFile':
        return _saveManagedFile(workspaceId, args);
      case 'openManagedFileWith':
        return _openManagedFileWith(workspaceId, args);
      case 'printManagedFile':
        return _printManagedFile(workspaceId, args);
      case 'pickInboundFiles':
        return _pickInboundFiles(workspaceId, args);
      case 'pickStorageDirectory':
        return _pickStorageDirectory(workspaceId);
      case 'releaseStorageDirectory':
        return _releaseStorageDirectory(workspaceId, args);
      case 'attachFileToEntity':
        return _attachFileToEntity(workspaceId, args);
      case 'listEntityAttachments':
        return {'files': await _listFiles(workspaceId, {...args, 'bucket': 'attachments'})};
      case 'confirmInboundFile':
        return _confirmInboundFile(workspaceId, args);
      case 'removeManagedFile':
        return _removeManagedFile(workspaceId, args);
      case 'startAuthorizedDownload':
        return _startAuthorizedDownload(workspaceId, args);
      case 'cancelTransfer':
        final transferId = (args['transferId'] ?? '').toString();
        await _nativeInvoke('cancelTransfer', {'transferId': transferId});
        return {'cancelled': true};
      default:
        throw ArgumentError('إجراء ملفات غير مدعوم.');
    }
  }

  Future<Map<String, dynamic>> _getState(String workspaceId, Map<String, dynamic> args) async {
    final files = await _listFiles(workspaceId, args);
    final transfers = await _listTransfers(workspaceId);
    final destinations = await _listStorageDestinations(workspaceId);
    final diagnostics = await _listDiagnostics(workspaceId);
    Map<String, dynamic> storageStats = {};
    try {
      final raw = await _nativeInvoke('getStorageStats', {});
      if (raw is Map) storageStats = Map<String, dynamic>.from(raw);
    } catch (_) {}
    final pendingIncomingCount = files.where((f) => f['bucket'] == 'incoming' && f['status'] == 'pending_review').length;
    return {
      'files': files,
      'transfers': transfers,
      'destinations': destinations,
      'diagnostics': diagnostics,
      'storageStats': storageStats,
      'pendingIncomingCount': pendingIncomingCount,
      'formats': UniversalFileFormats.all.map((f) => f.toJson()).toList(),
    };
  }

  Future<List<Map<String, dynamic>>> _listFiles(String workspaceId, Map<String, dynamic> args) async {
    final db = await database;
    final where = <String>['workspace_id = ?'];
    final params = <Object?>[workspaceId];
    final bucket = args['bucket']?.toString().trim();
    if (bucket != null && bucket.isNotEmpty && bucket != 'all') {
      where.add('bucket = ?');
      params.add(bucket);
    }
    final formatId = args['formatId']?.toString().trim();
    if (formatId != null && formatId.isNotEmpty && formatId != 'all') {
      where.add('format_id = ?');
      params.add(formatId);
    }
    final entityType = args['entityType']?.toString().trim();
    final entityId = args['entityId']?.toString().trim();
    if (entityType != null && entityType.isNotEmpty) {
      where.add('entity_type = ?');
      params.add(entityType);
    }
    if (entityId != null && entityId.isNotEmpty) {
      where.add('entity_id = ?');
      params.add(entityId);
    }
    final query = args['query']?.toString().trim();
    if (query != null && query.isNotEmpty) {
      where.add('(file_name LIKE ? OR sha256 LIKE ?)');
      params.add('%$query%');
      params.add('%$query%');
    }
    final rows = await db.query(
      'managed_files',
      where: where.join(' AND '),
      whereArgs: params,
      orderBy: 'created_at DESC',
      limit: 500,
    );
    return rows.map(_formatManagedRow).toList();
  }

  Future<List<Map<String, dynamic>>> _listTransfers(String workspaceId) async {
    final db = await database;
    final rows = await db.query(
      'file_transfers',
      where: 'workspace_id = ?',
      whereArgs: [workspaceId],
      orderBy: 'created_at DESC',
      limit: 200,
    );
    return rows.map((r) => Map<String, dynamic>.from(r)).toList();
  }

  Future<List<Map<String, dynamic>>> _listStorageDestinations(String workspaceId) async {
    try {
      final raw = await _nativeInvoke('listStorageDestinations', {});
      if (raw is List) {
        final list = raw.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
        final db = await database;
        final now = DateTime.now().toUtc().toIso8601String();
        for (final d in list) {
          if (d['kind'] == 'saf_tree' && d['uri'] != null) {
            await db.insert(
              'storage_destinations',
              {
                'id': d['id'].toString(),
                'workspace_id': workspaceId,
                'kind': 'saf_tree',
                'label': (d['labelAr'] ?? 'مجلد محفوظ').toString(),
                'uri': d['uri'].toString(),
                'available': d['available'] == true ? 1 : 0,
                'revoked': d['revoked'] == true ? 1 : 0,
                'updated_at': now,
              },
              conflictAlgorithm: ConflictAlgorithm.replace,
            );
          }
        }
        return list;
      }
    } catch (_) {}
    final db = await database;
    final saved = await db.query('storage_destinations', where: 'workspace_id = ?', whereArgs: [workspaceId]);
    return saved
        .map((r) => {
              'id': r['id'],
              'kind': r['kind'],
              'labelAr': r['label'],
              'labelEn': r['label'],
              'uri': r['uri'],
              'available': r['available'] == 1,
              'revoked': r['revoked'] == 1,
              'writable': r['available'] == 1 && r['revoked'] != 1,
            })
        .toList();
  }

  Future<List<Map<String, dynamic>>> _listDiagnostics(String workspaceId) async {
    final db = await database;
    final rows = await db.query(
      'file_diagnostics',
      where: 'workspace_id = ?',
      whereArgs: [workspaceId],
      orderBy: 'created_at DESC',
      limit: 200,
    );
    return rows.map((r) => Map<String, dynamic>.from(r)).toList();
  }

  Future<Map<String, dynamic>> _beginUpload(String workspaceId, Map<String, dynamic> args) async {
    await _ensurePaths();
    final rawName = (args['fileName'] ?? '').toString();
    final safeName = UniversalFileFormats.sanitizeFileName(rawName);
    final claimedMime = args['mimeType']?.toString();
    final spec = UniversalFileFormats.detect(safeName, claimedMime);
    final sizeBytes = args['sizeBytes'];
    if (spec == null || sizeBytes is! int || sizeBytes < 1 || sizeBytes > spec.maxBytes) {
      throw ArgumentError('صيغة الملف أو حجمه غير مدعوم.');
    }
    final bucket = _validBucket(args['bucket']?.toString() ?? 'exports');
    final uploadId = _randomId('up');
    final folder = await Directory(p.join(_stagingPath!, uploadId)).create(recursive: true);
    final file = File(p.join(folder.path, safeName));
    final raf = await file.open(mode: FileMode.write);
    _uploads[uploadId] = _UploadSession(
      id: uploadId,
      workspaceId: workspaceId,
      bucket: bucket,
      fileName: safeName,
      spec: spec,
      expectedSize: sizeBytes,
      folder: folder,
      file: file,
      raf: raf,
      sourceOrigin: (args['sourceOrigin'] ?? 'app_action').toString(),
      entityType: args['entityType']?.toString(),
      entityId: args['entityId']?.toString(),
      sensitive: args['sensitive'] == true || spec.id == UniversalFileFormatId.nasqoBackup,
    );
    return {'uploadId': uploadId, 'received': 0};
  }

  Future<Map<String, dynamic>> _appendUpload(Map<String, dynamic> args) async {
    final uploadId = (args['uploadId'] ?? '').toString();
    final session = _uploads[uploadId];
    if (session == null) throw ArgumentError('جلسة الرفع غير معروفة.');
    final offset = args['offset'];
    final b64 = args['base64'];
    if (offset is! int || offset != session.received || b64 is! String) {
      throw ArgumentError('جزء بيانات الملف غير صالح.');
    }
    final bytes = base64Decode(b64);
    if (bytes.isEmpty || bytes.length > maxUploadChunkBytes || session.received + bytes.length > session.expectedSize) {
      throw ArgumentError('حجم جزء البيانات غير صالح.');
    }
    await session.raf.writeFrom(bytes);
    session.received += bytes.length;
    return {'received': session.received};
  }

  Future<Map<String, dynamic>> _finishUpload(String workspaceId, Map<String, dynamic> args) async {
    final uploadId = (args['uploadId'] ?? '').toString();
    final session = _uploads.remove(uploadId);
    if (session == null) throw ArgumentError('جلسة الرفع غير معروفة.');
    try {
      await session.raf.flush();
      await session.raf.close();
      if (session.received != session.expectedSize) {
        throw StateError('نقل بيانات الملف غير مكتمل.');
      }
      final bytes = await session.file.readAsBytes();
      final inspection = UniversalFileFormats.inspect(bytes, session.fileName, claimedMime: session.spec.primaryMimeType);
      final db = await database;
      if (!inspection.ok || inspection.format == null) {
        final msg = inspection.error ?? 'فشل التحقق من سلامة الملف.';
        await _recordDiagnostic(db, workspaceId, 'error', 'upload_rejected', session.fileName, msg);
        throw FormatException(msg);
      }

      final digestHex = sha256.convert(bytes).toString();
      final existingNames = (await db.query(
        'managed_files',
        columns: ['file_name'],
        where: 'workspace_id = ? AND bucket = ?',
        whereArgs: [workspaceId, session.bucket],
      ))
          .map((r) => r['file_name'].toString());
      final finalName = UniversalFileFormats.resolveCollision(session.fileName, existingNames);

      final fileId = _randomId('file');
      final destDir = await Directory(p.join(_vaultPath!, session.bucket, fileId)).create(recursive: true);
      final destFile = File(p.join(destDir.path, finalName));
      await destFile.writeAsBytes(bytes, flush: true);

      final dup = await db.query(
        'managed_files',
        columns: ['id'],
        where: 'workspace_id = ? AND sha256 = ?',
        whereArgs: [workspaceId, digestHex],
        limit: 1,
      );
      final duplicateOfId = dup.isNotEmpty ? dup.first['id'] as String : null;

      final now = DateTime.now().toUtc().toIso8601String();
      final row = <String, dynamic>{
        'id': fileId,
        'workspace_id': workspaceId,
        'bucket': session.bucket,
        'file_name': finalName,
        'mime_type': inspection.mimeType,
        'format_id': inspection.format!.idWire,
        'size_bytes': bytes.length,
        'sha256': digestHex,
        'vault_path': destFile.path,
        'source_origin': session.sourceOrigin,
        'entity_type': session.entityType,
        'entity_id': session.entityId,
        'status': session.bucket == 'incoming' ? 'pending_review' : 'ready',
        'sensitive': session.sensitive ? 1 : 0,
        'duplicate_of_id': duplicateOfId,
        'metadata_json': jsonEncode({'warnings': inspection.warnings}),
        'created_at': now,
        'updated_at': now,
      };
      await db.insert('managed_files', row);
      await db.insert('file_transfers', {
        'id': _randomId('tr'),
        'workspace_id': workspaceId,
        'direction': session.bucket == 'incoming' ? 'inbound' : 'outbound',
        'file_id': fileId,
        'file_name': finalName,
        'mime_type': inspection.mimeType,
        'size_bytes': bytes.length,
        'transferred_bytes': bytes.length,
        'destination_kind': (args['postAction'] ?? 'vault').toString(),
        'destination_uri': null,
        'status': 'completed',
        'error_message': null,
        'created_at': now,
        'updated_at': now,
      });

      final postAction = args['postAction']?.toString();
      Map<String, dynamic>? actionResult;
      if (postAction == 'save_downloads' || postAction == 'save_as' || postAction == 'saf_tree') {
        actionResult = await _saveManagedFile(workspaceId, {
          'fileId': fileId,
          'destination': postAction == 'save_downloads' ? 'mediastore_downloads' : postAction == 'save_as' ? 'saf_save_as' : 'saf_tree',
          if (args['treeUri'] != null) 'treeUri': args['treeUri'],
        });
      } else if (postAction == 'share') {
        actionResult = await _shareManagedFiles(workspaceId, {
          'fileIds': [fileId],
          'title': args['title'] ?? finalName,
          'text': args['text'] ?? '',
          'confirmedSensitive': args['confirmedSensitive'] == true,
        });
      } else if (postAction == 'open_with') {
        actionResult = await _openManagedFileWith(workspaceId, {'fileId': fileId});
      } else if (postAction == 'print') {
        actionResult = await _printManagedFile(workspaceId, {'fileId': fileId, 'title': args['title'] ?? finalName});
      }

      return {
        'file': _formatManagedRow(row),
        if (actionResult != null) 'actionResult': actionResult,
      };
    } finally {
      await session.closeAndDelete();
    }
  }

  Future<Map<String, dynamic>> _abortUpload(Map<String, dynamic> args) async {
    final uploadId = (args['uploadId'] ?? '').toString();
    final session = _uploads.remove(uploadId);
    if (session != null) {
      await session.closeAndDelete();
    }
    return {'cancelled': true};
  }

  Future<Map<String, dynamic>> _requireFileRow(String workspaceId, String fileId) async {
    final db = await database;
    final rows = await db.query(
      'managed_files',
      where: 'workspace_id = ? AND id = ?',
      whereArgs: [workspaceId, fileId],
      limit: 1,
    );
    if (rows.isEmpty) throw ArgumentError('الملف المطلوب غير موجود.');
    return Map<String, dynamic>.from(rows.first);
  }

  Future<Map<String, dynamic>> _readPreview(String workspaceId, Map<String, dynamic> args) async {
    final row = await _requireFileRow(workspaceId, (args['fileId'] ?? '').toString());
    final file = File(row['vault_path'] as String);
    if (!await file.exists()) throw StateError('ملف الخزنة مفقود من القرص.');
    final formatId = row['format_id'] as String;
    final bytes = await file.readAsBytes();
    final spec = UniversalFileFormats.byWireId(formatId);
    String kind = 'metadata';
    String textPreview = '';
    List<String> entries = const [];

    if (formatId == 'txt' || formatId == 'csv' || formatId == 'json' || formatId == 'xml') {
      kind = 'text';
      final slice = bytes.length > 65536 ? bytes.sublist(0, 65536) : bytes;
      textPreview = utf8.decode(slice, allowMalformed: true);
    } else if (formatId == 'zip' || formatId == 'xlsx') {
      kind = 'archive';
      final zip = UniversalFileFormats.inspectZip(bytes);
      entries = zip.entries.take(100).toList();
    } else if (formatId == 'png' || formatId == 'jpeg' || formatId == 'webp') {
      kind = 'image';
      if (bytes.length <= 2 * 1024 * 1024) {
        textPreview = 'data:${row['mime_type']};base64,${base64Encode(bytes)}';
      }
    } else if (formatId == 'nasqo_backup') {
      kind = 'backup';
      final isSqlite = bytes.length >= 16 && utf8.decode(bytes.sublist(0, 15), allowMalformed: true) == 'SQLite format 3';
      textPreview = isSqlite ? 'قاعدة بيانات SQLite أصلية (${bytes.length} بايت)' : 'نسخة NASQO محمية/نصية (${bytes.length} بايت)';
    }

    return {
      'file': _formatManagedRow(row),
      'capabilities': spec?.toJson()['capabilities'] ?? {},
      'previewKind': kind,
      'textPreview': textPreview,
      'zipEntries': entries,
    };
  }

  Future<Map<String, dynamic>> _readChunk(String workspaceId, Map<String, dynamic> args) async {
    final row = await _requireFileRow(workspaceId, (args['fileId'] ?? '').toString());
    final file = File(row['vault_path'] as String);
    if (!await file.exists()) throw StateError('ملف الخزنة غير موجود.');
    final offset = args['offset'] is int ? args['offset'] as int : 0;
    final length = args['length'] is int ? min(args['length'] as int, maxReadChunkBytes) : maxReadChunkBytes;
    final total = await file.length();
    if (offset < 0 || offset > total) throw ArgumentError('موضع القراءة غير صالح.');
    final raf = await file.open();
    try {
      await raf.setPosition(offset);
      final chunk = await raf.read(min(length, total - offset));
      return {
        'base64': base64Encode(chunk),
        'offset': offset,
        'bytesRead': chunk.length,
        'totalBytes': total,
        'done': offset + chunk.length >= total,
      };
    } finally {
      await raf.close();
    }
  }

  Future<Map<String, dynamic>> _shareManagedFiles(String workspaceId, Map<String, dynamic> args) async {
    final ids = (args['fileIds'] as List?)?.map((e) => e.toString()).toList() ?? const [];
    if (ids.isEmpty || ids.length > 20) throw ArgumentError('اختر من 1 إلى 20 ملفًا للمشاركة.');
    final confirmedSensitive = args['confirmedSensitive'] == true;
    final payloadFiles = <Map<String, dynamic>>[];
    for (final id in ids) {
      final row = await _requireFileRow(workspaceId, id);
      if ((row['sensitive'] == 1 || row['format_id'] == 'nasqo_backup') && !confirmedSensitive) {
        throw StateError('يتطلب تصدير أو مشاركة البيانات الحساسة تأكيدًا صريحًا من المستخدم.');
      }
      payloadFiles.add({
        'path': row['vault_path'],
        'fileName': row['file_name'],
        'mimeType': row['mime_type'],
      });
    }
    final res = await _nativeInvoke('shareFiles', {
      'files': payloadFiles,
      'title': (args['title'] ?? 'مشاركة مستندات نسقو').toString(),
      'text': (args['text'] ?? '').toString(),
    });
    final db = await database;
    final now = DateTime.now().toUtc().toIso8601String();
    await db.insert('file_transfers', {
      'id': _randomId('tr'),
      'workspace_id': workspaceId,
      'direction': 'outbound',
      'file_id': ids.first,
      'file_name': ids.length == 1 ? payloadFiles.first['fileName'] : '${ids.length} ملفات مجمعة',
      'mime_type': ids.length == 1 ? payloadFiles.first['mimeType'] : 'multipart/mixed',
      'size_bytes': 0,
      'transferred_bytes': 0,
      'destination_kind': ids.length > 1 ? 'sharesheet_multiple' : 'sharesheet_single',
      'destination_uri': null,
      'status': 'completed',
      'error_message': null,
      'created_at': now,
      'updated_at': now,
    });
    return Map<String, dynamic>.from((res as Map?) ?? {'opened': true, 'count': ids.length});
  }

  Future<Map<String, dynamic>> _saveManagedFile(String workspaceId, Map<String, dynamic> args) async {
    final row = await _requireFileRow(workspaceId, (args['fileId'] ?? '').toString());
    final destination = (args['destination'] ?? 'mediastore_downloads').toString();
    final transferId = _randomId('tr');
    final db = await database;
    final now = DateTime.now().toUtc().toIso8601String();
    await db.insert('file_transfers', {
      'id': transferId,
      'workspace_id': workspaceId,
      'direction': 'outbound',
      'file_id': row['id'],
      'file_name': row['file_name'],
      'mime_type': row['mime_type'],
      'size_bytes': row['size_bytes'],
      'transferred_bytes': 0,
      'destination_kind': destination,
      'destination_uri': args['treeUri']?.toString(),
      'status': 'running',
      'error_message': null,
      'created_at': now,
      'updated_at': now,
    });
    try {
      final method = destination == 'mediastore_downloads'
          ? 'saveToDownloads'
          : destination == 'saf_tree'
              ? 'saveToDirectoryTree'
              : 'saveAsDocument';
      final raw = await _nativeInvoke(method, {
        'transferId': transferId,
        'path': row['vault_path'],
        'fileName': row['file_name'],
        'mimeType': row['mime_type'],
        if (args['treeUri'] != null) 'treeUri': args['treeUri'],
      });
      final res = Map<String, dynamic>.from((raw as Map?) ?? {});
      final cancelled = res['cancelled'] == true;
      final saved = res['saved'] == true;
      await db.update(
        'file_transfers',
        {
          'status': cancelled ? 'cancelled' : saved ? 'completed' : 'failed',
          'transferred_bytes': saved ? row['size_bytes'] : 0,
          'destination_uri': res['uri']?.toString(),
          'updated_at': DateTime.now().toUtc().toIso8601String(),
        },
        where: 'id = ?',
        whereArgs: [transferId],
      );
      return {'transferId': transferId, ...res};
    } catch (e) {
      await db.update(
        'file_transfers',
        {
          'status': 'failed',
          'error_message': e.toString(),
          'updated_at': DateTime.now().toUtc().toIso8601String(),
        },
        where: 'id = ?',
        whereArgs: [transferId],
      );
      await _recordDiagnostic(db, workspaceId, 'error', 'save_failed', row['file_name'] as String, e.toString());
      rethrow;
    }
  }

  Future<Map<String, dynamic>> _openManagedFileWith(String workspaceId, Map<String, dynamic> args) async {
    final row = await _requireFileRow(workspaceId, (args['fileId'] ?? '').toString());
    final spec = UniversalFileFormats.byWireId(row['format_id'] as String?);
    if (spec == null || !spec.canOpenWith) {
      throw ArgumentError('لا يدعم هذا النوع الفتح عبر تطبيقات خارجية.');
    }
    final raw = await _nativeInvoke('openWith', {
      'path': row['vault_path'],
      'fileName': row['file_name'],
      'mimeType': row['mime_type'],
    });
    return Map<String, dynamic>.from((raw as Map?) ?? {});
  }

  Future<Map<String, dynamic>> _printManagedFile(String workspaceId, Map<String, dynamic> args) async {
    final row = await _requireFileRow(workspaceId, (args['fileId'] ?? '').toString());
    if (row['format_id'] != 'pdf') {
      throw ArgumentError('الطباعة المباشرة عبر محرك الطباعة تتطلب مستند PDF مُجهّزًا.');
    }
    final ok = await _nativeInvoke('printPdfFile', {
      'path': row['vault_path'],
      'title': (args['title'] ?? row['file_name']).toString(),
      'landscape': args['landscape'] == true,
    });
    return {'opened': ok == true};
  }

  Future<Map<String, dynamic>> _pickInboundFiles(String workspaceId, Map<String, dynamic> args) async {
    final multiple = args['multiple'] == true;
    final mimeTypes = (args['mimeTypes'] as List?)?.map((e) => e.toString()).toList() ??
        [
          'application/pdf',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/vnd.ms-excel',
          'text/csv',
          'text/plain',
          'application/json',
          'application/xml',
          'image/png',
          'image/jpeg',
          'image/webp',
          'application/zip',
          'application/octet-stream',
        ];
    final raw = await _nativeInvoke('openDocuments', {'multiple': multiple, 'mimeTypes': mimeTypes});
    if (raw == null) return {'cancelled': true, 'files': const []};
    final db = await database;
    final list = <Map<String, dynamic>>[];
    if (raw is List) {
      for (final item in raw) {
        if (item is Map) {
          final reg = await _registerNativeIngestedItem(
            db,
            workspaceId,
            Map<String, dynamic>.from(item),
            defaultBucket: args['bucket']?.toString() ?? 'incoming',
          );
          if (reg != null) list.add(reg);
        }
      }
    }
    return {'cancelled': false, 'files': list};
  }

  Future<Map<String, dynamic>> _pickStorageDirectory(String workspaceId) async {
    final raw = await _nativeInvoke('pickDirectoryTree', {});
    if (raw is! Map) return {'cancelled': true};
    final map = Map<String, dynamic>.from(raw);
    final db = await database;
    final now = DateTime.now().toUtc().toIso8601String();
    await db.insert(
      'storage_destinations',
      {
        'id': map['uri'].toString(),
        'workspace_id': workspaceId,
        'kind': 'saf_tree',
        'label': (map['label'] ?? 'مجلد خارجي').toString(),
        'uri': map['uri'].toString(),
        'available': 1,
        'revoked': 0,
        'updated_at': now,
      },
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
    return {'cancelled': false, 'destination': map};
  }

  Future<Map<String, dynamic>> _releaseStorageDirectory(String workspaceId, Map<String, dynamic> args) async {
    final uri = (args['uri'] ?? '').toString();
    await _nativeInvoke('releaseDirectoryTree', {'uri': uri});
    final db = await database;
    await db.delete('storage_destinations', where: 'workspace_id = ? AND uri = ?', whereArgs: [workspaceId, uri]);
    return {'released': true};
  }

  Future<Map<String, dynamic>> _attachFileToEntity(String workspaceId, Map<String, dynamic> args) async {
    final fileId = (args['fileId'] ?? '').toString();
    final entityType = (args['entityType'] ?? '').toString().trim();
    final entityId = (args['entityId'] ?? '').toString().trim();
    if (!['invoice', 'voucher', 'account', 'item', 'backup', 'report'].contains(entityType) || entityId.isEmpty) {
      throw ArgumentError('مرجع السجل غير صالح للإرفاق.');
    }
    final row = await _requireFileRow(workspaceId, fileId);
    final spec = UniversalFileFormats.byWireId(row['format_id'] as String?);
    if (spec == null || !spec.canAttach) {
      throw ArgumentError('هذا النوع من الملفات غير مسموح به كمرفق.');
    }
    final db = await database;
    await db.update(
      'managed_files',
      {
        'bucket': 'attachments',
        'entity_type': entityType,
        'entity_id': entityId,
        'status': 'attached',
        'updated_at': DateTime.now().toUtc().toIso8601String(),
      },
      where: 'workspace_id = ? AND id = ?',
      whereArgs: [workspaceId, fileId],
    );
    return {'file': await _requireFileRow(workspaceId, fileId).then(_formatManagedRow)};
  }

  Future<Map<String, dynamic>> _confirmInboundFile(String workspaceId, Map<String, dynamic> args) async {
    if (args['confirmed'] != true) {
      throw StateError('يتطلب استلام أو استيراد الملف الوارد تأكيدًا صريحًا من المستخدم.');
    }
    final row = await _requireFileRow(workspaceId, (args['fileId'] ?? '').toString());
    final decision = (args['decision'] ?? 'ready_import').toString();
    if (!['ready_import', 'ready_restore', 'attached', 'archived'].contains(decision)) {
      throw ArgumentError('قرار معالجة الملف غير صالح.');
    }
    final db = await database;
    final updates = <String, Object?>{
      'status': decision,
      'updated_at': DateTime.now().toUtc().toIso8601String(),
    };
    if (decision == 'attached') {
      updates['bucket'] = 'attachments';
      updates['entity_type'] = args['entityType']?.toString();
      updates['entity_id'] = args['entityId']?.toString();
    }
    await db.update('managed_files', updates, where: 'workspace_id = ? AND id = ?', whereArgs: [workspaceId, row['id']]);
    return {'file': await _requireFileRow(workspaceId, row['id'] as String).then(_formatManagedRow)};
  }

  Future<Map<String, dynamic>> _removeManagedFile(String workspaceId, Map<String, dynamic> args) async {
    final row = await _requireFileRow(workspaceId, (args['fileId'] ?? '').toString());
    final db = await database;
    await db.delete('managed_files', where: 'workspace_id = ? AND id = ?', whereArgs: [workspaceId, row['id']]);
    final f = File(row['vault_path'] as String);
    if (await f.exists()) {
      try {
        await f.parent.delete(recursive: true);
      } catch (_) {}
    }
    return {'removed': true};
  }

  Future<Map<String, dynamic>> _startAuthorizedDownload(String workspaceId, Map<String, dynamic> args) async {
    final url = (args['url'] ?? '').toString().trim();
    final transferId = _randomId('tr');
    final db = await database;
    final now = DateTime.now().toUtc().toIso8601String();
    await db.insert('file_transfers', {
      'id': transferId,
      'workspace_id': workspaceId,
      'direction': 'inbound',
      'file_id': null,
      'file_name': (args['fileName'] ?? 'remote-download').toString(),
      'mime_type': 'application/octet-stream',
      'size_bytes': 0,
      'transferred_bytes': 0,
      'destination_kind': 'https_authorized',
      'destination_uri': url,
      'status': 'running',
      'error_message': null,
      'created_at': now,
      'updated_at': now,
    });
    try {
      final raw = await _nativeInvoke('startAuthorizedDownload', {
        'transferId': transferId,
        'url': url,
        if (args['fileName'] != null) 'fileName': args['fileName'],
        if (args['expectedSha256'] != null) 'expectedSha256': args['expectedSha256'],
      });
      final res = Map<String, dynamic>.from((raw as Map?) ?? {});
      if (res['cancelled'] == true) {
        await db.update('file_transfers', {'status': 'cancelled', 'updated_at': DateTime.now().toUtc().toIso8601String()}, where: 'id = ?', whereArgs: [transferId]);
        return {'cancelled': true, 'transferId': transferId};
      }
      final file = await _registerNativeIngestedItem(db, workspaceId, {...res, 'origin': 'authorized_https'}, defaultBucket: 'downloads');
      await db.update(
        'file_transfers',
        {
          'status': 'completed',
          'file_id': file?['id'],
          'file_name': res['fileName'] ?? 'download',
          'size_bytes': res['sizeBytes'] ?? 0,
          'transferred_bytes': res['sizeBytes'] ?? 0,
          'updated_at': DateTime.now().toUtc().toIso8601String(),
        },
        where: 'id = ?',
        whereArgs: [transferId],
      );
      return {'cancelled': false, 'transferId': transferId, 'file': file};
    } catch (e) {
      await db.update(
        'file_transfers',
        {
          'status': 'failed',
          'error_message': e.toString(),
          'updated_at': DateTime.now().toUtc().toIso8601String(),
        },
        where: 'id = ?',
        whereArgs: [transferId],
      );
      await _recordDiagnostic(db, workspaceId, 'error', 'download_failed', (args['fileName'] ?? url).toString(), e.toString());
      rethrow;
    }
  }

  /// Records a completed export staged directly by `LocalDocumentOutput` or
  /// native backup export without blocking or touching accounting tables.
  Future<void> recordCompletedOutput({
    required String workspaceId,
    required String bucket,
    required String fileName,
    required String mimeType,
    required Uint8List bytes,
    required String destinationKind,
    bool sensitive = false,
  }) async {
    try {
      await _ensurePaths();
      final safeName = UniversalFileFormats.sanitizeFileName(fileName);
      final spec = UniversalFileFormats.detect(safeName, mimeType);
      if (spec == null) return;
      final db = await database;
      final fileId = _randomId('file');
      final dir = await Directory(p.join(_vaultPath!, bucket, fileId)).create(recursive: true);
      final file = File(p.join(dir.path, safeName));
      await file.writeAsBytes(bytes, flush: true);
      final digestHex = sha256.convert(bytes).toString();
      final now = DateTime.now().toUtc().toIso8601String();
      await db.insert('managed_files', {
        'id': fileId,
        'workspace_id': workspaceId,
        'bucket': bucket,
        'file_name': safeName,
        'mime_type': spec.primaryMimeType,
        'format_id': spec.idWire,
        'size_bytes': bytes.length,
        'sha256': digestHex,
        'vault_path': file.path,
        'source_origin': 'nasqo_export',
        'entity_type': null,
        'entity_id': null,
        'status': 'ready',
        'sensitive': sensitive ? 1 : 0,
        'duplicate_of_id': null,
        'metadata_json': '{}',
        'created_at': now,
        'updated_at': now,
      });
      await db.insert('file_transfers', {
        'id': _randomId('tr'),
        'workspace_id': workspaceId,
        'direction': 'outbound',
        'file_id': fileId,
        'file_name': safeName,
        'mime_type': spec.primaryMimeType,
        'size_bytes': bytes.length,
        'transferred_bytes': bytes.length,
        'destination_kind': destinationKind,
        'destination_uri': null,
        'status': 'completed',
        'error_message': null,
        'created_at': now,
        'updated_at': now,
      });
    } catch (_) {}
  }

  static String _validBucket(String raw) {
    const allowed = {'incoming', 'downloads', 'exports', 'attachments', 'backups'};
    return allowed.contains(raw) ? raw : 'exports';
  }

  static Map<String, dynamic> _formatManagedRow(Map<String, dynamic> row) {
    return {
      'id': row['id'],
      'workspaceId': row['workspace_id'],
      'bucket': row['bucket'],
      'fileName': row['file_name'],
      'mimeType': row['mime_type'],
      'formatId': row['format_id'],
      'sizeBytes': row['size_bytes'],
      'sha256': row['sha256'],
      'sourceOrigin': row['source_origin'],
      'entityType': row['entity_type'],
      'entityId': row['entity_id'],
      'status': row['status'],
      'sensitive': row['sensitive'] == 1,
      'duplicateOfId': row['duplicate_of_id'],
      'createdAt': row['created_at'],
      'updatedAt': row['updated_at'],
    };
  }

  static String _randomId(String prefix) {
    final rng = Random.secure();
    final bytes = List<int>.generate(10, (_) => rng.nextInt(256));
    return '$prefix-${base64Url.encode(bytes).replaceAll('=', '')}';
  }
}

class _UploadSession {
  _UploadSession({
    required this.id,
    required this.workspaceId,
    required this.bucket,
    required this.fileName,
    required this.spec,
    required this.expectedSize,
    required this.folder,
    required this.file,
    required this.raf,
    required this.sourceOrigin,
    required this.entityType,
    required this.entityId,
    required this.sensitive,
  });

  final String id;
  final String workspaceId;
  final String bucket;
  final String fileName;
  final UniversalFormatSpec spec;
  final int expectedSize;
  final Directory folder;
  final File file;
  final RandomAccessFile raf;
  final String sourceOrigin;
  final String? entityType;
  final String? entityId;
  final bool sensitive;
  int received = 0;

  Future<void> closeAndDelete() async {
    try {
      await raf.close();
    } catch (_) {}
    try {
      await folder.delete(recursive: true);
    } catch (_) {}
  }
}
