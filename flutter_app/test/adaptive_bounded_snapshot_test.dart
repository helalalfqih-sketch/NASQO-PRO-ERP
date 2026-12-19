import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_inventory_reports.dart';
import 'package:nasqo_pro_erp/services/local_invoice_roles.dart';
import 'package:nasqo_pro_erp/services/local_stock_catalog.dart';
import 'package:nasqo_pro_erp/services/local_workspace_readiness.dart';
import 'package:nasqo_pro_erp/services/stock_invoice_commands.dart';

void main() {
  test('PERF-001 adaptive snapshot preserves full read <=2000, bounds >2000, excludes drafts/quotes/orders, and preserves older stock invoices in inventory reports', () async {
    final dir = await Directory.systemTemp.createTemp('nasqo_adaptive_snap_');
    try {
      sqfliteFfiInit();
      databaseFactory = databaseFactoryFfi;
      await databaseFactory.setDatabasesPath(dir.path);

      final local = LocalDatabase.instance;
      final db = await local.database;
      await db.transaction((txn) => LocalWorkspaceReadiness.prepare(txn, local));
      const w = HybridLocalSnapshotAdapter.workspaceId;

      final initSnap = await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse: true);
      final wh1 = ((initSnap['warehouses'] as List).first as Map<String, dynamic>)['id'] as String;
      final catalog = LocalStockCatalog(local);
      final roles = LocalInvoiceRoles(local);
      final invoices = StockInvoiceCommands(local);

      final itemId = await catalog.createItem(w, 'perf-item-1', {
        'name': 'صنف قديم قبل 2500 قيد',
        'sku': 'PERF-OLD-01',
        'warehouseId': wh1,
        'unit': 'حبة',
        'quantity': 0,
        'avgCost': 0,
        'minThreshold': 0,
      });

      // Post real stock purchase + sale invoices at entryNumber 1 & 2 (will fall
      // far outside the latest-200 UI window once 2,500 newer rows are added).
      await invoices.post(
        w,
        'perf-buy-1',
        await roles.resolve({
          'id': 'stock_buy_old',
          'kind': 'invoice',
          'invoiceContent': 'items',
          'payment': 'cash',
          'direction': 'credit',
          'accountId': 'nasqo-default-sar-cash-supplier',
          'warehouseId': wh1,
          'currency': 'ريال',
          'amount': 1000.0,
          'entryNumber': 1,
          'entryDate': '2026-01-10',
          'lines': [
            {'inventoryItemId': itemId, 'quantity': 10.0, 'price': 100.0, 'total': 1000.0},
          ],
        }),
      );
      await invoices.post(
        w,
        'perf-sell-1',
        await roles.resolve({
          'id': 'stock_sell_old',
          'kind': 'invoice',
          'invoiceContent': 'items',
          'payment': 'cash',
          'direction': 'debit',
          'accountId': 'nasqo-default-sar-cash-customer',
          'warehouseId': wh1,
          'currency': 'ريال',
          'amount': 600.0,
          'entryNumber': 2,
          'entryDate': '2026-01-15',
          'lines': [
            {'inventoryItemId': itemId, 'quantity': 4.0, 'price': 150.0, 'total': 600.0},
          ],
        }),
      );

      await db.transaction((txn) async {
        await txn.insert('accounts', {
          'id': 'acc_c1',
          'name': 'عميل تكيفي',
          'category': 'clients',
          'phone': '0500000001',
          'creditLimit': 100000.0,
          'currency': 'sar',
          'isCashAccount': 0,
          'note': '',
          'openingBalance': 0.0,
          'openingDirection': 'debit',
          'codeNumber': 100,
        }, conflictAlgorithm: ConflictAlgorithm.replace);

        final b = txn.batch();
        for (var i = 1; i <= 10; i++) {
          b.insert('ledger_entries', {
            'id': 'sm_$i',
            'accountId': 'acc_c1',
            'accountName': 'عميل تكيفي',
            'kind': 'voucher',
            'typeLabel': 'سند قبض',
            'payment': 'credit',
            'direction': 'debit',
            'amount': 100.0,
            'currency': 'sar',
            'exchangeRate': 1.0,
            'details': 'سجل صغير $i',
            'documentNumber': 'SM-$i',
            'warehouseId': wh1,
            'warehouseName': 'المخزن الرئيسي',
            'expenseCategory': '',
            'entryNumber': 10 + i,
            'deleted': 0,
            'entryDate': '2026-12-19',
            'counterpartAccountId': '',
            'counterpartAccountName': '',
            'invoiceContent': 'none',
            'postingStatus': 'posted',
          });
        }
        await b.commit(noResult: true);
      });

      // Small workspace (<= 2000 rows): returns full unbounded snapshot (zero behavior change)
      final smallSnap = await HybridLocalSnapshotAdapter.readAdaptiveFromDevice();
      expect((smallSnap['ledger'] as List).length, 12);
      expect(smallSnap.containsKey('ledgerPagination'), isFalse);

      // Grow workspace past 2,000 rows + inject uncommitted drafts/quotes/orders/unknown currency
      await db.transaction((txn) async {
        final b = txn.batch();
        for (var i = 11; i <= 2500; i++) {
          b.insert('ledger_entries', {
            'id': 'lg_$i',
            'accountId': 'acc_c1',
            'accountName': 'عميل تكيفي',
            'kind': 'voucher',
            'typeLabel': 'سند قبض',
            'payment': 'credit',
            'direction': i.isEven ? 'debit' : 'credit',
            'amount': 25.5,
            'currency': 'sar',
            'exchangeRate': 1.0,
            'details': 'سجل كبير $i',
            'documentNumber': 'LG-$i',
            'warehouseId': wh1,
            'warehouseName': 'المخزن الرئيسي',
            'expenseCategory': '',
            'entryNumber': 10 + i,
            'deleted': 0,
            'entryDate': '2026-12-19',
            'counterpartAccountId': '',
            'counterpartAccountName': '',
            'invoiceContent': 'none',
            'postingStatus': 'posted',
          });
        }
        // Uncommitted / non-balance rows that MUST NEVER inflate authoritativeSummary:
        final excludedRows = [
          {'id': 'excl_draft', 'kind': 'invoice', 'postingStatus': 'draft', 'deleted': 0, 'currency': 'sar', 'amount': 99999.0, 'entryNumber': 3001},
          {'id': 'excl_quote', 'kind': 'quote', 'postingStatus': 'posted', 'deleted': 0, 'currency': 'sar', 'amount': 88888.0, 'entryNumber': 3002},
          {'id': 'excl_order', 'kind': 'order', 'postingStatus': 'posted', 'deleted': 0, 'currency': 'sar', 'amount': 77777.0, 'entryNumber': 3003},
          {'id': 'excl_hist', 'kind': 'invoice', 'postingStatus': 'historical_unposted', 'deleted': 0, 'currency': 'sar', 'amount': 66666.0, 'entryNumber': 3004},
          {'id': 'excl_del', 'kind': 'voucher', 'postingStatus': 'posted', 'deleted': 1, 'currency': 'sar', 'amount': 55555.0, 'entryNumber': 3005},
          {'id': 'excl_unk', 'kind': 'invoice', 'postingStatus': 'posted', 'deleted': 0, 'currency': 'عملة غير معرّفة (99)', 'amount': 44444.0, 'entryNumber': 3006},
        ];
        for (final row in excludedRows) {
          b.insert('ledger_entries', {
            'id': row['id'],
            'accountId': 'acc_c1',
            'accountName': 'عميل تكيفي',
            'kind': row['kind'],
            'typeLabel': 'مستند غير مرحّل',
            'payment': 'credit',
            'direction': 'debit',
            'amount': row['amount'],
            'currency': row['currency'],
            'exchangeRate': 1.0,
            'details': 'يجب استبعاده من الأرصدة المعتمدة',
            'documentNumber': row['id'],
            'warehouseId': wh1,
            'warehouseName': 'المخزن الرئيسي',
            'expenseCategory': '',
            'entryNumber': row['entryNumber'],
            'deleted': row['deleted'],
            'entryDate': '2026-12-19',
            'counterpartAccountId': '',
            'counterpartAccountName': '',
            'invoiceContent': 'none',
            'postingStatus': row['postingStatus'],
          });
        }
        await b.commit(noResult: true);
      });

      final largeSnap = await HybridLocalSnapshotAdapter.readAdaptiveFromDevice();
      expect((largeSnap['ledger'] as List).length, 200);
      final pag = largeSnap['ledgerPagination'] as Map<String, dynamic>;
      expect(pag['hasMore'], isTrue);
      expect(jsonEncode(largeSnap).length, lessThan(1024 * 1024));

      // Verify Defect #2 fix: acc_c1 authoritative aggregate matches ONLY committed rows
      final summary = largeSnap['authoritativeSummary'] as Map<String, dynamic>;
      final accBalances = (summary['accountBalances'] as List).cast<Map<String, dynamic>>();
      final accC1 = accBalances.singleWhere((r) => r['accountId'] == 'acc_c1');
      // 10 rows * 100.00 debit = 100,000 minor + 1245 even rows * 25.50 = 3,174,750 minor
      // 1245 odd rows (11..2499) * 25.50 credit = 3,174,750 minor; ALL 6 excluded rows = 0!
      expect(accC1['debitMinor'], 10 * 10000 + 1245 * 2550);
      expect(accC1['creditMinor'], 1245 * 2550);
      expect(accC1['netMinor'], 10 * 10000);
      expect(accC1['entryCount'], 2500);

      // Verify covering index is used for readAuthoritativeAggregates
      final plan = await db.rawQuery('''
        EXPLAIN QUERY PLAN
        SELECT accountId, currency,
          COUNT(*) AS entryCount,
          SUM(CASE WHEN direction = 'debit' THEN CAST(ROUND(amount * 100) AS INTEGER) ELSE 0 END) AS debitMinor,
          SUM(CASE WHEN direction = 'credit' THEN CAST(ROUND(amount * 100) AS INTEGER) ELSE 0 END) AS creditMinor
        FROM ledger_entries
        WHERE deleted = 0
          AND kind NOT IN ('quote', 'order')
          AND postingStatus IN ('posted', 'reversed')
          AND currency NOT LIKE 'عملة غير معرّفة%'
        GROUP BY accountId, currency
      ''');
      expect(plan.map((r) => '${r['detail']}').join(' '), contains('COVERING INDEX ledger_agg_committed'));

      // Verify Defect #1 fix: readInventoryReportSnapshotInTransaction preserves older
      // stock purchase/sale invoices far outside the 200-row window with 100% parity
      // against full readInTransaction (movements, totals, COGS, profit, priceStats, historicalValuation).
      late Map<String, dynamic> fullReport;
      late Map<String, dynamic> targetedReport;
      late Map<String, dynamic> fullItemReport;
      late Map<String, dynamic> targetedItemReport;
      late Map<String, dynamic> fullPriceStats;
      late Map<String, dynamic> targetedPriceStats;
      await db.transaction((txn) async {
        final fullSnap = await HybridLocalSnapshotAdapter.readInTransaction(txn, local);
        final invSnap = await HybridLocalSnapshotAdapter.readInventoryReportSnapshotInTransaction(txn, local);
        fullReport = await LocalInventoryReports.report(txn, fullSnap, {'currency': 'ريال'});
        targetedReport = await LocalInventoryReports.report(txn, invSnap, {'currency': 'ريال'});
        fullItemReport = await LocalInventoryReports.report(txn, fullSnap, {'currency': 'ريال', 'itemId': itemId});
        targetedItemReport = await LocalInventoryReports.report(txn, invSnap, {'currency': 'ريال', 'itemId': itemId});
        fullPriceStats = await LocalInventoryReports.priceStats(txn, fullSnap, itemId);
        targetedPriceStats = await LocalInventoryReports.priceStats(txn, invSnap, itemId);
      });

      expect(targetedReport['totals'], fullReport['totals']);
      expect((targetedReport['totals'] as Map)['totalPurchases'], 1000.0);
      expect((targetedReport['totals'] as Map)['totalSales'], 600.0);
      expect((targetedReport['totals'] as Map)['totalProfit'], 200.0);
      expect((targetedReport['totals'] as Map)['totalRemainingValue'], 600.0);
      expect(targetedReport['itemRows'], fullReport['itemRows']);
      expect(targetedReport['historicalValuation'], fullReport['historicalValuation']);
      expect(targetedItemReport['movements'], fullItemReport['movements']);
      expect((targetedItemReport['movements'] as List).length, 2);
      expect(targetedPriceStats, fullPriceStats);
      expect(targetedPriceStats['txCount'], 2);
      expect(targetedPriceStats['lastPurchasePrice'], 100.0);
      expect(targetedPriceStats['minPrice'], 100.0);
      expect(targetedPriceStats['maxPrice'], 150.0);

      await db.close();
    } finally {
      if (await dir.exists()) {
        try {
          await dir.delete(recursive: true);
        } catch (_) {}
      }
    }
  });
}
