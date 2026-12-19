import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_inventory_reports.dart';
import 'package:nasqo_pro_erp/services/local_invoice_roles.dart';
import 'package:nasqo_pro_erp/services/local_stock_catalog.dart';
import 'package:nasqo_pro_erp/services/local_workspace_readiness.dart';
import 'package:nasqo_pro_erp/services/stock_invoice_commands.dart';
import 'package:sqflite/sqflite.dart' show Sqflite;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

/// V28.6: exact parity of the adaptive snapshot across the 2000-row boundary.
void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;

  Future<void> run(int total) async {
    final dir = await Directory.systemTemp.createTemp('nasqo_boundary_$total');
    try {
      await databaseFactory.setDatabasesPath(dir.path);
      final local = LocalDatabase.instance;
      final db = await local.database;
      await db.transaction((t) => LocalWorkspaceReadiness.prepare(t, local));
      const w = HybridLocalSnapshotAdapter.workspaceId;
      final init = await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse: true);
      final wh = ((init['warehouses'] as List).first as Map)['id'] as String;
      final item = await LocalStockCatalog(local).createItem(w, 'b-item', {
        'name': 'صنف حدّي', 'sku': 'B-1', 'warehouseId': wh, 'unit': 'حبة',
        'quantity': 0, 'avgCost': 0, 'minThreshold': 0,
      });
      final roles = LocalInvoiceRoles(local);
      final inv = StockInvoiceCommands(local);
      Map<String, dynamic> doc(String id, bool sale, int n, double q, double p) => {
            'id': id, 'kind': 'invoice', 'invoiceContent': 'items', 'payment': 'cash',
            'direction': sale ? 'debit' : 'credit',
            'accountId': sale ? 'nasqo-default-sar-cash-customer' : 'nasqo-default-sar-cash-supplier',
            'warehouseId': wh, 'currency': 'ريال', 'amount': q * p, 'entryNumber': n,
            'entryDate': '2026-12-19',
            'lines': [{'inventoryItemId': item, 'quantity': q, 'price': p, 'total': q * p}],
          };
      await inv.post(w, 'b-buy', await roles.resolve(doc('b_buy', false, 1, 10, 100)));
      await inv.post(w, 'b-sell', await roles.resolve(doc('b_sell', true, 2, 4, 150)));

      var existing = Sqflite.firstIntValue(await db.rawQuery('SELECT COUNT(*) FROM ledger_entries'))!;
      final specials = <Map<String, Object?>>[
        {'id': 'x_draft', 'kind': 'invoice', 'postingStatus': 'draft', 'deleted': 0, 'currency': 'sar'},
        {'id': 'x_quote', 'kind': 'quote', 'postingStatus': 'posted', 'deleted': 0, 'currency': 'sar'},
        {'id': 'x_order', 'kind': 'order', 'postingStatus': 'posted', 'deleted': 0, 'currency': 'sar'},
        {'id': 'x_hist', 'kind': 'invoice', 'postingStatus': 'historical_unposted', 'deleted': 0, 'currency': 'sar'},
        {'id': 'x_del', 'kind': 'voucher', 'postingStatus': 'posted', 'deleted': 1, 'currency': 'sar'},
        {'id': 'x_usd', 'kind': 'voucher', 'postingStatus': 'posted', 'deleted': 0, 'currency': 'usd'},
        {'id': 'x_null', 'kind': 'voucher', 'postingStatus': null, 'deleted': 0, 'currency': 'sar'},
        {'id': 'x_unk_id', 'kind': 'invoice', 'postingStatus': 'posted', 'deleted': 0, 'currency': 'عملة غير معرّفة (99)'},
        {'id': 'x_unk_bare', 'kind': 'invoice', 'postingStatus': 'posted', 'deleted': 0, 'currency': 'عملة غير معرّفة'},
        {'id': 'x_unk_empty', 'kind': 'invoice', 'postingStatus': 'posted', 'deleted': 0, 'currency': ''},
      ];
      await db.transaction((t) async {
        await t.insert('accounts', {
          'id': 'acc_b', 'name': 'عميل حدّي', 'category': 'clients', 'phone': '', 'creditLimit': 0.0,
          'currency': 'sar', 'isCashAccount': 0, 'note': '', 'openingBalance': 0.0,
          'openingDirection': 'debit', 'codeNumber': 900,
        });
        final b = t.batch();
        var n = 100;
        Map<String, Object?> row(String id, String kind, String? ps, int del, String cur, int dir) => {
              'id': id, 'accountId': 'acc_b', 'accountName': 'عميل حدّي', 'kind': kind,
              'typeLabel': 'سند', 'payment': 'credit', 'direction': dir == 0 ? 'debit' : 'credit',
              'amount': 10.25, 'currency': cur, 'exchangeRate': 1.0, 'details': '', 'documentNumber': id,
              'warehouseId': wh, 'warehouseName': 'م', 'expenseCategory': '', 'entryNumber': n++,
              'deleted': del, 'entryDate': '2026-12-19', 'counterpartAccountId': '',
              'counterpartAccountName': '', 'invoiceContent': 'none', 'postingStatus': ps,
            };
        for (final s in specials) {
          b.insert('ledger_entries', row(s['id'] as String, s['kind'] as String, s['postingStatus'] as String?,
              s['deleted'] as int, s['currency'] as String, 0));
          existing++;
        }
        var i = 0;
        while (existing < total) {
          b.insert('ledger_entries', row('p_$i', 'voucher', i % 7 == 0 ? 'reversed' : 'posted', 0, 'sar', i % 3 == 0 ? 0 : 1));
          i++;
          existing++;
        }
        await b.commit(noResult: true);
      });
      expect(Sqflite.firstIntValue(await db.rawQuery('SELECT COUNT(*) FROM ledger_entries')), total);

      late Map<String, dynamic> full;
      late Map<String, dynamic> adaptive;
      await db.transaction((t) async {
        full = await HybridLocalSnapshotAdapter.readInTransaction(t, local);
        adaptive = await HybridLocalSnapshotAdapter.readAdaptiveInTransaction(t, local);
      });
      final bounded = total > 2000;
      expect(adaptive.containsKey('authoritativeSummary'), bounded, reason: 'boundary $total');

      // Independent full-data oracle (committed ledger entries with known currencies only, per-account/currency, minor units).
      final committedKinds = (full['ledger'] as List).cast<Map<String, dynamic>>().where((e) =>
          e['deleted'] != true && e['kind'] != 'quote' && e['kind'] != 'order' &&
          (e['postingStatus'] == 'posted' || e['postingStatus'] == 'reversed') &&
          AccountingEngine.isKnownCurrencyLabel(e['currency']));
      final oracle = <String, List<int>>{};
      for (final e in committedKinds) {
        final k = '${e['accountId']}|${e['currency']}';
        final minor = ((e['amount'] as num).toDouble() * 100).round();
        final v = oracle.putIfAbsent(k, () => [0, 0]);
        if (e['direction'] == 'debit') {
          v[0] += minor;
        } else {
          v[1] += minor;
        }
      }
      if (bounded) {
        final rows = ((adaptive['authoritativeSummary'] as Map)['accountBalances'] as List).cast<Map<String, dynamic>>();
        final got = {for (final r in rows) '${r['accountId']}|${r['currency']}': [r['debitMinor'], r['creditMinor']]};
        expect(got.length, oracle.length, reason: 'accounts $total');
        oracle.forEach((k, v) => expect(got[k], v, reason: 'bucket $k @ $total'));

        // Every row in the bounded window must carry the same enrichments as the full snapshot.
        final fullById = {for (final e in (full['ledger'] as List).cast<Map<String, dynamic>>()) e['id']: e};
        for (final e in (adaptive['ledger'] as List).cast<Map<String, dynamic>>()) {
          final f = fullById[e['id']]!;
          for (final k in f.keys) {
            expect(e[k], f[k], reason: 'field $k of ${e['id']} @ $total');
          }
        }
        for (final k in ['currencies', 'cashboxes', 'accountGroups', 'accounts', 'warehouses']) {
          expect((adaptive[k] as List).length, (full[k] as List).length, reason: 'collection $k @ $total');
        }
        // Historical inventory report & price stats parity on the exact boundary (2001).
        late Map<String, dynamic> fullRep;
        late Map<String, dynamic> invRep;
        late Map<String, dynamic> fullStats;
        late Map<String, dynamic> invStats;
        await db.transaction((t) async {
          final invSnap = await HybridLocalSnapshotAdapter.readInventoryReportSnapshotInTransaction(t, local);
          fullRep = await LocalInventoryReports.report(t, full, {'currency': 'ريال'});
          invRep = await LocalInventoryReports.report(t, invSnap, {'currency': 'ريال'});
          fullStats = await LocalInventoryReports.priceStats(t, full, item);
          invStats = await LocalInventoryReports.priceStats(t, invSnap, item);
        });
        expect(invRep['totals'], fullRep['totals'], reason: 'inv totals @ $total');
        expect(invRep['historicalValuation'], fullRep['historicalValuation'], reason: 'hist val @ $total');
        expect(invStats, fullStats, reason: 'priceStats @ $total');
      } else {
        expect((adaptive['ledger'] as List).length, total);
      }
    } finally {
      await databaseFactory.setDatabasesPath(Directory.systemTemp.path);
      try {
        await (await LocalDatabase.instance.database).close();
      } catch (_) {}
      try {
        await dir.delete(recursive: true);
      } catch (_) {}
    }
  }

  for (final n in [1999, 2000, 2001]) {
    test('adaptive snapshot boundary parity @ $n ledger rows', () => run(n));
  }
}
