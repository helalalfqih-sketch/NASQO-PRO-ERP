// QA-only companion to settings_recovery_test.dart at 8b6c838.
// Run from flutter_app/ after copying into test/. No customer database is used.
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_schema_integrity.dart';
import 'package:nasqo_pro_erp/services/local_workspace_settings.dart';
import 'package:nasqo_pro_erp/services/stock_invoice_commands.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

import 'local_schema_v11_test.dart' as fixture show python, raw, verifier;

typedef Rows = Map<String, List<Map<String, Object?>>>;

Future<Rows> capture(Database db) async {
  final names = await db.rawQuery(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
  return {
    for (final row in names)
      row['name'] as String: await db.query(row['name'] as String, orderBy: 'rowid'),
  };
}

// Derive earlier layouts from the same populated synthetic fixture used by
// local_schema_v11_test.dart. Changing PRAGMA user_version alone is insufficient.
Future<Rows> seed(String path, int version, String payload) async {
  await fixture.python([
    '-c',
    '''import runpy, sys
sys.path.insert(0, '..')
from pathlib import Path
runpy.run_path(sys.argv[1])['seed_db'](
    Path(sys.argv[2]), Path(sys.argv[3]), allow_create=True)
''',
    fixture.verifier, path, '$path.manifest.json',
  ]);
  final db = await fixture.raw(path);
  try {
    expect(await db.getVersion(), 10);
    if (version < 10) {
      await db.execute('PRAGMA foreign_keys = OFF');
      if (version < 9) await db.execute('DROP TABLE legacy_stock_openings');
      if (version < 8) {
        for (final table in ['legacy_operational_source', 'legacy_operational_rows',
          'legacy_operational_chunks', 'legacy_unverified_stock']) {
          await db.execute('DROP TABLE $table');
        }
      }
      for (final table in ['stock_posting_lines', if (version == 9) 'legacy_stock_openings']) {
        final ddl = (await db.rawQuery(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name=?", [table]))
            .single['sql'] as String;
        expect(ddl, contains('quantity REAL'));
        await db.execute('ALTER TABLE $table RENAME TO seed_detail');
        await db.execute(ddl.replaceFirst('quantity REAL', 'quantity INTEGER'));
        await db.execute('INSERT INTO $table SELECT * FROM seed_detail');
        await db.execute('DROP TABLE seed_detail');
      }
      await db.execute('CREATE INDEX stock_posting_item ON stock_posting_lines(item_id)');
      await db.execute('PRAGMA user_version = $version');
    }
    expect(await db.getVersion(), version);
    expect(await db.update('erp_state', {'payloadJson': payload},
        where: 'stateKey = ?', whereArgs: [LocalWorkspaceSettings.stateKey]), 1);
    for (final row in {
      'settings': '{"isDarkMode":true,"nextEntryNumber":"broken"}',
      'hybridUiPreferences': '{"themeMode":"dark","favorites":42}',
    }.entries) {
      await db.insert('erp_state', {
        'stateKey': row.key,
        'payloadJson': row.value,
        'updatedAt': '2026-11-23T12:00:00Z',
      }, conflictAlgorithm: ConflictAlgorithm.replace);
    }
    final data = await capture(db);
    expect(data['ledger_entries'], isNotEmpty);
    expect(data['journal_lines'], isNotEmpty);
    expect(data['stock_posting_lines'], isNotEmpty);
    expect(data['backup_review_chunks'], isNotEmpty);
    expect(data['sync_outbox'], isNotEmpty);
    expect(await db.rawQuery('PRAGMA foreign_key_check'), isEmpty);
    return data;
  } finally {
    await db.close();
  }
}

void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;
  final local = LocalDatabase.instance;
  const cases = {
    'payload': '{"closedUntilDate":',
    'closedUntilDate': '{"closedUntilDate":"2026-02-30","companyName":"QA"}',
    'userPreferences': '{"closedUntilDate":"2026-11-24","companyName":"QA","userPreferences":3}',
  };

  for (final version in [7, 8, 9, 10]) {
    for (final entry in cases.entries) {
      test('v$version -> v11 malformed ${entry.key} survives upgrade and reopen', () async {
        final dir = await Directory.systemTemp.createTemp('nasqo-settings-qa-');
        addTearDown(() => dir.delete(recursive: true));
        await databaseFactory.setDatabasesPath(dir.path);
        final path = p.join(dir.path, LocalDatabase.dbName);
        final original = await seed(path, version, entry.value);
        final blocked = entry.key != 'userPreferences';
        for (final phase in ['migration', 'reopen']) {
          // LocalDatabase invokes the production onUpgrade only on first open.
          final db = await local.database;
          try {
            expect(db.path, path);
            expect(await db.getVersion(), 11);
            expect((await db.rawQuery('PRAGMA foreign_keys')).single.values.single, 1);
            final migrated = await capture(db);
            expect(migrated, hasLength(26));
            for (final table in original.keys) {
              expect(migrated[table], original[table], reason: '$phase $table');
            }
            for (final table in migrated.keys.where((name) => !original.containsKey(name))) {
              expect(migrated[table], isEmpty, reason: 'Unexpected row in $table');
            }
            final state = await local.loadSnapshot();
            expect(state.isDarkMode, isTrue);
            expect(state.nextEntryNumber, isNull);
            expect(state.uiPreferences['themeMode'], 'dark');
            expect(state.uiPreferences.containsKey('favorites'), isFalse);
            final view = await LocalWorkspaceSettings.inspect(db);
            expect(view.invalid, unorderedEquals([entry.key]));
            expect(view.unsafe, blocked);
            final snapshot = await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse: true);
            final workspace = snapshot['workspace'] as Map;
            expect(workspace['settingsRecovery'], blocked ? 'blocked' : 'preferences');
            expect((snapshot['ledger'] as List).any((row) => row['id'] == 'inv_sale_1'), isTrue);
            expect(await capture(db), migrated, reason: '$phase startup');
            if (blocked) {
              await expectLater(LocalWorkspaceSettings(local).save(
                  'local-erp-workspace', {'companyName': 'Changed'}), throwsStateError);
              await expectLater(LocalWorkspaceSettings.assertDateNotClosed(db, '2027-01-01'),
                  throwsStateError);
            } else {
              expect(workspace['closedUntilDate'], '2026-11-24');
              expect(workspace['companyName'], 'QA');
              expect(workspace.containsKey('userPreferences'), isFalse);
              await LocalWorkspaceSettings.assertDateNotClosed(db, '2026-11-25');
            }
            // Same otherwise valid purchase as the ordinary post-upgrade test.
            final posting = StockInvoiceCommands(local).post(
                'synthetic-upgrade-workspace', 'qa-attempt', {
              'id': 'qa-purchase', 'kind': 'invoice', 'payment': 'credit',
              'direction': 'credit', 'invoiceContent': 'items', 'accountId': 'acc_supp_1',
              'counterpartAccountId': 'acc_inv_1', 'amount': 2500, 'currency': 'ريال',
              'warehouseId': 'wh_main', 'entryDate': blocked ? '2027-01-01' : '2026-11-24',
              'lines': [
                {'inventoryItemId': 'item_2', 'quantity': 2, 'price': 1250, 'total': 2500},
              ],
            });
            await expectLater(posting, throwsA(isA<StateError>().having(
                (e) => e.toString(), 'guard',
                contains(blocked ? 'الإعدادات المالية' : 'مغلقة'))));
            expect(await capture(db), migrated, reason: '$phase rejected writes');
            await LocalSchemaIntegrity.verify(db);
            expect(await db.rawQuery('PRAGMA foreign_key_check'), isEmpty);
            expect((await db.rawQuery('PRAGMA integrity_check')).single.values.single, 'ok');
          } finally {
            await db.close();
          }
        }
      });
    }
  }
}
