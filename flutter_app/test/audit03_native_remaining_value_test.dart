import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_inventory_reports.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  test('INV-001 remaining value preserves the last four cents in either catalog order', () async {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    final dir = await Directory.systemTemp.createTemp('nasqo-inventory-total-');
    await databaseFactory.setDatabasesPath(dir.path);
    final local = LocalDatabase.instance;
    final db = await local.database;
    addTearDown(() async {
      await db.close();
      await dir.delete(recursive: true);
    });
    await db.execute("INSERT INTO warehouses VALUES ('wh','Main','',1)");
    // Every item stays within the existing 1,000,000,000,000 minor-unit bound.
    await db.execute('''
      WITH RECURSIVE items(n) AS (
        SELECT 1 UNION ALL SELECT n+1 FROM items WHERE n < 4508
      )
      INSERT INTO inventory_items (id, name, unit, quantity, avgCost, warehouseId, minThreshold, sku)
      SELECT printf('item-%04d',n), 'Test', 'piece', 1,
        CASE WHEN n <= 4503 THEN 10000000000 WHEN n = 4504 THEN 5996273704.5 ELSE 0.01 END,
        'wh', 0, '' FROM items ORDER BY n
    ''');
    final backup = LocalBackupRestore(local);
    final before = await backup.exportNative();
    final snapshot = await HybridLocalSnapshotAdapter.readFromDevice();
    final items = (snapshot['inventory'] as List).cast<Map<String, dynamic>>();
    expect(items, hasLength(4508));
    items.sort((a,b) => (a['id'] as String).compareTo(b['id'] as String));
    const expected = 45035996273704.54;
    expect(AccountingEngine.computeInventoryValue((await local.loadSnapshot()).inventory), expected);
    for (final rows in [items, items.reversed.toList()]) {
      final report = await LocalInventoryReports.report(db, {...snapshot, 'inventory': rows}, {'currency': 'ريال'});
      expect(report['totals']['totalRemainingValue'], expected);
      expect((report['totalsByCurrency'] as List).single['totalRemainingValue'], expected);
    }
    expect(await backup.exportNative(), orderedEquals(before));
  });
}
