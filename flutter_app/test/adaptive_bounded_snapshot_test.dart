import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_workspace_readiness.dart';

void main() {
  test('PERF-001 adaptive snapshot preserves full read <=2000 and bounds >2000 with exact oracle totals', () async {
    final dir = await Directory.systemTemp.createTemp('nasqo_adaptive_snap_');
    try {
      sqfliteFfiInit();
      databaseFactory = databaseFactoryFfi;
      await databaseFactory.setDatabasesPath(dir.path);

      final local = LocalDatabase.instance;
      final db = await local.database;
      await db.transaction((txn) => LocalWorkspaceReadiness.prepare(txn, local));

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
          'codeNumber': 1,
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
            'warehouseId': 'nasqo-default-warehouse',
            'warehouseName': 'المخزن الرئيسي',
            'expenseCategory': '',
            'entryNumber': i,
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
      expect((smallSnap['ledger'] as List).length, 10);
      expect(smallSnap.containsKey('ledgerPagination'), isFalse);

      // Grow workspace past 2000 rows (2,500 total)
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
            'warehouseId': 'nasqo-default-warehouse',
            'warehouseName': 'المخزن الرئيسي',
            'expenseCategory': '',
            'entryNumber': i,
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

      final largeSnap = await HybridLocalSnapshotAdapter.readAdaptiveFromDevice();
      expect((largeSnap['ledger'] as List).length, 200);
      final pag = largeSnap['ledgerPagination'] as Map<String, dynamic>;
      expect(pag['totalCount'], 2500);
      expect(pag['hasMore'], isTrue);

      final summary = largeSnap['authoritativeSummary'] as Map<String, dynamic>;
      expect(summary['totalLedgerCount'], 2500);
      final sar = (summary['currencyTotals'] as List).cast<Map<String, dynamic>>().single;
      // 10 rows * 100.00 debit = 100,000 minor + 1245 even rows * 25.50 = 3,174,750 minor
      // 1245 odd rows (11..2499) * 25.50 credit = 3,174,750 minor
      expect(sar['debitMinor'], 10 * 10000 + 1245 * 2550);
      expect(sar['creditMinor'], 1245 * 2550);
      expect(sar['netMinor'], 10 * 10000);
      expect(jsonEncode(largeSnap).length, lessThan(1024 * 1024));

      await db.close();
    } finally {
      if (await dir.exists()) {
        await dir.delete(recursive: true);
      }
    }
  });
}
