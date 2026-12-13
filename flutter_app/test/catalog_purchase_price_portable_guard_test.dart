import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;

  test('Web archives with configured purchase defaults cannot replace an Android workspace', () async {
    final dir = await Directory.systemTemp.createTemp('nasqo-catalog-portable-');
    final local = LocalDatabase.instance;
    await databaseFactory.setDatabasesPath(dir.path);
    final db = await local.database;
    final restore = LocalBackupRestore(local);
    final rejected = throwsA(isA<FormatException>().having(
      (e) => e.message, 'diagnostic', contains('سعر الشراء الافتراضي'),
    ));
    Future<Map<String, dynamic>> state() async => {
      for (final table in LocalBackupRestore.tables)
        table: await db.query(table),
      'backup_review_sources': await db.query('backup_review_sources'),
    };

    try {
      await db.insert('erp_state', {
        'stateKey': 'qa-catalog-portable',
        'payloadJson': '{"occupied":true}',
        'updatedAt': '2026-12-13T12:00:00Z',
      });
      final before = await state();
      Future<BackupCandidate> inspectJson(num? projected, {int? manifestPrice}) async {
        final manifest = {
          'format': 'nasqo-workspace-tables-v1',
          'schemaVersion': 6,
          'tables': {
            'workspaces': [{'id': 'w'}],
            'inventory_items': [
              {'id': 'i', 'default_purchase_price_minor': manifestPrice},
            ],
          },
        };
        final source = await File('${dir.path}/web.json').writeAsString(jsonEncode({
          'format': 'nasqo-unified-sqlite-export-v2',
          'version': 2,
          'workspace': {'id': 'w', 'companyName': 'Synthetic'},
          'sqliteSnapshot': {
            ...manifest,
            'sha256': sha256.convert(utf8.encode(jsonEncode(manifest))).toString(),
          },
          'accounts': [], 'warehouses': [],
          'inventory': [
            {'id': 'i', 'name': 'Synthetic item', 'quantity': 0, 'avgCost': 0,
              'defaultPurchasePrice': projected},
          ],
          'ledger': [],
        }));
        return restore.inspect(source, 'web.json');
      }
      Future<BackupCandidate> inspectSqlite(int? price, String name) async {
        final source = File('${dir.path}/$name');
        final web = await databaseFactoryFfi.openDatabase(source.path);
        try {
          await web.execute('CREATE TABLE workspaces(id TEXT, name TEXT)');
          await web.insert('workspaces', {'id': 'w', 'name': 'Synthetic'});
          for (final name in ['accounts', 'warehouses', 'ledger_entries']) {
            await web.execute('CREATE TABLE $name(id TEXT, workspace_id TEXT)');
          }
          await web.execute('CREATE TABLE inventory_items(id TEXT, workspace_id TEXT, name TEXT, default_purchase_price_minor INTEGER)');
          await web.insert('inventory_items', {
            'id': 'i', 'workspace_id': 'w', 'name': 'Synthetic item',
            'default_purchase_price_minor': price,
          });
        } finally {
          await web.close();
        }
        return restore.inspect(source, name);
      }

      await expectLater(inspectJson(2500, manifestPrice: 250000), rejected);
      await expectLater(inspectJson(0), rejected);
      await expectLater(inspectJson(null, manifestPrice: 0), rejected);
      await expectLater(inspectSqlite(250000, 'priced.sqlite'), rejected);
      await expectLater(inspectSqlite(0, 'zero.sqlite'), rejected);
      expect((await inspectJson(null)).counts['inventory'], 1);
      expect((await inspectSqlite(null, 'unset.sqlite')).counts['inventory'], 1);
      expect(await state(), before);
      expect((await db.rawQuery('PRAGMA integrity_check')).single.values.single, 'ok');
      expect(await db.rawQuery('PRAGMA foreign_key_check'), isEmpty);
    } finally {
      await db.close();
      await dir.delete(recursive: true);
    }
  });
}
