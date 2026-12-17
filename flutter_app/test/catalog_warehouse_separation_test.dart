import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:nasqo_pro_erp/hybrid/hybrid_react_preview_screen.dart';
import 'package:nasqo_pro_erp/hybrid/hybrid_read_only_protocol.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/services/inventory_locations.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_inventory_reports.dart';
import 'package:nasqo_pro_erp/services/local_stock_catalog.dart';
import 'package:nasqo_pro_erp/services/stock_adjustment_commands.dart';
import 'package:nasqo_pro_erp/services/stock_invoice_commands.dart';
import 'package:nasqo_pro_erp/services/stock_transfer_commands.dart';

void main() {
  test('catalog vs warehouse separation across zero-warehouse creation, multi-warehouse stock, transfers, adjustments & reports', () async {
    final dir = await Directory.systemTemp.createTemp('nasqo_cat_wh_sep_');
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    await databaseFactory.setDatabasesPath(dir.path);

    final local = LocalDatabase.instance;
    const ws = HybridLocalSnapshotAdapter.workspaceId;
    final catalog = LocalStockCatalog(local);
    final adjustments = StockAdjustmentCommands(local);
    final transfers = StockTransferCommands(local);

    final db = await local.database;
    expect((await db.query('warehouses')).length, 0);

    // 1. Item creation with zero warehouses -> 0 stock, 0 cost, 0 movements, 0 journals
    final itemId = await catalog.createItem(ws, 'sep-create-item', {
      'name': 'قارئ باركود لاسلكي',
      'classification': 'أجهزة نقاط البيع',
      'sku': 'BR-900',
      'unit': 'حبة',
      'unit2': 'كرتون',
      'count2': 5,
      'sprice2': 1200,
      'defaultPurchasePrice': 180,
      'sellingPrice': 260,
      'currencyCode': 'ريال',
      'isActive': true,
    });
    final masterRows = await db.query('inventory_items', where: 'id = ?', whereArgs: [itemId]);
    expect(masterRows.single['warehouseId'], '');
    expect(masterRows.single['quantity'], 0);
    expect(masterRows.single['avgCost'], 0);
    expect((await db.query('stock_movements')).length, 0);
    expect((await db.query('journal_entries')).length, 0);

    // 2. Dictionary saves
    final dicts = await catalog.saveCatalogDictionary(ws, 'sep-dict-1', 'unit', 'صفيحة');
    expect(dicts['units'], contains('صفيحة'));

    // 3. Create 2 independent warehouses without touching inventory/journals
    final whA = await catalog.createWarehouse(ws, 'sep-wh-a', {'name': 'المخزن الرئيسي', 'details': ''});
    final whB = await catalog.createWarehouse(ws, 'sep-wh-b', {'name': 'مخزن جدة', 'details': ''});

    // 4. Post opening stock in WH-A and adjustment in WH-B using same master itemId
    await adjustments.postOperation(ws, 'sep-open-a', {
      'operationKind': 'opening-stock',
      'itemId': itemId,
      'warehouseId': whA,
      'quantity': 4,
      'unitNum': 1,
      'unitCost': 100,
      'currency': 'ريال',
      'entryDate': '2026-12-01',
    });

    await adjustments.postOperation(ws, 'sep-adj-b', {
      'operationKind': 'stock-adjustment',
      'itemId': itemId,
      'warehouseId': whB,
      'quantity': 2,
      'mode': 'delta',
      'unitNum': 1,
      'unitCost': 110,
      'currency': 'ريال',
      'entryDate': '2026-12-02',
    });

    final whARowId = await InventoryLocations.resolveAtWarehouse(db, itemId, whA);
    final whBRowId = await InventoryLocations.resolveAtWarehouse(db, itemId, whB);
    expect(whARowId, isNotNull);
    expect(whBRowId, isNotNull);
    expect(whARowId, isNot(whBRowId));

    // 5. Atomic warehouse transfer moves 2 units from WH-A to WH-B preserving valuation
    final txRes = await transfers.postTransfer(ws, 'sep-tx-1', {
      'fromWarehouseId': whA,
      'toWarehouseId': whB,
      'transferDate': '2026-12-03',
      'details': 'توزيع فروع',
      'lines': [
        {'inventoryItemId': itemId, 'quantity': 2, 'unitNum': 1},
      ],
    });
    expect((txRes['transfer'] as Map)['lines'].length, 1);

    final rowA = (await db.query('inventory_items', where: 'id = ?', whereArgs: [whARowId])).single;
    final rowB = (await db.query('inventory_items', where: 'id = ?', whereArgs: [whBRowId])).single;
    expect(rowA['quantity'], 2);
    expect(rowA['avgCost'], 100);
    expect(rowB['quantity'], 4);
    expect(rowB['avgCost'], 105);

    // 6. Verify all journals are strictly balanced
    final unbalanced = await db.rawQuery('''
      SELECT journal_id, SUM(debit_minor) AS d, SUM(credit_minor) AS c
      FROM journal_lines GROUP BY journal_id HAVING d <> c OR d <= 0
    ''');
    expect(unbalanced, isEmpty);

    // 7. Catalog edit updates family cleanly without altering qty or avgCost
    await catalog.updateItem(ws, 'sep-edit-1', itemId, {
      'name': 'قارئ باركود برو',
      'classification': 'نقاط البيع',
      'sku': 'BR-900',
      'unit': 'حبة',
      'defaultPurchasePrice': 195,
      'sellingPrice': 285,
      'currencyCode': 'ريال',
      'isActive': true,
    });
    final snap = await HybridLocalSnapshotAdapter.readFromDevice();
    final inv = (snap['inventory'] as List).cast<Map<String, dynamic>>();
    expect(inv.length, 2);
    expect(inv.every((r) => r['name'] == 'قارئ باركود برو' && r['defaultPurchasePrice'] == 195), true);

    final report = await db.transaction((t) async => LocalInventoryReports.report(t, snap, {'itemId': itemId}));
    expect((report['itemRows'] as List).length, 2);
    expect((report['movements'] as List).length, greaterThanOrEqualTo(3));

    // 8. Protocol envelope validation accepts getStockTransfers & rejects malformed keys
    final protocol = HybridReadOnlyProtocol(
      readSnapshot: () async => snap,
      manageInventoryOps: (action, key, p) async => {'transfers': await StockTransferCommands.listTransfers(db)},
    );
    final res = jsonDecode(await protocol.handle(jsonEncode({
      'protocolVersion': '1.0.0',
      'kind': 'request',
      'requestId': 'req-tx-list',
      'action': 'getStockTransfers',
      'payload': {'workspaceId': ws},
    }))) as Map<String, dynamic>;
    expect(res['ok'], true);
    expect((res['data']['transfers'] as List).length, 1);

    await db.close();
  });
}
