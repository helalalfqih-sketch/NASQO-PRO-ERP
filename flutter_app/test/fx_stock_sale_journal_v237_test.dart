import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/services/local_account_commands.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_invoice_roles.dart';
import 'package:nasqo_pro_erp/services/local_stock_catalog.dart';
import 'package:nasqo_pro_erp/services/stock_invoice_commands.dart';

void main() {
  test('V23.7 Android equivalent stock sale (qty=2, price=150, avgCost=100, FX=1) posts exact [[0,20000],[0,30000],[20000,0],[30000,0]] journal and 50000 totals', () async {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    final dir = await Directory.systemTemp.createTemp('nasqo_v237_fx_');
    try {
      await databaseFactory.setDatabasesPath(dir.path);
      final local = LocalDatabase.instance;
      final db = await local.database;
      const w = 'local-erp-workspace';

      final snap = await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse: true);
      final whId = ((snap['warehouses'] as List).first as Map)['id'] as String;

      final customerId = await LocalAccountCommands(local).save(w, 'fx-cust-1', {
        'name': 'عميل صرف اختبار',
        'category': 'clients',
        'currency': 'ريال',
        'phone': '967771000222',
      });
      final itemId = await LocalStockCatalog(local).createItem(w, 'fx-item-1', {
        'name': 'صنف صرف اختبار',
        'unit': 'حبة',
        'currencyCode': 'ريال',
      });

      final roles = LocalInvoiceRoles(local);
      final stock = StockInvoiceCommands(local);

      // Seed verified inventory: 10 units @ 100.00 = 1000.00 (avgCost = 100.00)
      final purchasePayload = await roles.resolve({
        'id': 'v237-purchase-seed',
        'kind': 'invoice',
        'invoiceContent': 'items',
        'payment': 'cash',
        'direction': 'credit',
        'accountId': 'nasqo-default-sar-cash-supplier',
        'warehouseId': whId,
        'currency': 'ريال',
        'exchangeRate': 1,
        'amount': 1000.0,
        'entryNumber': 1001,
        'entryDate': '2026-12-18',
        'typeLabel': 'فاتورة شراء نقدي',
        'lines': [
          {
            'inventoryItemId': itemId,
            'quantity': 10,
            'price': 100.0,
            'total': 1000.0,
          },
        ],
      });
      await stock.post(w, 'v237-purchase-op', purchasePayload);

      // Post credit stock sale: qty=2, price=150, FX=1 (exact invoice-exchange-rate.spec.ts:137 scenario)
      final salePayload = await roles.resolve({
        'id': 'v237-credit-sale',
        'kind': 'invoice',
        'invoiceContent': 'items',
        'payment': 'credit',
        'direction': 'debit',
        'accountId': customerId,
        'warehouseId': whId,
        'currency': 'ريال',
        'exchangeRate': 1,
        'amount': 300.0,
        'entryNumber': 1002,
        'entryDate': '2026-12-18',
        'typeLabel': 'فاتورة بيع آجل',
        'lines': [
          {
            'inventoryItemId': itemId,
            'quantity': 2,
            'price': 150.0,
            'total': 300.0,
          },
        ],
      });
      final saleId = await stock.post(w, 'v237-sale-op', salePayload);
      expect(saleId, 'v237-credit-sale');

      // Assert persisted journal legs equal [[0,20000],[0,30000],[20000,0],[30000,0]] and totals == 50000
      final legs = await db.rawQuery('''
        SELECT debit_minor, credit_minor
        FROM journal_lines
        WHERE journal_id = ?
        ORDER BY debit_minor ASC, credit_minor ASC
      ''', [saleId]);
      final pairs = legs
          .map((r) => [(r['debit_minor'] as num).toInt(), (r['credit_minor'] as num).toInt()])
          .toList();
      expect(pairs, [
        [0, 20000],
        [0, 30000],
        [20000, 0],
        [30000, 0],
      ]);
      final totalDebit = pairs.fold<int>(0, (sum, p) => sum + p[0]);
      final totalCredit = pairs.fold<int>(0, (sum, p) => sum + p[1]);
      expect(totalDebit, 50000);
      expect(totalCredit, 50000);

      // Remaining stock == 8
      final invRows = await db.query(
        'inventory_items',
        columns: ['quantity'],
        where: 'warehouseId = ? AND quantity > 0',
        whereArgs: [whId],
      );
      expect(invRows.length, 1);
      expect((invRows.single['quantity'] as num).toDouble(), 8.0);

      // Authoritative WhatsApp share context balance == -30000 (300 ريال عليكم)
      final waCtx = await HybridLocalSnapshotAdapter.readWhatsAppShareContext(
        db,
        accountId: customerId,
        entryId: saleId,
      );
      expect(waCtx['previousBalanceMinor'], 0);
      expect(waCtx['postTransactionBalanceMinor'], -30000);
      expect(waCtx['currentBalanceMinor'], -30000);
      expect(waCtx['isHistorical'], false);
    } finally {
      try {
        await (await LocalDatabase.instance.database).close();
      } catch (_) {}
      if (await dir.exists()) await dir.delete(recursive: true);
    }
  });
}
