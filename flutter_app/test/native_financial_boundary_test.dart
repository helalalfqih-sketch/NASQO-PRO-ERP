import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sqflite/sqflite.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:nasqo_pro_erp/hybrid/hybrid_read_only_protocol.dart';
import 'package:nasqo_pro_erp/models/erp_models.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';
import 'package:nasqo_pro_erp/services/local_account_commands.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_master_catalog.dart';

const workspace = 'local-erp-workspace';
const reportAccount = AccountRecord(
  id: 'qa-report', name: 'Synthetic report', category: AccountCategory.clients,
);

LedgerEntryRecord entry(String id, double amount, {double rate = 1}) =>
    LedgerEntryRecord(
      id: id, accountId: reportAccount.id, accountName: reportAccount.name,
      kind: LedgerKind.voucher, typeLabel: 'QA receipt',
      payment: PaymentMethod.credit, direction: EntryDirection.credit,
      amount: amount, exchangeRate: rate, entryNumber: 1,
      entryDate: '2026-11-01',
    );

Map<String, dynamic> account(String name, {double limit = 12.5}) => {
  'name': name, 'category': 'clients', 'currency': 'ريال',
  'openingBalance': 0, 'creditLimit': limit,
};

/// Deliberately modify the original numeric token, not a decoded double.
/// The checksum is recomputed so an unrelated checksum error cannot pass.
Uint8List changeBackupToken(Uint8List original, String oldToken, String newToken) {
  final envelope = jsonDecode(utf8.decode(original)) as Map<String, dynamic>;
  final payload = envelope['payload'] as String;
  final needle = '"creditLimit":$oldToken';
  final next = payload.replaceFirst(needle, '"creditLimit":$newToken');
  expect(next, isNot(payload), reason: 'Fixture must contain the original token');
  envelope['payload'] = next;
  envelope['sha256'] = sha256.convert(utf8.encode(next)).toString();
  return Uint8List.fromList(utf8.encode(jsonEncode(envelope)));
}

Map<String, dynamic> request(String id, String action, Map<String, dynamic> payload) => {
  'protocolVersion': '1.0.0', 'kind': 'request', 'requestId': id,
  'action': action, 'idempotencyKey': id, 'payload': payload,
};

final financialRejection = throwsA(anyOf(
  isA<FormatException>(), isA<ArgumentError>(), isA<StateError>(),
));

