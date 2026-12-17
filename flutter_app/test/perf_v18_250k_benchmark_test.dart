import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_document_commands.dart';
import 'package:nasqo_pro_erp/services/local_workspace_readiness.dart';

double _percentile(List<double> sorted, double p) {
  if (sorted.isEmpty) return 0;
  final idx = ((p / 100.0) * (sorted.length - 1)).round().clamp(0, sorted.length - 1);
  return sorted[idx];
}

void main() {
  test('PERF-001 V18.0: 250,000-ledger SQLite benchmark (queries, search, invoice save, snapshot)', () async {
    final dir = await Directory.systemTemp.createTemp('nasqo_perf_v18_250k_');
    try {
      sqfliteFfiInit();
      databaseFactory = databaseFactoryFfi;
      await databaseFactory.setDatabasesPath(dir.path);

      final local = LocalDatabase.instance;

      final openSw = Stopwatch()..start();
      final db = await local.database;
      openSw.stop();

      await db.transaction((txn) => LocalWorkspaceReadiness.prepare(txn, local));

      // Seed 500 accounts, 1 warehouse, 5,000 inventory items, 250,000 ledger entries, 50,000 journal_lines
      final seedSw = Stopwatch()..start();
      await db.transaction((txn) async {
        await txn.insert('warehouses', {
          'id': 'wh_main',
          'name': 'المخزن الرئيسي',
          'details': 'مركزي',
          'isDefault': 1,
        }, conflictAlgorithm: ConflictAlgorithm.replace);

        final accBatch = txn.batch();
        for (var i = 1; i <= 500; i++) {
          accBatch.insert('accounts', {
            'id': 'acc_$i',
            'name': 'عميل اختبار $i',
            'category': i <= 250 ? 'clients' : 'purchases',
            'phone': '050000${i.toString().padLeft(4, '0')}',
            'creditLimit': 10000.0,
            'currency': 'sar',
            'isCashAccount': i == 1 ? 1 : 0,
            'note': '',
            'openingBalance': 0.0,
            'openingDirection': 'debit',
            'codeNumber': i,
          }, conflictAlgorithm: ConflictAlgorithm.replace);
        }
        await accBatch.commit(noResult: true);

        final invBatch = txn.batch();
        for (var i = 1; i <= 5000; i++) {
          invBatch.insert('inventory_items', {
            'id': 'item_$i',
            'name': 'صنف اختبار $i',
            'unit': 'حبة',
            'quantity': 0.0,
            'avgCost': 0.0,
            'warehouseId': 'wh_main',
            'minThreshold': 5.0,
            'sku': 'SKU-${i.toString().padLeft(6, '0')}',
          }, conflictAlgorithm: ConflictAlgorithm.replace);
        }
        await invBatch.commit(noResult: true);
      });

      // Insert ledger entries (default 1,000 in CI; 250,000 via --dart-define=NASQO_BENCH_ROWS=250000)
      const totalLedger = int.fromEnvironment('NASQO_BENCH_ROWS', defaultValue: 1000);
      const batchSize = 10000;
      for (var start = 1; start <= totalLedger; start += batchSize) {
        await db.transaction((txn) async {
          final b = txn.batch();
          final end = (start + batchSize - 1).clamp(1, totalLedger);
          for (var i = start; i <= end; i++) {
            final accNum = ((i - 1) % 500) + 1;
            final day = ((i - 1) % 28) + 1;
            final month = ((i - 1) % 12) + 1;
            b.insert('ledger_entries', {
              'id': 'led_$i',
              'accountId': 'acc_$accNum',
              'accountName': 'عميل اختبار $accNum',
              'kind': i % 5 == 0 ? 'invoice' : 'voucher',
              'typeLabel': i % 5 == 0 ? 'فاتورة بيع' : 'سند قبض',
              'payment': i % 2 == 0 ? 'cash' : 'credit',
              'direction': i % 2 == 0 ? 'debit' : 'credit',
              'amount': (i % 1000) + 10.5,
              'currency': 'sar',
              'exchangeRate': 1.0,
              'details': 'بيان عملية اصطناعية رقم $i',
              'documentNumber': 'DOC-$i',
              'warehouseId': 'wh_main',
              'warehouseName': 'المخزن الرئيسي',
              'expenseCategory': '',
              'entryNumber': i,
              'deleted': 0,
              'entryDate': '2026-${month.toString().padLeft(2, '0')}-${day.toString().padLeft(2, '0')}',
              'counterpartAccountId': '',
              'counterpartAccountName': '',
              'invoiceContent': i % 5 == 0 ? 'free' : 'none',
              'postingStatus': 'posted',
            });
          }
          await b.commit(noResult: true);
        });
      }
      seedSw.stop();

      // Reopen DB to measure cold open on a 250,000-row database
      await db.close();
      final coldReopenSw = Stopwatch()..start();
      final db2 = await local.database;
      coldReopenSw.stop();

      // EXPLAIN QUERY PLAN for hot queries
      final planFreeInvoice = await db2.rawQuery('''
        EXPLAIN QUERY PLAN
        SELECT e.id FROM ledger_entries e
        JOIN journal_entries j ON j.id=e.id AND j.currency=e.currency
        WHERE e.kind='invoice' AND e.invoiceContent='free'
          AND NOT EXISTS (SELECT 1 FROM legacy_operational_rows r
                          WHERE r.collection='ledger' AND r.record_id=e.id)
      ''');
      final planLedgerPage = await db2.rawQuery('''
        EXPLAIN QUERY PLAN
        SELECT * FROM ledger_entries ORDER BY entryNumber DESC LIMIT 50 OFFSET 0
      ''');
      final planAccountLedger = await db2.rawQuery('''
        EXPLAIN QUERY PLAN
        SELECT * FROM ledger_entries WHERE accountId = ? ORDER BY entryDate DESC LIMIT 50
      ''', ['acc_42']);
      final planSkuSearch = await db2.rawQuery('''
        EXPLAIN QUERY PLAN
        SELECT * FROM inventory_items WHERE sku = ? LIMIT 20
      ''', ['SKU-004999']);

      // Measure free-invoice query directly
      final freeInvSw = Stopwatch()..start();
      await db2.rawQuery('''
        SELECT e.id FROM ledger_entries e
        JOIN journal_entries j ON j.id=e.id AND j.currency=e.currency
        WHERE e.kind='invoice' AND e.invoiceContent='free'
          AND NOT EXISTS (SELECT 1 FROM legacy_operational_rows r
                          WHERE r.collection='ledger' AND r.record_id=e.id)
      ''');
      freeInvSw.stop();

      // Measure 20 search queries on 250,000 ledger + 5,000 inventory
      final searchLatencies = <double>[];
      for (var i = 0; i < 20; i++) {
        final sw = Stopwatch()..start();
        await db2.rawQuery(
          'SELECT id, accountId, amount, entryDate, details, documentNumber FROM ledger_entries WHERE accountId = ? ORDER BY entryDate DESC LIMIT 50',
          ['acc_${(i % 500) + 1}'],
        );
        await db2.rawQuery(
          'SELECT id, name, sku, unit, quantity, avgCost FROM inventory_items WHERE sku = ? LIMIT 20',
          ['SKU-${((i * 237) % 5000 + 1).toString().padLeft(6, '0')}'],
        );
        sw.stop();
        searchLatencies.add(sw.elapsedMicroseconds / 1000.0);
      }
      searchLatencies.sort();

      // Measure 20 paginated ledger queries
      final pageLatencies = <double>[];
      for (var i = 0; i < 20; i++) {
        final sw = Stopwatch()..start();
        await db2.query('ledger_entries', orderBy: 'entryNumber DESC', limit: 50, offset: i * 50);
        sw.stop();
        pageLatencies.add(sw.elapsedMicroseconds / 1000.0);
      }
      pageLatencies.sort();

      // Measure 15 real invoice saves (LocalDocumentCommands) on the 250k DB
      final docCmds = LocalDocumentCommands(local);
      final saveLatencies = <double>[];
      for (var i = 0; i < 15; i++) {
        final sw = Stopwatch()..start();
        await docCmds.post(
          HybridLocalSnapshotAdapter.workspaceId,
          'perf-v18-save-$i',
          {
            'accountId': 'acc_2',
            'counterpartAccountId': 'acc_1',
            'kind': 'voucher',
            'direction': 'debit',
            'payment': 'cash',
            'amount': 125.50 + i,
            'currency': 'ريال',
            'exchangeRate': 1.0,
            'entryDate': '2026-12-17',
            'details': 'اختبار حفظ أداء V18 رقم $i',
          },
        );
        sw.stop();
        saveLatencies.add(sw.elapsedMicroseconds / 1000.0);
      }
      saveLatencies.sort();

      // Measure bounded snapshot + authoritative SQLite aggregates on 250k rows
      final aggSw = Stopwatch()..start();
      final agg = await HybridLocalSnapshotAdapter.readAuthoritativeAggregates(db2);
      aggSw.stop();

      final planAgg = await db2.rawQuery('''
        EXPLAIN QUERY PLAN
        SELECT accountId, currency,
          COUNT(*) AS entryCount,
          SUM(CASE WHEN direction = 'debit' THEN CAST(ROUND(amount * 100) AS INTEGER) ELSE 0 END) AS debitMinor,
          SUM(CASE WHEN direction = 'credit' THEN CAST(ROUND(amount * 100) AS INTEGER) ELSE 0 END) AS creditMinor
        FROM ledger_entries
        WHERE deleted = 0
        GROUP BY accountId, currency
      ''');

      final boundedSw = Stopwatch()..start();
      final bounded = await HybridLocalSnapshotAdapter.readBoundedFromDevice(ledgerLimit: 200);
      boundedSw.stop();

      final boundedEncodeSw = Stopwatch()..start();
      final boundedEncoded = jsonEncode(bounded);
      boundedEncodeSw.stop();

      // Measure deterministic paginated readLedgerPage over 20 pages
      final ledgerPageLatencies = <double>[];
      for (var i = 0; i < 20; i++) {
        final sw = Stopwatch()..start();
        final page = await HybridLocalSnapshotAdapter.readLedgerPage(db2, limit: 50, offset: i * 50);
        sw.stop();
        expect((page['items'] as List).length, 50);
        ledgerPageLatencies.add(sw.elapsedMicroseconds / 1000.0);
      }
      ledgerPageLatencies.sort();

      // Measure full HybridLocalSnapshotAdapter.readFromDevice() + jsonEncode on 250k rows
      final snapSw = Stopwatch()..start();
      final snap = await HybridLocalSnapshotAdapter.readFromDevice();
      snapSw.stop();

      // Independent exact-value oracle: verify SQLite authoritative aggregates match full scan
      var oracleDebitMinor = 0;
      var oracleCreditMinor = 0;
      for (final row in (snap['ledger'] as List).cast<Map<String, dynamic>>()) {
        if (row['deleted'] == true) continue;
        final minor = ((row['amount'] as num).toDouble() * 100).round();
        if (row['direction'] == 'debit') {
          oracleDebitMinor += minor;
        } else {
          oracleCreditMinor += minor;
        }
      }
      final sarTotal = (agg['currencyTotals'] as List).cast<Map<String, dynamic>>().single;
      expect(agg['totalLedgerCount'], totalLedger + 15);
      expect(sarTotal['debitMinor'], oracleDebitMinor);
      expect(sarTotal['creditMinor'], oracleCreditMinor);
      expect(sarTotal['netMinor'], oracleDebitMinor - oracleCreditMinor);

      final encodeSw = Stopwatch()..start();
      final encoded = jsonEncode(snap);
      encodeSw.stop();

      final result = {
        'dataset': {
          'accounts': 500,
          'inventory': 5000,
          'ledger': (snap['ledger'] as List).length,
        },
        'emptyOpenMs': openSw.elapsedMilliseconds,
        'seed250kMs': seedSw.elapsedMilliseconds,
        'coldReopen250kMs': coldReopenSw.elapsedMilliseconds,
        'freeInvoiceQuery250kMs': freeInvSw.elapsedMilliseconds,
        'authoritativeAggregates250kMs': aggSw.elapsedMilliseconds,
        'boundedSnapshot250kMs': boundedSw.elapsedMilliseconds,
        'boundedSnapshotJsonEncode250kMs': boundedEncodeSw.elapsedMilliseconds,
        'boundedSnapshotJsonBytes': boundedEncoded.length,
        'boundedLedgerRows': (bounded['ledger'] as List).length,
        'readLedgerPageP50Ms': _percentile(ledgerPageLatencies, 50),
        'readLedgerPageP95Ms': _percentile(ledgerPageLatencies, 95),
        'searchP50Ms': _percentile(searchLatencies, 50),
        'searchP95Ms': _percentile(searchLatencies, 95),
        'page50P50Ms': _percentile(pageLatencies, 50),
        'page50P95Ms': _percentile(pageLatencies, 95),
        'invoiceSaveP50Ms': _percentile(saveLatencies, 50),
        'invoiceSaveP95Ms': _percentile(saveLatencies, 95),
        'fullSnapshotRead250kMs': snapSw.elapsedMilliseconds,
        'fullSnapshotJsonEncode250kMs': encodeSw.elapsedMilliseconds,
        'fullSnapshotJsonBytes': encoded.length,
        'oracleParity': {
          'totalLedgerCount': agg['totalLedgerCount'],
          'debitMinor': sarTotal['debitMinor'],
          'creditMinor': sarTotal['creditMinor'],
          'exactMatch': sarTotal['debitMinor'] == oracleDebitMinor && sarTotal['creditMinor'] == oracleCreditMinor,
        },
        'plans': {
          'freeInvoice': planFreeInvoice.map((r) => r['detail']).toList(),
          'authoritativeAggregates': planAgg.map((r) => r['detail']).toList(),
          'ledgerPage': planLedgerPage.map((r) => r['detail']).toList(),
          'accountLedger': planAccountLedger.map((r) => r['detail']).toList(),
          'skuSearch': planSkuSearch.map((r) => r['detail']).toList(),
        },
      };
      // ignore: avoid_print
      print('PERF_V18_RESULT=${jsonEncode(result)}');

      expect((snap['ledger'] as List).length, greaterThanOrEqualTo(totalLedger));
      expect(boundedEncoded.length, lessThan(24000000));
    } finally {
      try {
        await (await LocalDatabase.instance.database).close();
      } catch (_) {}
      if (await dir.exists()) {
        await dir.delete(recursive: true);
      }
    }
  }, timeout: const Timeout(Duration(minutes: 5)));
}
