import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';
import 'package:nasqo_pro_erp/services/local_account_commands.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_document_commands.dart';
import 'package:sqflite/sqflite.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

import 'native_restore_fx_test.dart' show withLedgerRate;

String digest(Object values) => sha256.convert(utf8.encode(jsonEncode(values))).toString();

Future<Map<String, String>> capture(Database db) async {
  final schema = await db.rawQuery(
    'SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name',
  );
  final result = {
    'schema': digest(schema),
    'user_version': digest(await db.rawQuery('PRAGMA user_version')),
    'application_id': digest(await db.rawQuery('PRAGMA application_id')),
  };
  for (final entry in schema.where((row) => row['type'] == 'table')) {
    final name = entry['name'] as String;
    final quoted = name.replaceAll('"', '""');
    final rows = await db.rawQuery('SELECT * FROM "$quoted"');
    result[name] = digest(rows.map(jsonEncode).toList()..sort());
  }
  return result;
}

void main() {
  final format = Platform.environment['NASQO_COLD_FORMAT'] ?? 'json';
  test('an invalid $format restore preserves financial data after every SQLite handle closes', () async {
    expect(format, isIn(['json', 'sqlite']));
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    final temp = await Directory.systemTemp.createTemp('nasqo-restore-cold-');
    await databaseFactory.setDatabasesPath(temp.path);
    final local = LocalDatabase.instance;
    final db = await local.database;
    addTearDown(() async {
      if (db.isOpen) await db.close();
      await temp.delete(recursive: true);
    });

    const workspace = 'local-erp-workspace';
    final backup = LocalBackupRestore(local);
    final accounts = LocalAccountCommands(local);
    final docs = LocalDocumentCommands(local);
    Future<String> addAccount(String key, String name) => accounts.save(workspace, key, {
      'name': name, 'category': 'clients', 'currency': 'ريال',
    });
    final account = await addAccount('cold-customer', 'QA customer');
    final other = await addAccount('cold-counterpart', 'QA counterpart');
    Future<void> post(int number, int amount) async {
      await docs.post(workspace, 'cold-$number', {
        'accountId': account, 'counterpartAccountId': other, 'kind': 'voucher',
        'direction': 'credit', 'payment': 'balance', 'currency': 'ريال', 'amount': amount,
        'entryNumber': number, 'entryDate': '2026-12-01',
      });
    }

    await post(1, 400);
    final file = File('${temp.path}/incoming.$format');
    if (format == 'sqlite') {
      await db.execute('VACUUM INTO ?', [file.path]);
      final fixture = await openDatabase(file.path, singleInstance: false);
      try {
        expect(await fixture.update('ledger_entries', {'exchangeRate': -1}), 1);
      } finally {
        await fixture.close();
      }
    } else {
      await file.writeAsBytes(withLedgerRate(await backup.exportNative(), 0), flush: true);
    }

    await post(2, 7);
    await local.saveUiPreferences({'theme': 'dark'});
    Future<double?> credit(Database reader) async {
      final snapshot = await local.loadSnapshot(executor: reader);
      final customer = snapshot.accounts.singleWhere((row) => row.id == account);
      try {
        return AccountingEngine.computeAccountSummary(customer, snapshot.ledger).creditTotal;
      } on FormatException {
        return null;
      }
    }

    expect(await credit(db), 407);
    expect((await db.rawQuery('SELECT COUNT(*) AS n FROM journal_entries')).single['n'], 2);
    final totals = (await db.rawQuery(
      'SELECT SUM(debit_minor) AS debit, SUM(credit_minor) AS credit FROM journal_lines',
    )).single;
    expect(totals['debit'], totals['credit']);
    expect(totals['debit'], greaterThan(0));
    final destination = await capture(db);
    final replacement = await backup.replacementBackup();
    expect(replacement, isNotNull);
    var rejected = false;
    try {
      final candidate = await backup.inspect(file, file.uri.pathSegments.last);
      await backup.restoreNative(candidate, replacementSha: sha256.convert(replacement!).toString());
    } on FormatException {
      rejected = true;
    } on ArgumentError {
      rejected = true;
    } on StateError {
      rejected = true;
    }

    final path = db.path;
    await db.close();
    expect(db.isOpen, isFalse);
    final fresh = await openDatabase(path, readOnly: true, singleInstance: false);
    try {
      expect((await fresh.rawQuery('PRAGMA integrity_check')).single.values.single, 'ok');
      expect(await fresh.rawQuery('PRAGMA foreign_key_check'), isEmpty);
      final after = await capture(fresh);
      final keys = {...destination.keys, ...after.keys};
      final changed = keys.where((name) => destination[name] != after[name]).toList()..sort();
      expect({'rejected': rejected, 'changed': changed, 'reportCredit': await credit(fresh)},
          {'rejected': true, 'changed': <String>[], 'reportCredit': 407});
    } finally {
      await fresh.close();
    }
  });
}
