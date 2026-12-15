import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart' show sha256;
import 'package:cryptography/cryptography.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/hybrid_read_only_protocol.dart';
import 'package:nasqo_pro_erp/services/backup_encryption.dart';
import 'package:nasqo_pro_erp/services/local_account_commands.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

const workspace = 'local-erp-workspace';

Uint8List editSnapshot(Uint8List source, void Function(Map<String, dynamic>) edit,
    {bool updateChecksum = true}) {
  final root = jsonDecode(utf8.decode(source)) as Map<String, dynamic>;
  final body = jsonDecode(root['payload'] as String) as Map<String, dynamic>;
  edit(body);
  final payload = jsonEncode(body);
  root['payload'] = payload;
  if (updateChecksum) root['sha256'] = sha256.convert(utf8.encode(payload)).toString();
  return Uint8List.fromList(utf8.encode(jsonEncode(root)));
}

void main() {
  test('CR-BKP-001: manual backupWorkspace rejects local-prompt and bridge keys while ordinary local export and cancellation work', () async {
    var ordinary = 0;
    var cancelledCalls = 0;
    Future<bool> plainSave() async { ordinary++; return true; }
    Future<bool> plainCancel() async { cancelledCalls++; return false; }
    final protocol = HybridReadOnlyProtocol(
      readSnapshot: () async => {},
      exportBackup: plainSave,
    );
    final cancellingProtocol = HybridReadOnlyProtocol(
      readSnapshot: () async => {},
      exportBackup: plainCancel,
    );
    Future<Map> request(HybridReadOnlyProtocol host, {String target = 'local-prompt',
        Map<String, dynamic> extra = const {}}) async =>
      jsonDecode(await host.handle(jsonEncode({
        'protocolVersion': '1.0.0', 'kind': 'request', 'requestId': 'portable-test',
        'action': 'backupWorkspace',
        'payload': {'workspaceId': workspace, 'target': target, ...extra},
      }))) as Map;
    final rejectedPrompt = await request(protocol, target: 'local-prompt');
    expect(rejectedPrompt['ok'], isFalse);
    expect(rejectedPrompt['error']['code'], 'VALIDATION_ERROR');
    final rejectedPromptOnCancelHost = await request(cancellingProtocol, target: 'local-prompt');
    expect(rejectedPromptOnCancelHost['ok'], isFalse);
    expect(rejectedPromptOnCancelHost['error']['code'], 'VALIDATION_ERROR');
    expect((await request(protocol, target: 'local', extra: {'recoveryKey': 'forbidden'}))['ok'], isFalse);
    expect((await request(protocol, target: 'local', extra: {'workspaceId': 'other'}))['ok'], isFalse);
    expect(ordinary, 0);
    expect(cancelledCalls, 0);
    expect((await request(cancellingProtocol, target: 'local'))['data'], {'saved': false});
    expect(cancelledCalls, 1);
    expect((await request(protocol, target: 'local'))['data'], {'saved': true});
    expect(ordinary, 1);
  });

  test('portable and Drive V1 envelopes interoperate, keys stay external and nonces change', () async {
    // Independent Python AESGCM synthetic vector. AAD is the V1 header,
    // key octets 0..31, nonce octets 0..11, then tag before ciphertext.
    final vector = base64Decode(
      'TkFTUU8tRFJJVkUtQkFDS1VQLVYxAAECAwQFBgcICQoL35BPQ/xX3cE9S9BKBVXx2DwgtWmggatvwSj64sXLQl2t5rcEwEoi');
    final testKey = SecretKey(List<int>.generate(32, (i) => i));
    expect(utf8.decode(await BackupEncryption.decryptPortable(vector, testKey)), '{"creditLimit":0.00001}');
    final bytes = Uint8List.fromList(utf8.encode('synthetic confidential data'));
    final key = await BackupEncryption.newRecoveryKey();
    final recovery = await BackupEncryption.exportRecoveryKey(key);
    final imported = BackupEncryption.importRecoveryKey(recovery);
    final encrypted = await BackupEncryption.encryptPortable(bytes, key);
    expect(BackupEncryption.hasEnvelopeHeader(encrypted), isTrue);
    expect(encrypted.length, bytes.length + BackupEncryption.envelopeOverhead);
    expect(await BackupEncryption.encryptPortable(bytes, key), isNot(orderedEquals(encrypted)));
    expect(await BackupEncryption.decrypt(encrypted, imported), orderedEquals(bytes));
    final drive = await BackupEncryption.encrypt(bytes, key);
    expect(await BackupEncryption.decryptPortable(drive, imported), orderedEquals(bytes));
    await expectLater(BackupEncryption.encryptPortable(Uint8List(0), key), throwsFormatException);
    expect(() => BackupEncryption.importRecoveryKey('invalid'), throwsFormatException);
  });

  test('authenticated native JSON and SQLite restore preserve exact rows and roll back invalid data', () async {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    final dir = await Directory.systemTemp.createTemp('nasqo-portable-test-');
    await databaseFactory.setDatabasesPath(dir.path);
    final local = LocalDatabase.instance;
    final db = await local.database;
    final backups = LocalBackupRestore(local);
    final accounts = LocalAccountCommands(local);
    const name = 'qa.encrypted.back';
    final file = File('${dir.path}/$name');
    final key = await BackupEncryption.newRecoveryKey();
    final wrong = await BackupEncryption.newRecoveryKey();
    final recovered = BackupEncryption.importRecoveryKey(await BackupEncryption.exportRecoveryKey(key));
    Future<BackupCandidate?> openBytes(Uint8List bytes, {String filename = name}) async {
      await file.writeAsBytes(bytes, flush: true);
      return backups.inspectPortable(file, filename, requestRecoveryKey: () async => recovered);
    }
    Future<BackupCandidate> protected(Uint8List bytes) async =>
        (await openBytes(await BackupEncryption.encryptPortable(bytes, key)))!;
    Future<String> lease() async => sha256.convert((await backups.replacementBackup())!).toString();

    try {
      final id = await accounts.save(workspace, 'portable-source', {
        'name': 'Synthetic source', 'currency': 'ريال', 'category': 'clients',
        'creditLimit': 0.00001,
      });
      final original = await backups.exportNative();
      final encrypted = await BackupEncryption.encryptPortable(original, key);
      final verified = (await openBytes(encrypted, filename: 'renamed.back'))!;
      expect(verified.native, isTrue);
      expect(verified.bytes, orderedEquals(original));
      expect(verified.nativeTables!['accounts']!.single['creditLimit'], 0.00001);
      expect(await file.readAsBytes(), orderedEquals(encrypted));
      expect(await backups.inspectPortable(file, name, requestRecoveryKey: () async => null), isNull);
      await expectLater(backups.inspectPortable(file, name, requestRecoveryKey: () async => wrong),
          throwsA(isA<SecretBoxAuthenticationError>()));
      for (final i in [0, BackupEncryption.headerLength, BackupEncryption.headerLength + 12, encrypted.length - 1]) {
        final tampered = Uint8List.fromList(encrypted);
        tampered[i] ^= 1;
        await expectLater(openBytes(tampered),
            i == 0 ? throwsFormatException : throwsA(isA<SecretBoxAuthenticationError>()));
      }
      await expectLater(openBytes(encrypted.sublist(0, BackupEncryption.envelopeOverhead)), throwsFormatException);
      await expectLater(openBytes(original), throwsFormatException);
      await expectLater(protected(editSnapshot(original, (body) {
        body['schemaVersion'] = 9;
      }, updateChecksum: false)), throwsFormatException);
      await expectLater(protected(editSnapshot(original, (body) {
        body['schemaVersion'] = LocalDatabase.dbVersion + 1;
      })), throwsFormatException);
      await expectLater(protected(editSnapshot(original, (body) {
        body['schemaVersion'] = 10;
        body['tables'].remove('legacy_stock_openings');
      })), throwsFormatException);
      await expectLater(protected(editSnapshot(original, (body) {
        body['tables']['ledger_entries'] = null;
      })), throwsFormatException);
      expect(await backups.exportNative(), orderedEquals(original));

      for (final version in [7, 8, 9, 10]) {
        final historical = editSnapshot(original, (body) {
          body['schemaVersion'] = version;
          final tables = body['tables'] as Map;
          if (version < 9) tables.remove('legacy_stock_openings');
          if (version < 8) {
            for (final table in LocalBackupRestore.legacyOperationalTables) {
              tables.remove(table);
            }
          }
        });
        await file.writeAsBytes(historical, flush: true);
        final legacy = (await backups.inspectPortable(file, 'legacy.back',
            requestRecoveryKey: () async => throw StateError('Legacy file requested a key')))!;
        expect(legacy.nativeTables!['accounts']!.single['id'], id);
        expect(legacy.bytes, orderedEquals(historical));
        await backups.restoreNative(legacy, replacementSha: await lease());
        expect(await backups.exportNative(), orderedEquals(original));
      }

      // Snapshot a real, consistent SQLite file without closing the live connection.
      final snapshot = File('${dir.path}/qa.sqlite');
      await db.execute('VACUUM INTO ?', [snapshot.path]);
      final sqlite = await protected(await snapshot.readAsBytes());
      expect(sqlite.format, 'native-sqlite');
      final oldLease = await lease();
      await accounts.save(workspace, 'portable-destination', {
        'name': 'Synthetic destination', 'currency': 'ريال', 'category': 'clients',
      });
      final destination = await backups.exportNative();
      await expectLater(backups.restoreNative(verified, replacementSha: oldLease), throwsStateError);
      expect(await backups.exportNative(), orderedEquals(destination));
      final invalid = await protected(editSnapshot(original, (body) {
        body['tables']['accounts'].single['unexpectedColumn'] = 1;
      }));
      // Column verification runs after prepareRestoreDestination within the transaction.
      await expectLater(backups.restoreNative(invalid, replacementSha: await lease()), throwsFormatException);
      expect(await backups.exportNative(), orderedEquals(destination));
      await backups.restoreNative(verified, replacementSha: await lease());
      expect(await backups.exportNative(), orderedEquals(original));
      await backups.restoreNative(sqlite, replacementSha: await lease());
      expect(await backups.exportNative(), orderedEquals(original));
      final path = db.path;
      await db.close();
      final reopened = await databaseFactoryFfi.openDatabase(path,
          options: OpenDatabaseOptions(readOnly: true, singleInstance: false));
      try {
        final restored = (await reopened.query('accounts')).single;
        expect(restored['id'], id);
        expect(restored['creditLimit'], 0.00001);
        expect((await reopened.rawQuery('PRAGMA integrity_check')).single.values.single, 'ok');
        expect(await reopened.rawQuery('PRAGMA foreign_key_check'), isEmpty);
      } finally {
        await reopened.close();
      }
    } finally {
      if (db.isOpen) await db.close();
      await dir.delete(recursive: true);
    }
  });
}
