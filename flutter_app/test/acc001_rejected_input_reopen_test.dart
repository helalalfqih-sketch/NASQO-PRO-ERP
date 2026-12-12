import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:sqflite/sqflite.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_account_commands.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_master_catalog.dart';

const workspace = 'local-erp-workspace';

Map<String, dynamic> account(String name, Object? creditLimit,
    {Object? openingBalance = 0}) => {
  'name': name,
  'category': 'clients',
  'currency': 'ريال',
  'creditLimit': creditLimit,
  'openingBalance': openingBalance,
  'isCashAccount': false,
};

void main() {
  test('ACC-001 native SQLite invalid input rejects atomically after real close/reopen',
      () async {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    final directory =
        await Directory.systemTemp.createTemp('nasqo-acc001-native-reopen-');
    await databaseFactory.setDatabasesPath(directory.path);
    final local = LocalDatabase.instance;
    Database? db;
    try {
      db = await local.database;
      final commands = LocalAccountCommands(local);
      final catalog = LocalMasterCatalog(local);
      final backup = LocalBackupRestore(local);

      final validId = await commands.save(
        workspace, 'qa_valid_standard', account('QA Standard', 12.5));
      final historicalId = await commands.save(
        workspace, 'qa_valid_historical', account('QA Historical', 0.123456789));
      await catalog.saveCurrency(workspace, 'qa_micro_rate', {
        'name': 'دولار',
        'symbol': 'USD',
        'nameSecondary': '',
        'ratePrimary': 0.00001,
        'rateSecondary': 0.00002,
      });

      final beforeAccounts = await db.query('accounts', orderBy: 'id ASC');
      final beforeCurrencies = await db.query('currencies', orderBy: 'id ASC');
      final beforeBytes = await backup.exportNative();

      final invalid = <Object>[
        '1,23',
        '',
        '90071992547409.91',
        -1,
        1000000000001,
        double.nan,
        double.infinity,
        double.negativeInfinity,
      ];
      for (var i = 0; i < invalid.length; i++) {
        final value = invalid[i];
        await expectLater(
          commands.save(workspace, 'qa_invalid_$i',
              account('QA Rejected $i', value)),
          throwsA(isA<ArgumentError>()),
          reason: 'Malformed or unsafe creditLimit was accepted: $value',
        );
        expect(await db.query('accounts', orderBy: 'id ASC'),
            beforeAccounts, reason: 'Rejected account mutated SQLite: $value');
        expect(await backup.exportNative(), orderedEquals(beforeBytes));
      }

      for (final value in ['1,23', 12.5]) {
        await expectLater(
          commands.save(workspace, 'qa_bad_opening_${value.toString().replaceAll(RegExp(r'[^a-zA-Z0-9]'), '')}',
              account('QA Invalid Opening $value', 0,
                  openingBalance: value)),
          throwsA(isA<ArgumentError>()),
        );
        expect(await db.query('accounts', orderBy: 'id ASC'), beforeAccounts);
        expect(await backup.exportNative(), orderedEquals(beforeBytes));
      }

      // This closes the authoritative SQLite connection, not just a widget.
      await db.close();
      db = await local.database;
      expect(db.isOpen, true);
      expect(await db.query('accounts', orderBy: 'id ASC'), beforeAccounts);
      expect(await db.query('currencies', orderBy: 'id ASC'), beforeCurrencies);
      expect(await backup.exportNative(), orderedEquals(beforeBytes));
      final standard = (await db.query('accounts',
          where: 'id = ?', whereArgs: [validId])).single;
      final historical = (await db.query('accounts',
          where: 'id = ?', whereArgs: [historicalId])).single;
      expect(standard['creditLimit'], 12.5);
      expect(historical['creditLimit'], 0.123456789);
      final usd = (await LocalMasterCatalog.read(db, 'currencies'))
          .singleWhere((row) => row['name'] == 'دولار');
      expect(usd['ratePrimary'], 0.00001);
      expect(usd['rateSecondary'], 0.00002);
      expect((await db.rawQuery('PRAGMA integrity_check')).single.values.single,
          'ok');
      expect(await db.rawQuery('PRAGMA foreign_key_check'), isEmpty);
    } finally {
      if (db != null && db.isOpen) await db.close();
      await directory.delete(recursive: true);
    }
  });
}
