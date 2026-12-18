import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_inventory_reports.dart';
import 'package:nasqo_pro_erp/services/local_invoice_roles.dart';
import 'package:nasqo_pro_erp/services/local_stock_catalog.dart';
import 'package:nasqo_pro_erp/services/stock_adjustment_commands.dart';
import 'package:nasqo_pro_erp/services/stock_invoice_commands.dart';
import 'package:nasqo_pro_erp/services/stock_transfer_commands.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;

  late Directory dir;
  late LocalDatabase local;

  setUpAll(() async {
    dir = await Directory.systemTemp.createTemp('nasqo-hist-val-');
    await databaseFactory.setDatabasesPath(dir.path);
    local = LocalDatabase.instance;
    await local.database;
  });

  tearDownAll(() async {
    final db = await local.database;
    await db.close();
    if (dir.existsSync()) dir.deleteSync(recursive: true);
  });

  test('LocalInventoryReports exposes authoritative nullable historicalValuation without substituting prices', () async {
    final db = await local.database;
    final snapshot = <String, dynamic>{
      'warehouses': [
        {'id': 'wh_1', 'name': 'المخزن الرئيسي'},
      ],
      'inventory': [
        {
          'id': 'item_verified',
          'name': 'صنف معتمد',
          'unit': 'حبة',
          'warehouseId': 'wh_1',
          'currencyCode': 'ريال',
          'quantity': 5.0,
          'avgCost': 12.5,
          'sellingPrice': 25.0,
          'quantityUnverified': false,
          'costUnverified': false,
        },
        {
          'id': 'item_pending_cost',
          'name': 'صنف بدون تكلفة معتمدة',
          'unit': 'حبة',
          'warehouseId': 'wh_1',
          'currencyCode': 'ريال',
          'quantity': 10.0,
          'avgCost': 0.0,
          'sellingPrice': 99.0,
          'quantityUnverified': false,
          'costUnverified': true,
        },
      ],
      'ledger': <Map<String, dynamic>>[],
    };

    final report = await LocalInventoryReports.report(db, snapshot, {'currency': 'ريال'});
    final rows = (report['itemRows'] as List).cast<Map<String, dynamic>>();
    final verifiedRow = rows.firstWhere((r) => r['id'] == 'item_verified');
    final pendingRow = rows.firstWhere((r) => r['id'] == 'item_pending_cost');

    expect(verifiedRow['historicalCostAvailability'], 'verified');
    expect(verifiedRow['historicalRemainingValue'], 62.5);
    expect(verifiedRow['historicalCostReason'], isNull);

    expect(pendingRow['historicalCostAvailability'], 'unavailable');
    expect(pendingRow['historicalRemainingValue'], isNull);
    expect(pendingRow['historicalCostReason'], 'cost_pending');

    final hist = report['historicalValuation'] as Map<String, dynamic>;
    final totals = hist['totals'] as Map<String, dynamic>;
    expect(totals['costAvailability'], 'unavailable');
    expect(totals['totalRemainingValue'], isNull);
    expect(totals['verifiedItemsCount'], 1);
    expect(totals['unavailableItemsCount'], 1);
    expect(hist['legacyNumericFieldsAreEstimates'], true);
  });

  test('LocalInventoryReports refuses implicit pooling across mixed currencies', () async {
    final db = await local.database;
    final snapshot = <String, dynamic>{
      'warehouses': [
        {'id': 'wh_1', 'name': 'المخزن الرئيسي'},
      ],
      'inventory': [
        {
          'id': 'item_yer',
          'name': 'صنف ريال',
          'unit': 'حبة',
          'warehouseId': 'wh_1',
          'currencyCode': 'ريال',
          'quantity': 2.0,
          'avgCost': 100.0,
          'quantityUnverified': false,
          'costUnverified': false,
        },
        {
          'id': 'item_usd',
          'name': 'صنف دولار',
          'unit': 'حبة',
          'warehouseId': 'wh_1',
          'currencyCode': 'دولار',
          'quantity': 3.0,
          'avgCost': 10.0,
          'quantityUnverified': false,
          'costUnverified': false,
        },
      ],
      'ledger': <Map<String, dynamic>>[],
    };

    final report = await LocalInventoryReports.report(db, snapshot, {});
    final hist = report['historicalValuation'] as Map<String, dynamic>;
    final totals = hist['totals'] as Map<String, dynamic>;
    expect(totals['mixedCurrenciesRequireApprovedConversion'], true);
    expect(totals['costAvailability'], 'unavailable');
    expect(totals['totalRemainingValue'], isNull);

    final buckets = (hist['totalsByCurrency'] as List).cast<Map<String, dynamic>>();
    expect(buckets.length, 2);
    expect(buckets.firstWhere((b) => b['currency'] == 'ريال')['remainingValue'], 200.0);
    expect(buckets.firstWhere((b) => b['currency'] == 'دولار')['remainingValue'], 30.0);
  });

  test('LocalInventoryReports replays dated source-linked minor units without substituting current avgCost', () async {
    final db = await local.database;
    const w = HybridLocalSnapshotAdapter.workspaceId;
    final initSnap = await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse: true);
    final wh1 = ((initSnap['warehouses'] as List).first as Map<String, dynamic>)['id'] as String;
    final catalog = LocalStockCatalog(local);
    final roles = LocalInvoiceRoles(local);
    final invoices = StockInvoiceCommands(local);
    final transfers = StockTransferCommands(local);
    final adjustments = StockAdjustmentCommands(local);

    final wh2 = await catalog.createWarehouse(w, 'v278-wh2', {'name': 'مخزن التقييم الفرعي'});
    final datedId = await catalog.createItem(w, 'v278-item-dated', {
      'name': 'صنف مؤرخ',
      'sku': 'V278-DATED',
      'warehouseId': wh1,
      'unit': 'حبة',
      'quantity': 0,
      'avgCost': 0,
      'minThreshold': 0,
    });
    final centsId = await catalog.createItem(w, 'v278-item-cents', {
      'name': 'صنف هللات',
      'sku': 'V278-CENTS',
      'warehouseId': wh1,
      'unit': 'حبة',
      'quantity': 0,
      'avgCost': 0,
      'minThreshold': 0,
    });

    Map<String, dynamic> buy(String id, int num, String date, String itemId, double qty, double price) => {
          'id': id,
          'kind': 'invoice',
          'invoiceContent': 'items',
          'payment': 'cash',
          'direction': 'credit',
          'accountId': 'nasqo-default-sar-cash-supplier',
          'warehouseId': wh1,
          'currency': 'ريال',
          'amount': double.parse((qty * price).toStringAsFixed(2)),
          'entryNumber': num,
          'entryDate': date,
          'lines': [
            {
              'inventoryItemId': itemId,
              'quantity': qty,
              'price': price,
              'total': double.parse((qty * price).toStringAsFixed(2)),
            },
          ],
        };

    // Buy 10 @ 100.00 on 2026-01-01 (100000 minor), buy 10 @ 200.00 on 2026-01-10 (200000 minor).
    // Current avgCost becomes 150.00 (20 * 150 = 3000.00), yet as of 2026-01-05 carrying value MUST be 1000.00!
    await invoices.post(w, 'v278-b1', await roles.resolve(buy('v278_buy1', 2781, '2026-01-01', datedId, 10, 100)));
    await invoices.post(w, 'v278-b2', await roles.resolve(buy('v278_buy2', 2782, '2026-01-10', datedId, 10, 200)));

    // Fractional-cent purchases: 0.10 + 0.20 = 0.30 (30 minor), verifying exact BigInt minor accumulation.
    await invoices.post(w, 'v278-c1', await roles.resolve(buy('v278_c1', 2783, '2026-01-01', centsId, 1, 0.10)));
    await invoices.post(w, 'v278-c2', await roles.resolve(buy('v278_c2', 2784, '2026-01-02', centsId, 1, 0.20)));

    // Native inter-warehouse transfer on 2026-01-12: 4 units @ weighted avg 150.00 = 60000 minor.
    await transfers.postTransfer(w, 'v278-tx1', {
      'fromWarehouseId': wh1,
      'toWarehouseId': wh2,
      'transferDate': '2026-01-12',
      'details': 'تحويل اختبار مؤرخ',
      'lines': [
        {'inventoryItemId': datedId, 'quantity': 4, 'unitNum': 1},
      ],
    });

    // Native dated reconciliation on 2026-01-15: +1 unit worth +1234 minor (12.34).
    await adjustments.postOperation(w, 'v278-adj1', {
      'operationKind': 'reconciliation',
      'itemId': centsId,
      'warehouseId': wh1,
      'mode': 'delta',
      'quantity': 1,
      'unitNum': 1,
      'unitCost': 12.34,
      'currency': 'ريال',
      'entryDate': '2026-01-15',
      'details': 'جرد فعلي',
    });

    final snap = await HybridLocalSnapshotAdapter.readFromDevice();

    // 1. Mid-date (2026-01-05): before buy2, transfer, and reconciliation.
    final asOfMid = await LocalInventoryReports.report(db, snap, {'currency': 'ريال', 'toDate': '2026-01-05'});
    final midRows = (asOfMid['itemRows'] as List).cast<Map<String, dynamic>>();
    final midDatedWh1 = midRows.firstWhere((r) => r['id'] == datedId);
    final midDatedWh2 = midRows.firstWhere((r) => r['name'] == 'صنف مؤرخ' && r['warehouseId'] == wh2);
    final midCents = midRows.firstWhere((r) => r['id'] == centsId);
    expect(midDatedWh1['historicalCostAvailability'], 'verified');
    expect(midDatedWh1['historicalRemainingValueMinor'], 100000);
    expect(midDatedWh1['historicalRemainingValue'], 1000.0);
    expect(midDatedWh2['historicalRemainingValueMinor'], 0);
    expect(midCents['historicalRemainingValueMinor'], 30);
    expect(midCents['historicalRemainingValue'], 0.3);
    expect((asOfMid['historicalValuation'] as Map<String, dynamic>)['totals']['totalRemainingValueMinor'], 100030);

    // 2. Before transfer (2026-01-11): buy2 included (300000 + 30 = 300030).
    final beforeTx = await LocalInventoryReports.report(db, snap, {'currency': 'ريال', 'toDate': '2026-01-11'});
    final beforeTxRows = (beforeTx['itemRows'] as List).cast<Map<String, dynamic>>();
    expect(beforeTxRows.firstWhere((r) => r['id'] == datedId)['historicalRemainingValueMinor'], 300000);
    expect(beforeTxRows.firstWhere((r) => r['name'] == 'صنف مؤرخ' && r['warehouseId'] == wh2)['historicalRemainingValueMinor'], 0);
    expect((beforeTx['historicalValuation'] as Map<String, dynamic>)['totals']['totalRemainingValueMinor'], 300030);

    // 3. After transfer, before reconciliation (2026-01-13): wh1=240000, wh2=60000 (total conserved = 300030).
    final afterTx = await LocalInventoryReports.report(db, snap, {'currency': 'ريال', 'toDate': '2026-01-13'});
    final afterTxRows = (afterTx['itemRows'] as List).cast<Map<String, dynamic>>();
    expect(afterTxRows.firstWhere((r) => r['id'] == datedId)['historicalRemainingValueMinor'], 240000);
    expect(afterTxRows.firstWhere((r) => r['name'] == 'صنف مؤرخ' && r['warehouseId'] == wh2)['historicalRemainingValueMinor'], 60000);
    expect((afterTx['historicalValuation'] as Map<String, dynamic>)['totals']['totalRemainingValueMinor'], 300030);

    // 4. Full-date report includes reconciliation (+1234): 301264 minor (3012.64).
    final full = await LocalInventoryReports.report(db, snap, {'currency': 'ريال'});
    final fullTotals = (full['historicalValuation'] as Map<String, dynamic>)['totals'] as Map<String, dynamic>;
    expect(fullTotals['totalRemainingValueMinor'], 301264);
    expect(fullTotals['totalRemainingValue'], 3012.64);
    expect(full['historicalValuation']['totalsByCurrency'][0]['remainingValueMinor'], 301264);

    // 5. Unproven dated query on zero-event non-zero item returns null / unavailable.
    final unproven = await LocalInventoryReports.report(db, {
      'warehouses': [{'id': 'wh_x', 'name': 'مخزن'}],
      'inventory': [{'id': 'item_no_events', 'name': 'بدون حركات', 'unit': 'حبة', 'warehouseId': 'wh_x', 'currencyCode': 'ريال', 'quantity': 5.0, 'avgCost': 10.0, 'quantityUnverified': false, 'costUnverified': false}],
      'ledger': <Map<String, dynamic>>[],
    }, {'currency': 'ريال', 'toDate': '2026-01-05'});
    final unprovenRow = ((unproven['itemRows'] as List).single as Map<String, dynamic>);
    expect(unprovenRow['historicalCostAvailability'], 'unavailable');
    expect(unprovenRow['historicalRemainingValue'], isNull);
    expect(unprovenRow['historicalRemainingValueMinor'], isNull);
    expect(unprovenRow['historicalCostReason'], 'unproven_dated_opening');
  });
}
