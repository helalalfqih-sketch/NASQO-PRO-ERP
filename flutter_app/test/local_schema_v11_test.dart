import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/stock_invoice_commands.dart';
import 'package:nasqo_pro_erp/services/local_schema_integrity.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

const verifier = '../scripts/verify-android-upgrade-data.py';

Future<String> python(List<String> args) async {
  final result = await Process.run('python3', args);
  expect(result.exitCode, 0, reason: '${result.stdout}\n${result.stderr}');
  return result.stdout as String;
}

Future<Map<String, dynamic>> verify(String path, String manifest) async =>
    jsonDecode(await python([verifier, 'verify', path, manifest]))
        as Map<String, dynamic>;

Future<Database> raw(String path) => databaseFactory.openDatabase(path,
    options: OpenDatabaseOptions(singleInstance: false));

Future<String> plan(Database db, String query) async =>
    (await db.rawQuery('EXPLAIN QUERY PLAN $query'))
        .map((row) => row['detail'])
        .join('\n');

void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;
  final local = LocalDatabase.instance;
  late String path;
  late String manifest;

  setUp(() async {
    final dir = await Directory.systemTemp.createTemp('nasqo-db11-');
    addTearDown(() => dir.delete(recursive: true));
    await databaseFactory.setDatabasesPath(dir.path);
    path = p.join(dir.path, LocalDatabase.dbName);
    manifest = p.join(dir.path, 'manifest.json');
    // Create the actual previous DDL before running LocalDatabase.onUpgrade.
    await python([
      '-c',
      '''import runpy, sys
sys.path.insert(0, '..')
from pathlib import Path
runpy.run_path(sys.argv[1])['seed_db'](
    Path(sys.argv[2]), Path(sys.argv[3]), allow_create=True)
''',
      verifier,
      path,
      manifest,
    ]);
  });

  test('v10 to v11 preserves all 26 tables and survives reopen and backup', () async {
    final digest = await verify(path, manifest);
    expect(digest['userVersion'], 10);
    final data = jsonDecode(await File(manifest).readAsString()) as Map;
    expect(data['canonicalRecords'], hasLength(26));
    const queries = {
      'ledger_account_date': "SELECT * FROM ledger_entries WHERE accountId='acc_cust_1' ORDER BY entryDate",
      'ledger_counterpart': "SELECT * FROM ledger_entries WHERE counterpartAccountId='acc_cash_1'",
      'ledger_document': "SELECT * FROM ledger_entries WHERE documentNumber='SAL-1001'",
      'inventory_warehouse': "SELECT * FROM inventory_items WHERE warehouseId='wh_main'",
      'invoice_item': "SELECT * FROM invoice_lines WHERE item_id='item_1'",
      'invoice_ledger': "SELECT * FROM invoice_lines WHERE ledger_id='inv_sale_1'",
      'movements_item': "SELECT * FROM stock_movements WHERE item_id='item_1'",
    };
    final old = await raw(path);
    try {
      for (final query in queries.values) {
        expect(await plan(old, query), contains('SCAN'));
      }
    } finally {
      await old.close();
    }

    for (var attempt = 0; attempt < 2; attempt++) {
      final db = await local.database;
      try {
        await LocalSchemaIntegrity.install(db);
        expect((await db.rawQuery('PRAGMA foreign_keys')).single.values.single, 1);
        expect(await db.rawQuery('PRAGMA foreign_key_check'), isEmpty);
        expect((await db.rawQuery('PRAGMA integrity_check')).single.values.single, 'ok');
        for (final query in queries.entries) {
          final detail = await plan(db, query.value);
          expect(detail, contains('SEARCH'));
          expect(detail, contains(query.key));
        }
        final result = await verify(path, manifest);
        expect(result['userVersion'], 11);
        expect(result['upgradeMode'], 'cross-schema-migration');
        expect(result['canonicalSha256'], digest['canonicalSha256']);
        expect(result['journalBalancedMinor'], 962500);
        expect(result['backupRoundtrip']['restoredVerified'], isTrue);
        for (final sql in [
          "UPDATE ledger_entries SET accountId='missing'",
          "UPDATE ledger_entries SET counterpartAccountId='missing'",
          "UPDATE inventory_items SET warehouseId='missing'",
          "UPDATE inventory_items SET warehouseId=''",
          "UPDATE invoice_lines SET item_id='missing'",
          "UPDATE warehouses SET id='changed'",
          'DELETE FROM warehouses',
          "DELETE FROM accounts WHERE id='acc_sales_1'",
        ]) {
          await expectLater(db.execute(sql), throwsA(isA<DatabaseException>()));
        }
        expect((await verify(path, manifest))['canonicalSha256'], digest['canonicalSha256']);
      } finally {
        await db.close();
      }
    }
  });

  Future<Map<String, List<Map<String, Object?>>>> capture(Database db) async {
    final names = await db.rawQuery(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
    return {
      for (final row in names)
        row['name'] as String: await db.query(row['name'] as String, orderBy: 'rowid'),
    };
  }

  for (final version in [7, 8, 9]) {
    test('synthetic v$version retains supported tables and fractional balances', () async {
      final old = await raw(path);
      try {
        // Derive earlier layouts in the disposable seed only. v8 introduced
        // operational history, v9 added openings and v10 declared REAL units.
        await old.execute('PRAGMA foreign_keys = OFF');
        if (version < 9) await old.execute('DROP TABLE legacy_stock_openings');
        if (version < 8) {
          for (final table in ['legacy_operational_source', 'legacy_operational_rows',
            'legacy_operational_chunks', 'legacy_unverified_stock']) {
            await old.execute('DROP TABLE $table');
          }
        }
        for (final table in ['stock_posting_lines', if (version == 9) 'legacy_stock_openings']) {
          final create = (await old.rawQuery(
              "SELECT sql FROM sqlite_master WHERE type='table' AND name=?", [table]))
              .single['sql'] as String;
          await old.execute('ALTER TABLE $table RENAME TO seed_detail');
          await old.execute(create.replaceFirst('quantity REAL', 'quantity INTEGER'));
          await old.execute('INSERT INTO $table SELECT * FROM seed_detail');
          await old.execute('DROP TABLE seed_detail');
        }
        await old.execute('CREATE INDEX stock_posting_item ON stock_posting_lines(item_id)');
        await old.execute('PRAGMA user_version = $version');
        final before = await capture(old);
        await old.close();
        final db = await local.database;
        try {
          final after = await capture(db);
          expect(after, hasLength(26));
          for (final table in before.keys) {
            expect(after[table], before[table], reason: table);
          }
          for (final table in ['stock_posting_lines', 'legacy_stock_openings']) {
            final columns = await db.rawQuery('PRAGMA table_info($table)');
            expect(columns.singleWhere((c) => c['name'] == 'quantity')['type'], 'REAL');
          }
          await LocalSchemaIntegrity.verify(db);
        } finally {
          await db.close();
        }
      } finally {
        if (old.isOpen) await old.close();
      }
    });
  }

  test('post and replay on the same verified v10 upgrade, then reopen', () async {
    final db = await local.database;
    final result = await verify(path, manifest);
    expect(result['upgradeMode'], 'cross-schema-migration');
    expect(result['journalBalancedMinor'], 962500);
    final before = await capture(db);
    expect(before, hasLength(26));
    final original = await local.loadSnapshot();
    final openingReport = AccountingEngine.computeTrialBalance(
        original.accounts, original.ledger, journalLines: original.journalLines);
    // Preserve the fixture's actual opening balances: SAR 11,500 debit and
    // 2,500 credit. They are separate from the perfectly balanced journals.
    expect(openingReport.totalDebitTurnover, 21125);
    expect(openingReport.totalCreditTurnover, 12125);
    final service = StockInvoiceCommands(local);
    const id = 'purchase-post-upgrade';
    const operation = 'purchase-post-upgrade-operation';
    const workspace = 'synthetic-upgrade-workspace';
    Future<String> post() => service.post(workspace, operation, {
      'id': id, 'kind': 'invoice', 'payment': 'credit', 'direction': 'credit',
      'invoiceContent': 'items', 'accountId': 'acc_supp_1',
      'counterpartAccountId': 'acc_inv_1', 'amount': 2500,
      'currency': 'ريال', 'warehouseId': 'wh_main', 'entryDate': '2026-11-24',
      'lines': [
        {'inventoryItemId': 'item_2', 'quantity': 2, 'price': 1250, 'total': 2500},
      ],
    });
    expect(await post(), id);
    final posted = await capture(db);
    for (final table in before.keys) {
      final history = before[table]!;
      final retained = posted[table]!.take(history.length);
      if (table == 'inventory_items') {
        expect(retained, [
          for (final item in history)
            if (item['id'] == 'item_2') {...item, 'quantity': 10.0} else item,
        ]);
      } else {
        expect(retained, history, reason: table);
      }
    }
    expect(posted['ledger_entries']!.last['entryNumber'], 1005);
    expect(posted['stock_posting_lines']!.last['before_value'], 1000000);
    expect(posted['stock_posting_lines']!.last['after_value'], 1250000);
    expect(await post(), id);
    expect(await capture(db), posted);
    await db.close();
    final restarted = await local.database;
    try {
      expect(await capture(restarted), posted);
      expect(await post(), id);
      expect(await capture(restarted), posted);
      for (final table in ['sync_outbox', 'bridge_idempotency_keys']) {
        expect(await restarted.query(table, where: 'operation_id=?', whereArgs: [operation]), hasLength(1));
      }
      final snapshot = await local.loadSnapshot();
      final report = AccountingEngine.computeTrialBalance(
          snapshot.accounts, snapshot.ledger, journalLines: snapshot.journalLines);
      final sums = (await restarted.rawQuery('''
        SELECT SUM(debit_minor) AS d, SUM(credit_minor) AS c FROM journal_lines
      ''')).single;
      expect(sums, {'d': 1212500, 'c': 1212500});
      expect(report.totalDebitTurnover - openingReport.totalDebitTurnover, 2500);
      expect(report.totalCreditTurnover - openingReport.totalCreditTurnover, 2500);
      final inventory = report.rows.singleWhere((row) => row.accountId == 'acc_inv_1');
      final supplier = report.rows.singleWhere((row) => row.accountId == 'acc_supp_1');
      expect(inventory.debitTurnover, 7625);
      expect(inventory.creditTurnover, 2000);
      expect(supplier.creditTurnover, 10000);
      expect((await restarted.rawQuery('PRAGMA foreign_keys')).single.values.single, 1);
      await LocalSchemaIntegrity.verify(restarted);
    } finally {
      await restarted.close();
    }
  });

  for (final entry in {
    'ledger_entries.accountId': "UPDATE ledger_entries SET accountId='missing'",
    'ledger_entries.counterpartAccountId': "UPDATE ledger_entries SET counterpartAccountId='missing'",
    'inventory_items.warehouseId': "UPDATE inventory_items SET warehouseId='missing'",
    'invoice_lines.item_id': "UPDATE invoice_lines SET item_id='missing'",
    // Existing FK failures are detected by the final check after the swaps.
    'journal_lines': "UPDATE journal_lines SET account_id='missing'",
  }.entries) {
    test('${entry.key} orphan rolls back with its original rows and DDL', () async {
      final before = await raw(path);
      final table = entry.key.split('.').first;
      final schema = await before.rawQuery('SELECT * FROM sqlite_master ORDER BY name');
      await before.execute('PRAGMA foreign_keys = OFF');
      await before.execute(entry.value);
      final records = await before.rawQuery('SELECT rowid,* FROM $table ORDER BY rowid');
      expect(records, isNotEmpty);
      await before.close();
      await expectLater(local.database, throwsA(predicate<Object>(
          (e) => e.toString().contains(entry.key), 'diagnose ${entry.key}')));
      final after = await raw(path);
      try {
        expect((await after.rawQuery('PRAGMA user_version')).single.values.single, 10);
        expect(await after.rawQuery('SELECT * FROM sqlite_master ORDER BY name'), schema);
        expect(await after.rawQuery('SELECT rowid,* FROM $table ORDER BY rowid'), records);
      } finally {
        await after.close();
      }
    });
  }

  test('late unassigned history is detected beyond the first 256 cards', () async {
    final old = await raw(path);
    final batch = old.batch();
    for (var i = 0; i < 257; i++) {
      batch.execute("INSERT INTO inventory_items VALUES ('card$i','Card','unit',0,0,'',0,'')");
      batch.insert('inventory_unit_settings', {
        'item_id': 'card$i',
        'settings_json': jsonEncode({'catalogOnly': true}),
      });
    }
    batch.insert('legacy_unverified_stock', {'item_id': 'card256'});
    await batch.commit(noResult: true);
    await old.close();
    await expectLater(local.database, throwsA(predicate<Object>(
        (e) => e.toString().contains('inventory_items.warehouseId'))));
    final rolledBack = await raw(path);
    try {
      expect((await rolledBack.rawQuery('PRAGMA user_version')).single.values.single, 10);
      expect(await rolledBack.query('inventory_items', where: "warehouseId=''"), hasLength(257));
      expect(await rolledBack.query('legacy_unverified_stock', where: "item_id='card256'"), hasLength(1));
    } finally {
      await rolledBack.close();
    }
  });

  test('catalog sentinel and nullable free item survive and stay protected', () async {
    final old = await raw(path);
    await old.execute("INSERT INTO inventory_items VALUES ('card','Card','unit',0,0,'',0,'')");
    await old.insert('inventory_unit_settings',
        {'item_id': 'card', 'settings_json': jsonEncode({'catalogOnly': true})});
    await old.execute("INSERT INTO invoice_lines VALUES ('free','inv_sale_1',NULL,1,17)");
    await old.close();
    final db = await local.database;
    try {
      expect((await db.query('inventory_items', where: "id='card'")).single['warehouseId'], '');
      expect((await db.query('invoice_lines', where: "id='free'")).single['item_id'], isNull);
      await expectLater(db.execute("UPDATE inventory_items SET quantity=1 WHERE id='card'"),
          throwsA(isA<DatabaseException>()));
      await expectLater(db.execute("INSERT INTO inventory_items VALUES ('bad','Card','unit',0,0,'unknown',0,'')"),
          throwsA(isA<DatabaseException>()));
      await db.execute("UPDATE inventory_items SET warehouseId='wh_main',quantity=1 WHERE id='card'");
      await LocalSchemaIntegrity.verify(db);
    } finally {
      await db.close();
    }
  });
}
