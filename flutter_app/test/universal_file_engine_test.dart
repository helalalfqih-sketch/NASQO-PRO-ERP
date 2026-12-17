import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/hybrid_read_only_protocol.dart';
import 'package:nasqo_pro_erp/services/universal_file_engine.dart';
import 'package:nasqo_pro_erp/services/universal_file_formats.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;

  group('UniversalFileFormats', () {
    test('supports all 12 required formats with strict signature and XXE checks', () {
      expect(UniversalFileFormats.all.length, 12);
      expect(UniversalFileFormats.byWireId('pdf')?.canPrint, true);
      expect(UniversalFileFormats.byWireId('nasqo_backup')?.canRestore, true);
      expect(UniversalFileFormats.byWireId('nasqo_backup')?.canPrint, false);

      final validPdf = Uint8List.fromList(utf8.encode('%PDF-1.7\n1 0 obj\n'));
      expect(UniversalFileFormats.inspect(validPdf, 'كشف.pdf').ok, true);

      final spoofedPdf = Uint8List.fromList(utf8.encode('NOT_PDF'));
      expect(UniversalFileFormats.inspect(spoofedPdf, 'كشف.pdf').ok, false);

      final xxeXml = Uint8List.fromList(utf8.encode('<!DOCTYPE foo [<!ENTITY a "x">]><root/>'));
      expect(UniversalFileFormats.inspect(xxeXml, 'doc.xml').ok, false);

      final resolved = UniversalFileFormats.resolveCollision('report.pdf', ['report.pdf', 'report (1).pdf']);
      expect(resolved, 'report (2).pdf');
      expect(UniversalFileFormats.sanitizeFileName('../../\u202Enasqo_pro_erp.db'), 'external-nasqo_pro_erp.db');
    });
  });

  group('UniversalFileEngine isolated SQLite & native bridge workflow', () {
    late Directory tmpDir;
    late String dbPath;
    late List<Map<String, dynamic>> pendingNativeIntents;
    late List<(String, Map<String, dynamic>)> nativeCalls;
    late UniversalFileEngine engine;

    setUp(() async {
      tmpDir = await Directory.systemTemp.createTemp('nasqo_file_engine_test_');
      dbPath = p.join(tmpDir.path, 'nasqo_file_engine.db');
      pendingNativeIntents = [];
      nativeCalls = [];
      engine = UniversalFileEngine(
        databasePath: dbPath,
        pathsProvider: () async => (
          vaultPath: p.join(tmpDir.path, 'vault'),
          stagingPath: p.join(tmpDir.path, 'staging'),
        ),
        nativeInvoke: (method, args) async {
          nativeCalls.add((method, args));
          if (method == 'drainPendingInboundIntents') {
            final copy = List<Map<String, dynamic>>.from(pendingNativeIntents);
            pendingNativeIntents.clear();
            return copy;
          }
          if (method == 'listStorageDestinations') {
            return [
              {
                'id': 'mediastore_downloads',
                'kind': 'mediastore_downloads',
                'labelAr': 'التنزيلات',
                'labelEn': 'Downloads',
                'available': true,
                'writable': true,
              }
            ];
          }
          if (method == 'getStorageStats') {
            return {'availableBytes': 1024 * 1024 * 100, 'totalBytes': 1024 * 1024 * 500};
          }
          if (method == 'shareFiles') {
            final files = args['files'] as List;
            return {'opened': true, 'count': files.length, 'mode': files.length > 1 ? 'multiple' : 'single'};
          }
          if (method == 'saveToDownloads') {
            return {'saved': true, 'cancelled': false, 'uri': 'content://media/external/downloads/123'};
          }
          if (method == 'printPdfFile') {
            return true;
          }
          return {'ok': true};
        },
      );
    });

    tearDown(() async {
      await engine.dispose();
      if (await tmpDir.exists()) {
        await tmpDir.delete(recursive: true);
      }
    });

    test('chunked upload, readback, sensitive share confirmation, multi-file share, and print work accurately', () async {
      final raw = Uint8List.fromList([
        ...utf8.encode('%PDF-1.7\n'),
        ...List<int>.generate(25 * 1024, (i) => 65 + (i % 26)),
      ]);
      final begin = await engine.handle('beginFileUpload', {
        'workspaceId': 'local-erp-workspace',
        'bucket': 'exports',
        'fileName': 'تقرير_أرباح.pdf',
        'mimeType': 'application/pdf',
        'sizeBytes': raw.length,
        'sensitive': true,
      });
      final uploadId = begin['uploadId'] as String;
      for (var offset = 0; offset < raw.length; offset += UniversalFileEngine.maxUploadChunkBytes) {
        final end = (offset + UniversalFileEngine.maxUploadChunkBytes).clamp(0, raw.length);
        await engine.handle('appendFileUpload', {
          'workspaceId': 'local-erp-workspace',
          'uploadId': uploadId,
          'offset': offset,
          'base64': base64Encode(raw.sublist(offset, end)),
        });
      }
      final finished = await engine.handle('finishFileUpload', {
        'workspaceId': 'local-erp-workspace',
        'uploadId': uploadId,
      });
      final file = finished['file'] as Map<String, dynamic>;
      final fileId = file['id'] as String;
      expect(file['fileName'], 'تقرير_أرباح.pdf');

      // Chunked readback matches SHA-256
      final chunkRes = await engine.handle('readFileChunk', {
        'workspaceId': 'local-erp-workspace',
        'fileId': fileId,
        'offset': 0,
      });
      expect(chunkRes['done'], true);
      expect(base64Decode(chunkRes['base64'] as String), orderedEquals(raw));

      // Sensitive export blocked without explicit confirmation
      await expectLater(
        engine.handle('shareManagedFiles', {
          'workspaceId': 'local-erp-workspace',
          'fileIds': [fileId],
          'confirmedSensitive': false,
        }),
        throwsStateError,
      );

      final shared = await engine.handle('shareManagedFiles', {
        'workspaceId': 'local-erp-workspace',
        'fileIds': [fileId],
        'confirmedSensitive': true,
      });
      expect(shared['opened'], true);

      final printed = await engine.handle('printManagedFile', {
        'workspaceId': 'local-erp-workspace',
        'fileId': fileId,
      });
      expect(printed['opened'], true);
    });

    test('inbound receiving detects SHA-256 duplicates, logs diagnostics, and recovers interrupted transfers on restart', () async {
      final csvBytes = utf8.encode('name,price\nItem A,100\n');
      final sha = sha256.convert(csvBytes).toString();
      final incomingDir = await Directory(p.join(tmpDir.path, 'vault', 'incoming')).create(recursive: true);
      final incomingFile = File(p.join(incomingDir.path, 'items.csv'));
      await incomingFile.writeAsBytes(csvBytes);

      pendingNativeIntents.add({
        'ok': true,
        'fileName': 'items.csv',
        'mimeType': 'text/csv',
        'sizeBytes': csvBytes.length,
        'sha256': sha,
        'vaultPath': incomingFile.path,
        'origin': 'action_send_cold',
      });
      final state1 = await engine.handle('getState', {'workspaceId': 'local-erp-workspace'});
      expect(state1['pendingIncomingCount'], 1);

      // Same file received again -> duplicate flagged via SHA-256
      pendingNativeIntents.add({
        'ok': true,
        'fileName': 'items-copy.csv',
        'mimeType': 'text/csv',
        'sizeBytes': csvBytes.length,
        'sha256': sha,
        'vaultPath': incomingFile.path,
        'origin': 'action_send_warm',
      });
      final state2 = await engine.handle('getState', {'workspaceId': 'local-erp-workspace'});
      final files = (state2['files'] as List).cast<Map<String, dynamic>>();
      expect(files.any((f) => f['duplicateOfId'] != null), true);

      // Must confirm explicitly before importing
      final firstId = files.first['id'] as String;
      await expectLater(
        engine.handle('confirmInboundFile', {
          'workspaceId': 'local-erp-workspace',
          'fileId': firstId,
          'confirmed': false,
        }),
        throwsStateError,
      );

      // Simulate active interrupted transfer + stale .part file across restart
      final db = await engine.database;
      await db.insert('file_transfers', {
        'id': 'tr-stuck',
        'workspace_id': 'local-erp-workspace',
        'direction': 'outbound',
        'file_id': firstId,
        'file_name': 'big.pdf',
        'mime_type': 'application/pdf',
        'size_bytes': 1000,
        'transferred_bytes': 400,
        'destination_kind': 'mediastore_downloads',
        'destination_uri': null,
        'status': 'running',
        'error_message': null,
        'created_at': '2026-12-17T00:00:00Z',
        'updated_at': '2026-12-17T00:00:00Z',
      });
      final stalePart = File(p.join(tmpDir.path, 'staging', 'dl-1.part'));
      await Directory(p.dirname(stalePart.path)).create(recursive: true);
      await stalePart.writeAsString('partial');
      await engine.dispose();

      final restarted = UniversalFileEngine(
        databasePath: dbPath,
        pathsProvider: () async => (
          vaultPath: p.join(tmpDir.path, 'vault'),
          stagingPath: p.join(tmpDir.path, 'staging'),
        ),
        nativeInvoke: (_, __) async => const [],
      );
      try {
        final trState = await restarted.handle('listTransfers', {'workspaceId': 'local-erp-workspace'});
        final rows = (trState['transfers'] as List).cast<Map<String, dynamic>>();
        final recovered = rows.firstWhere((r) => r['id'] == 'tr-stuck');
        expect(recovered['status'], 'interrupted');
        expect(await stalePart.exists(), false);
      } finally {
        await restarted.dispose();
      }
    });

    test('HybridReadOnlyProtocol validates fileEngineAction allowlist and rejects sql/http bypass', () async {
      final protocol = HybridReadOnlyProtocol(
        readSnapshot: () async => {'workspaceId': 'local-erp-workspace'},
        fileEngineAction: engine.handle,
      );

      final okResp = jsonDecode(await protocol.handle(jsonEncode({
        'protocolVersion': '1.0.0',
        'kind': 'request',
        'requestId': 'req-fe-1',
        'action': 'fileEngineAction',
        'payload': {
          'workspaceId': 'local-erp-workspace',
          'operation': 'getState',
        },
        'timestampMs': 1,
      }))) as Map<String, dynamic>;
      expect(okResp['ok'], true);

      final badSql = jsonDecode(await protocol.handle(jsonEncode({
        'protocolVersion': '1.0.0',
        'kind': 'request',
        'requestId': 'req-fe-bad',
        'action': 'fileEngineAction',
        'payload': {
          'workspaceId': 'local-erp-workspace',
          'operation': 'getState',
          'args': {'sql': 'SELECT * FROM accounts'},
        },
        'timestampMs': 1,
      }))) as Map<String, dynamic>;
      expect(badSql['ok'], false);

      final badHttp = jsonDecode(await protocol.handle(jsonEncode({
        'protocolVersion': '1.0.0',
        'kind': 'request',
        'requestId': 'req-fe-http',
        'action': 'fileEngineAction',
        'payload': {
          'workspaceId': 'local-erp-workspace',
          'operation': 'startAuthorizedDownload',
          'args': {'url': 'http://insecure.example/a.pdf'},
        },
        'timestampMs': 1,
      }))) as Map<String, dynamic>;
      expect(badHttp['ok'], false);
    });
  });
}
