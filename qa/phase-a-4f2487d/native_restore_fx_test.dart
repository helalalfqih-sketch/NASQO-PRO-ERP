import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';
import 'package:nasqo_pro_erp/services/local_account_commands.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_document_commands.dart';
import 'package:sqflite/sqflite.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

/// Represents a native JSON envelope with a correct checksum, including when
/// its typed accounting contents are invalid.
Uint8List withLedgerRate(Uint8List original, num rate) {
  final envelope = jsonDecode(utf8.decode(original)) as Map<String, dynamic>;
  final payload = jsonDecode(envelope['payload'] as String) as Map<String, dynamic>;
  final row = (payload['tables']['ledger_entries'] as List).single as Map<String, dynamic>;
  expect(row['exchangeRate'], 1);
  row['exchangeRate'] = rate;
  final encoded = jsonEncode(payload);
  envelope['payload'] = encoded;
  envelope['sha256'] = sha256.convert(utf8.encode(encoded)).toString();
  return Uint8List.fromList(utf8.encode(jsonEncode(envelope)));
}

void main() => registerNativeRestoreFxTests(useSqliteFile: false);

void registerNativeRestoreFxTests({required bool useSqliteFile}) {
  const workspace = 'local-erp-workspace';
  late Directory directory;
  late Database db;
  late String primary;
  late String destinationMarker;
  late Uint8List original;
  late File sourceFile;
  late BackupCandidate originalCandidate;
  final local = LocalDatabase.instance;
  final backup = LocalBackupRestore(local);
  final accounts = LocalAccountCommands(local);

  Future<String> createAccount(String key, String name) =>
      accounts.save(workspace, key, {'name': name, 'category': 'clients', 'currency': 'ريال'});

  Future<BackupCandidate> inspect(Uint8List bytes) async {
    final file = await File('${directory.path}/fixture.back').writeAsBytes(bytes, flush: true);
    return backup.inspect(file, 'fixture.back');
  }

  Future<void> replace(BackupCandidate archive) async {
    final current = await backup.replacementBackup();
    await backup.restoreNative(archive,
        replacementSha: current == null ? null : sha256.convert(current).toString());
  }

  Future<BackupCandidate> candidateWithRate(num rate) async {
    if (!useSqliteFile) return inspect(withLedgerRate(original, rate));
    final file = await sourceFile.copy('${directory.path}/rate-$rate.sqlite');
    final source = await openDatabase(file.path, singleInstance: false);
    try {
      expect(await source.update('ledger_entries', {'exchangeRate': rate}), 1);
    } finally {
      await source.close();
    }
    final candidate = await backup.inspect(file, 'fixture.sqlite');
    expect(candidate.format, 'native-sqlite');
    return candidate;
  }

  setUpAll(() async {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    directory = await Directory.systemTemp.createTemp('nasqo-native-restore-fx-');
    await databaseFactory.setDatabasesPath(directory.path);
    db = await local.database;
    primary = await createAccount('primary', 'QA primary');
    final counterpart = await createAccount('counterpart', 'QA counterpart');
    await LocalDocumentCommands(local).post(workspace, 'doc', {
      'accountId': primary, 'counterpartAccountId': counterpart, 'kind': 'voucher',
      'direction': 'credit', 'payment': 'balance', 'currency': 'ريال', 'amount': 400,
      'entryNumber': 1, 'entryDate': '2026-12-01',
    });
    original = await backup.exportNative();
    originalCandidate = await inspect(original);
    if (useSqliteFile) {
      sourceFile = File('${directory.path}/source.sqlite');
      await db.execute('VACUUM INTO ?', [sourceFile.path]);
    }
  });

  setUp(() async {
    await replace(originalCandidate);
    destinationMarker = await createAccount('marker', 'QA destination only');
  });

  tearDownAll(() async {
    await db.close();
    await directory.delete(recursive: true);
  });

  Future<Map<String, Object?>> readCommitted() async {
    final reader = await openDatabase(db.path, readOnly: true, singleInstance: false);
    try {
      expect((await reader.rawQuery('PRAGMA integrity_check')).single.values.single, 'ok');
      expect(await reader.rawQuery('PRAGMA foreign_key_check'), isEmpty);
      final state = await local.loadSnapshot(executor: reader);
      final account = state.accounts.singleWhere((row) => row.id == primary);
      final rate = (await reader.query('ledger_entries', columns: ['exchangeRate'])).single['exchangeRate'];
      double? reportedCredit;
      try {
        reportedCredit = AccountingEngine.computeAccountSummary(account, state.ledger).creditTotal;
      } on FormatException {
        // A rate rejected by the report remains visible in the persisted result.
      }
      return {
        'storedRate': rate,
        'markerPresent': state.accounts.any((row) => row.id == destinationMarker),
        'reportCredit': reportedCredit,
      };
    } finally {
      await reader.close();
    }
  }

  test('restore retains small positive historical ledger FX and its report value', () async {
    await replace(await candidateWithRate(0.00001));
    expect(await readCommitted(), {'storedRate': 0.00001, 'markerPresent': false, 'reportCredit': 0.004});
  });

  for (final rate in [0, -1]) {
    test('invalid native ledger FX $rate must be rejected before replacement', () async {
      final before = await backup.exportNative();
      var rejected = false;
      try {
        await replace(await candidateWithRate(rate));
      } on FormatException {
        rejected = true;
      } on ArgumentError {
        rejected = true;
      } on StateError {
        rejected = true;
      }
      expect({
        'rejected': rejected,
        'snapshotUnchanged': sha256.convert(await backup.exportNative()).toString() == sha256.convert(before).toString(),
        ...await readCommitted(),
      }, {
        'rejected': true, 'snapshotUnchanged': true, 'storedRate': 1,
        'markerPresent': true, 'reportCredit': 400,
      });
    });
  }
}