void main() {
  group('ACC-001 native financial input contract', () {
    for (final raw in [
      '1,23', '1 2', '١٬٢٣', '1,234٫56', '1e6', '0x10',
      'invalid', 'NaN', 'Infinity', '12.5000000000000001',
    ]) {
      test('rejects malformed or lossy required text: $raw', () {
        expect(() => AccountingEngine.parseArabicNumber(raw), financialRejection);
      });
    }

    test('preserves valid Arabic, Persian and ASCII decimals', () {
      final valid = <String, double>{
        '1,234.56': 1234.56, '١٬٢٣٤٫٥٦': 1234.56,
        '۱٬۲۳۴٫۵۶': 1234.56, '۱۲.۵': 12.5,
        '-١٢٫٣٤': -12.34, '0.00001': 0.00001,
        '0.123456789': 0.123456789, '.5': 0.5, '2.': 2,
      };
      for (final item in valid.entries) {
        expect(AccountingEngine.parseArabicNumber(item.key), item.value,
            reason: item.key);
      }
    });

    for (final raw in ['1,23', '1 2', '0x10', '12.5000000000000001']) {
      test('historical numeric decoder rejects malformed or lossy value: $raw', () {
        expect(() => LocalBackupRestore.numValue(raw), financialRejection);
      });
    }

    test('historical machine notation and existing precision remain readable', () {
      expect(LocalBackupRestore.numValue('1e-5'), 0.00001);
      expect(LocalBackupRestore.numValue('0.123456789'), 0.123456789);
      expect(LocalBackupRestore.numValue('1,234.56'), 1234.56);
      expect(LocalBackupRestore.numValue(null, 7), 7);
    });
  });

  group('ACC-002 native reports', () {
    test('account summary preserves exact decimal accumulation', () {
      final result = AccountingEngine.computeAccountSummary(
        reportAccount, [entry('a', 0.1), entry('b', 0.2)],
      );
      expect(result.creditTotal, 0.3);
      expect(result.netBalance, 0.3);
    });

    test('trial balance preserves exact totals across accounts', () {
      final result = AccountingEngine.computeTrialBalance(const [
        AccountRecord(id: 'a', name: 'A', category: AccountCategory.clients,
            openingBalance: 0.1),
        AccountRecord(id: 'b', name: 'B', category: AccountCategory.clients,
            openingBalance: 0.2),
      ], []);
      expect(result.totalCreditTurnover, 0.3);
      expect(result.totalClosingCredit, 0.3);
    });

    for (final rate in [-1.0, double.nan, double.infinity]) {
      test('report rejects invalid conversion rate: $rate', () {
        expect(() => AccountingEngine.computeAccountSummary(
          reportAccount, [entry('invalid-rate', 1, rate: rate)],
        ), financialRejection);
      });
    }

    test('existing positive rate below 0.0001 remains usable in reports', () {
      final result = AccountingEngine.computeAccountSummary(
        reportAccount, [entry('small-rate', 100000, rate: 0.00001)],
      );
      expect(result.creditTotal, 1);
      expect(result.netBalance, 1);
    });
  });

  group('ACC-001/002 native endpoint and backup SQLite boundaries', () {
    late Directory directory;
    late Database db;
    late LocalBackupRestore backup;
    late LocalAccountCommands accounts;
    late LocalMasterCatalog catalog;

    setUpAll(() async {
      sqfliteFfiInit();
      databaseFactory = databaseFactoryFfi;
      directory = await Directory.systemTemp.createTemp('nasqo-native-finance-qa-');
      await databaseFactory.setDatabasesPath(directory.path);
      final local = LocalDatabase.instance;
      db = await local.database;
      backup = LocalBackupRestore(local);
      accounts = LocalAccountCommands(local);
      catalog = LocalMasterCatalog(local);
    });

    // Every case owns an isolated synthetic workspace. A reproduced failure
    // must not contaminate another test or any existing user database.
    setUp(() async {
      await db.transaction((t) async {
        for (final table in LocalBackupRestore.tables.reversed) {
          await t.delete(table);
        }
      });
    });

    tearDownAll(() async {
      await db.close();
      await directory.delete(recursive: true);
    });

    Future<void> integrity() async {
      expect((await db.rawQuery('PRAGMA integrity_check')).single.values.single, 'ok');
      expect(await db.rawQuery('PRAGMA foreign_key_check'), isEmpty);
    }

    for (final token in ['12.5000000000000001', '1e-400']) {
      test('raw bridge number $token is rejected before a real SQLite write', () async {
        await accounts.save(workspace, 'original', account('Original'));
        final before = await backup.exportNative();
        var callbacks = 0;
        final endpoint = HybridReadOnlyProtocol(
          readSnapshot: () async => <String, dynamic>{},
          createAccount: (key, payload) async {
            callbacks++;
            final id = await accounts.save(workspace, key, payload);
            return {'id': id};
          },
        );
        const id = 'qa-lossy-token';
        final clean = jsonEncode(request(id, 'saveAccount', {
          'workspaceId': workspace, 'payload': account('Should not be saved'),
        }));
        final raw = clean.replaceFirst('"creditLimit":12.5', '"creditLimit":$token');
        expect(raw, isNot(clean));
        final response = jsonDecode(await endpoint.handle(raw)) as Map<String, dynamic>;
        final after = await backup.exportNative();
        final error = response['error'];
        expect({
          'ok': response['ok'], 'requestId': response['requestId'],
          'action': response['action'], 'error': error is Map ? error['code'] : null,
          'callbacks': callbacks, 'unchanged': base64Encode(before) == base64Encode(after),
        }, {
          'ok': false, 'requestId': id, 'action': 'saveAccount',
          'error': 'VALIDATION_ERROR', 'callbacks': 0, 'unchanged': true,
        });
        await integrity();
      });
    }

    test('a valid native bridge request persists a small positive currency rate', () async {
      final endpoint = HybridReadOnlyProtocol(
        readSnapshot: () async => <String, dynamic>{},
        manageCatalog: (action, key, payload) async {
          expect(action, 'saveCurrency');
          await catalog.saveCurrency(workspace, key, payload['payload'] as Map<String, dynamic>);
          return <String, dynamic>{};
        },
      );
      final clean = jsonEncode(request('qa-valid-rate', 'saveCurrency', {
        'workspaceId': workspace,
        'payload': {'name': 'دولار', 'symbol': 'USD', 'nameSecondary': '',
          'ratePrimary': 0.00001, 'rateSecondary': 0.00002},
      }));
      final raw = clean.replaceFirst('"ratePrimary":0.00001', '"ratePrimary":1e-5');
      expect(raw, isNot(clean));
      final response = jsonDecode(await endpoint.handle(raw)) as Map<String, dynamic>;
      expect(response['ok'], true);
      final currency = (await LocalMasterCatalog.read(db, 'currencies'))
          .singleWhere((row) => row['name'] == 'دولار');
      expect(currency['ratePrimary'], 0.00001);
      expect(currency['rateSecondary'], 0.00002);
      await integrity();
    });

    test('native backup inspection rejects a checksum-valid lossy numeric token', () async {
      await accounts.save(workspace, 'original', account('Original'));
      final before = await backup.exportNative();
      final corrupt = changeBackupToken(before, '12.5', '12.5000000000000001');
      final file = await File('${directory.path}/lossy.back').writeAsBytes(corrupt);
      await expectLater(backup.inspect(file, 'lossy.back'), financialRejection);
      expect(await backup.exportNative(), orderedEquals(before));
      await integrity();
    });

    test('native restore rejects malformed numeric column without replacing data', () async {
      await accounts.save(workspace, 'original', account('Original'));
      final before = await backup.exportNative();
      final goodFile = await File('${directory.path}/good.back').writeAsBytes(before);
      final good = await backup.inspect(goodFile, 'good.back');
      final corrupt = changeBackupToken(before, '12.5', '"1,23"');
      // The restore service must revalidate the original bytes even if an
      // already-inspected candidate is constructed with a mutable preview.
      final candidate = BackupCandidate(
        'malformed.back', LocalBackupRestore.nativeFormat, corrupt,
        sha256.convert(corrupt).toString(), good.collections, good.meta,
        good.nativeTables,
      );
      await expectLater(backup.restoreNative(candidate,
        replacementSha: sha256.convert(before).toString()), financialRejection);
      expect(await backup.exportNative(), orderedEquals(before));
      await integrity();
    });

    test('native roundtrip preserves valid historical precision and small rates', () async {
      await accounts.save(workspace, 'history', account('History', limit: 0.123456789));
      await catalog.saveCurrency(workspace, 'history-rate', {
        'name': 'دولار', 'symbol': 'USD', 'nameSecondary': '',
        'ratePrimary': 0.00001, 'rateSecondary': 0.00002,
      });
      final before = await backup.exportNative();
      final file = await File('${directory.path}/historical.back').writeAsBytes(before);
      final candidate = await backup.inspect(file, 'historical.back');
      await backup.restoreNative(candidate, replacementSha: sha256.convert(before).toString());
      final restored = (await db.query('accounts')).single;
      expect(restored['creditLimit'], 0.123456789);
      final currency = (await LocalMasterCatalog.read(db, 'currencies'))
          .singleWhere((row) => row['name'] == 'دولار');
      expect(currency['ratePrimary'], 0.00001);
      expect(currency['rateSecondary'], 0.00002);
      expect(await backup.exportNative(), orderedEquals(before));
      await integrity();
    });
  });
}
