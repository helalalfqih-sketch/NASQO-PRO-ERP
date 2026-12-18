import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_inventory_reports.dart';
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
}
