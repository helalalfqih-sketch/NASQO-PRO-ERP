import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/models/erp_models.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';
import 'package:nasqo_pro_erp/services/journal_posting.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_document_commands.dart';
import 'package:nasqo_pro_erp/services/stock_invoice_commands.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;

  late Directory dir;
  late LocalDatabase local;

  setUpAll(() async {
    dir = await Directory.systemTemp.createTemp('nasqo-inv-journal-');
    await databaseFactory.setDatabasesPath(dir.path);
    local = LocalDatabase.instance;
    final db = await local.database;
    Future<void> addAcc(String id, String name, String cat, int code, {bool cash = false}) async {
      await db.insert('accounts', {
        'id': id,
        'name': name,
        'category': cat,
        'phone': '',
        'creditLimit': 0.0,
        'currency': 'sar',
        'isCashAccount': cash ? 1 : 0,
        'note': '',
        'openingBalance': 0.0,
        'openingDirection': 'debit',
        'codeNumber': code,
      });
    }

    await addAcc('acc_supp', 'مورد اختبار', 'purchases', 1);
    await addAcc('acc_cust', 'عميل اختبار', 'clients', 2);
    await addAcc('acc_rev', 'إيرادات المبيعات', 'sales', 3);
    await addAcc('acc_inv', 'حساب المخزون', 'shop', 4);
    await addAcc('acc_cogs', 'تكلفة البضاعة المباعة', 'shop', 5);
    await addAcc('acc_tax', 'ضريبة القيمة المضافة', 'shop', 6);
    await addAcc('acc_cash', 'الصندوق الرئيسي', 'shop', 7, cash: true);
    await db.insert('warehouses', {
      'id': 'wh_1',
      'name': 'المخزن الرئيسي',
      'details': '',
      'isDefault': 1,
    });
    await db.insert('inventory_items', {
      'id': 'item_wac',
      'name': 'صنف متوسط مرجح دقيق',
      'unit': 'حبة',
      'quantity': 0.0,
      'avgCost': 0.0,
      'warehouseId': 'wh_1',
      'minThreshold': 0.0,
      'sku': 'SKU-WAC',
    });
    await db.insert('erp_state', {
      'stateKey': 'sync_workspace_binding',
      'payloadJson': 'local-erp-workspace',
      'updatedAt': '2026-12-01T00:00:00Z',
    });
  });

  tearDownAll(() async {
    final db = await local.database;
    await db.close();
    if (dir.existsSync()) dir.deleteSync(recursive: true);
  });

  test('INV-001 (Android): 2 @ 1.00 + 1 @ 1.01 = 3.01 exact valuation and zero-variance full sell-out', () async {
    final stock = StockInvoiceCommands(local);
    final db = await local.database;

    // Receipt 1: 2 units @ 1.00 = 2.00 (200 minor)
    await stock.post('local-erp-workspace', 'op-buy-1', {
      'id': 'buy-1',
      'accountId': 'acc_supp',
      'counterpartAccountId': 'acc_inv',
      'warehouseId': 'wh_1',
      'kind': 'invoice',
      'invoiceContent': 'items',
      'direction': 'credit',
      'payment': 'credit',
      'currency': 'ريال',
      'amount': 2.00,
      'entryNumber': 201,
      'entryDate': '2026-12-01',
      'typeLabel': 'فاتورة شراء',
      'lines': [
        {'inventoryItemId': 'item_wac', 'quantity': 2, 'price': 1.00, 'total': 2.00, 'unitNum': 1}
      ],
    });

    // Receipt 2: 1 unit @ 1.01 = 1.01 (101 minor) -> Combined value MUST be 3.01 (301 minor)
    await stock.post('local-erp-workspace', 'op-buy-2', {
      'id': 'buy-2',
      'accountId': 'acc_supp',
      'counterpartAccountId': 'acc_inv',
      'warehouseId': 'wh_1',
      'kind': 'invoice',
      'invoiceContent': 'items',
      'direction': 'credit',
      'payment': 'credit',
      'currency': 'ريال',
      'amount': 1.01,
      'entryNumber': 202,
      'entryDate': '2026-12-02',
      'typeLabel': 'فاتورة شراء',
      'lines': [
        {'inventoryItemId': 'item_wac', 'quantity': 1, 'price': 1.01, 'total': 1.01, 'unitNum': 1}
      ],
    });

    final snapAfterReceipts = await local.loadSnapshot();
    final itemAfterReceipts = snapAfterReceipts.inventory.singleWhere((i) => i.id == 'item_wac');
    expect(itemAfterReceipts.quantity, 3.0);
    // Exact valuation via AccountingEngine (integer minor-unit accumulation)
    expect(AccountingEngine.computeInventoryValue([itemAfterReceipts]), 3.01);

    // Issue 1: Sell 1 unit -> COGS = round(301 * 1 / 3) = 100 minor (1.00), closing = 201 minor (2.01)
    await stock.post('local-erp-workspace', 'op-sell-1', {
      'id': 'sell-1',
      'accountId': 'acc_cust',
      'counterpartAccountId': 'acc_rev',
      'inventoryAccountId': 'acc_inv',
      'costAccountId': 'acc_cogs',
      'warehouseId': 'wh_1',
      'kind': 'invoice',
      'invoiceContent': 'items',
      'direction': 'debit',
      'payment': 'credit',
      'currency': 'ريال',
      'amount': 2.50,
      'entryNumber': 203,
      'entryDate': '2026-12-03',
      'typeLabel': 'فاتورة بيع',
      'lines': [
        {'inventoryItemId': 'item_wac', 'quantity': 1, 'price': 2.50, 'total': 2.50, 'unitNum': 1}
      ],
    });

    final afterSell1 = (await local.loadSnapshot()).inventory.singleWhere((i) => i.id == 'item_wac');
    expect(afterSell1.quantity, 2.0);
    expect(AccountingEngine.computeInventoryValue([afterSell1]), 2.01);

    // Issue 2: Sell remaining 2 units -> COGS = 201 minor (2.01), closing = 0
    await stock.post('local-erp-workspace', 'op-sell-2', {
      'id': 'sell-2',
      'accountId': 'acc_cust',
      'counterpartAccountId': 'acc_rev',
      'inventoryAccountId': 'acc_inv',
      'costAccountId': 'acc_cogs',
      'warehouseId': 'wh_1',
      'kind': 'invoice',
      'invoiceContent': 'items',
      'direction': 'debit',
      'payment': 'credit',
      'currency': 'ريال',
      'amount': 5.00,
      'entryNumber': 204,
      'entryDate': '2026-12-04',
      'typeLabel': 'فاتورة بيع',
      'lines': [
        {'inventoryItemId': 'item_wac', 'quantity': 2, 'price': 2.50, 'total': 5.00, 'unitNum': 1}
      ],
    });

    final afterSell2 = (await local.loadSnapshot()).inventory.singleWhere((i) => i.id == 'item_wac');
    expect(afterSell2.quantity, 0.0);
    expect(afterSell2.avgCost, 0.0);
    expect(AccountingEngine.computeInventoryValue([afterSell2]), 0.0);

    // Verify exact GL reconciliation: Inventory account debit (301) == credit (301), COGS debit == 301
    final invTotals = (await db.rawQuery(
      'SELECT COALESCE(SUM(debit_minor),0) AS d, COALESCE(SUM(credit_minor),0) AS c FROM journal_lines WHERE account_id = ?',
      ['acc_inv'],
    )).single;
    expect(invTotals['d'], 301);
    expect(invTotals['c'], 301);

    final cogsTotals = (await db.rawQuery(
      'SELECT COALESCE(SUM(debit_minor),0) AS d, COALESCE(SUM(credit_minor),0) AS c FROM journal_lines WHERE account_id = ?',
      ['acc_cogs'],
    )).single;
    expect(cogsTotals['d'], 301);
    expect(cogsTotals['c'], 0);
  });

  test('JOURNAL-001 (Android): full matrix (cash/credit, tax, returns, vouchers, standalone, idempotency, durability)', () async {
    final stock = StockInvoiceCommands(local);
    final docs = LocalDocumentCommands(local);
    final journals = JournalPosting(local);
    final db = await local.database;

    // 1. Purchase with fractional quantity (2.5 units @ 40.00 = 100.00)
    await stock.post('local-erp-workspace', 'op-j-buy', {
      'id': 'j-buy-1',
      'accountId': 'acc_supp',
      'counterpartAccountId': 'acc_inv',
      'warehouseId': 'wh_1',
      'kind': 'invoice',
      'invoiceContent': 'items',
      'direction': 'credit',
      'payment': 'credit',
      'currency': 'ريال',
      'amount': 100.00,
      'entryNumber': 301,
      'entryDate': '2026-12-05',
      'typeLabel': 'فاتورة شراء',
      'lines': [
        {'inventoryItemId': 'item_wac', 'quantity': 2.5, 'price': 40.00, 'total': 100.00, 'unitNum': 1}
      ],
    });

    // 2. Credit sale with 15% tax (1.5 units @ 60.00 = 90.00 net + 13.50 tax = 103.50 total)
    await stock.post('local-erp-workspace', 'op-j-sale-tax', {
      'id': 'j-sale-1',
      'accountId': 'acc_cust',
      'counterpartAccountId': 'acc_rev',
      'inventoryAccountId': 'acc_inv',
      'costAccountId': 'acc_cogs',
      'taxAccountId': 'acc_tax',
      'taxRateBps': 1500,
      'taxAmount': 13.50,
      'warehouseId': 'wh_1',
      'kind': 'invoice',
      'invoiceContent': 'items',
      'direction': 'debit',
      'payment': 'credit',
      'currency': 'ريال',
      'amount': 103.50,
      'entryNumber': 302,
      'entryDate': '2026-12-06',
      'typeLabel': 'فاتورة بيع بضريبة',
      'lines': [
        {'inventoryItemId': 'item_wac', 'quantity': 1.5, 'price': 60.00, 'total': 90.00, 'unitNum': 1}
      ],
    });

    // 3. Partial sales return (0.5 unit returned from j-sale-1)
    await stock.reverse(
      'local-erp-workspace',
      'op-j-return-1',
      'j-ret-1',
      'j-sale-1',
      303,
      '2026-12-07',
      [
        {'itemId': 'item_wac', 'quantity': 0.5}
      ],
    );

    // 4. Cash receipt voucher from customer
    await docs.post('local-erp-workspace', 'op-j-voucher', {
      'id': 'j-vch-1',
      'accountId': 'acc_cust',
      'counterpartAccountId': 'acc_cash',
      'kind': 'voucher',
      'direction': 'credit',
      'payment': 'cash',
      'currency': 'ريال',
      'amount': 50.00,
      'entryNumber': 304,
      'entryDate': '2026-12-08',
      'typeLabel': 'سند قبض',
    });

    // 5. Standalone multi-line journal + idempotent retry + unbalanced rejection
    await journals.post(
      workspaceId: 'local-erp-workspace',
      operationId: 'op-j-standalone',
      journalId: 'j-std-1',
      currency: CurrencyCode.sar,
      createdAt: DateTime.utc(2026, 12, 9, 10, 0),
      lines: const [
        JournalLine(accountId: 'acc_cash', debitMinor: 7500),
        JournalLine(accountId: 'acc_cust', creditMinor: 7500),
      ],
    );
    // Exact idempotent replay must not duplicate lines
    await journals.post(
      workspaceId: 'local-erp-workspace',
      operationId: 'op-j-standalone',
      journalId: 'j-std-1',
      currency: CurrencyCode.sar,
      createdAt: DateTime.utc(2026, 12, 9, 10, 0),
      lines: const [
        JournalLine(accountId: 'acc_cash', debitMinor: 7500),
        JournalLine(accountId: 'acc_cust', creditMinor: 7500),
      ],
    );
    // Unbalanced journal must be rejected without writing
    await expectLater(
      journals.post(
        workspaceId: 'local-erp-workspace',
        operationId: 'op-j-unbalanced',
        journalId: 'j-unbal-1',
        currency: CurrencyCode.sar,
        createdAt: DateTime.utc(2026, 12, 9, 11, 0),
        lines: const [
          JournalLine(accountId: 'acc_cash', debitMinor: 1000),
          JournalLine(accountId: 'acc_cust', creditMinor: 999),
        ],
      ),
      throwsA(isA<ArgumentError>()),
    );

    // 6. Independent fresh SQLite reader: verify EVERY journal entry is balanced, global ΣD - ΣC = 0, and SQLite PRAGMAs pass
    final reader = await databaseFactoryFfi.openDatabase(
      db.path,
      options: OpenDatabaseOptions(readOnly: true, singleInstance: false),
    );
    try {
      final perJournal = await reader.rawQuery('''
        SELECT journal_id, SUM(debit_minor) AS d, SUM(credit_minor) AS c, COUNT(*) AS legs
        FROM journal_lines
        GROUP BY journal_id
      ''');
      expect(perJournal.length, greaterThanOrEqualTo(9));
      for (final row in perJournal) {
        expect(row['d'], equals(row['c']), reason: 'Unbalanced journal ${row['journal_id']}');
        expect((row['d'] as int), greaterThan(0));
        expect((row['legs'] as int), greaterThanOrEqualTo(2));
      }

      final globalTotals = (await reader.rawQuery(
        'SELECT COALESCE(SUM(debit_minor),0) AS d, COALESCE(SUM(credit_minor),0) AS c FROM journal_lines',
      )).single;
      expect((globalTotals['d'] as int) - (globalTotals['c'] as int), 0);

      // QA regression (INV-001): 1 unit @ 1.005 must round half-up to 1.01 (not 1.00)
      expect(
        AccountingEngine.computeInventoryValue([
          const InventoryItemRecord(
            id: 'qa-half-up',
            name: 'صنف نصف للأعلى',
            unit: 'حبة',
            quantity: 1,
            avgCost: 1.005,
            warehouseId: 'wh_1',
          ),
        ]),
        1.01,
      );

      // QA regression (JOURNAL-001): AccountingEngine.computeTrialBalance with SQLite journalLines matches journal_lines exactly
      final snap = await local.loadSnapshot();
      final tb = AccountingEngine.computeTrialBalance(
        snap.accounts,
        snap.ledger,
        journalLines: snap.journalLines,
      );
      expect(tb.totalDebitTurnoverExact.toExactString(), tb.totalCreditTurnoverExact.toExactString());
      expect((tb.totalDebitTurnover * 100).round(), globalTotals['d']);
      expect((tb.totalCreditTurnover * 100).round(), globalTotals['c']);

      // QA regression (INV-001): large positive inventory values never wrap negative (BigInt accumulation)
      expect(
        AccountingEngine.computeInventoryValue([
          const InventoryItemRecord(
            id: 'qa-big-1',
            name: 'صنف كبير 1',
            unit: 'حبة',
            quantity: 1,
            avgCost: 60000000000000000.0,
            warehouseId: 'wh_1',
          ),
          const InventoryItemRecord(
            id: 'qa-big-2',
            name: 'صنف كبير 2',
            unit: 'حبة',
            quantity: 1,
            avgCost: 60000000000000000.0,
            warehouseId: 'wh_1',
          ),
        ]),
        120000000000000000.0,
      );

      // QA regression (JOURNAL-001): multi-currency journals cannot be silently combined without currency scope
      final usdAccounts = [
        ...snap.accounts,
        const AccountRecord(
          id: 'acc_usd_a',
          name: 'حساب دولار أ',
          category: AccountCategory.clients,
          currency: CurrencyCode.usd,
          codeNumber: 901,
        ),
        const AccountRecord(
          id: 'acc_usd_b',
          name: 'حساب دولار ب',
          category: AccountCategory.sales,
          currency: CurrencyCode.usd,
          codeNumber: 902,
        ),
      ];
      final mixedJournals = [
        ...snap.journalLines,
        {'journal_id': 'j-usd', 'account_id': 'acc_usd_a', 'debit_minor': 200, 'credit_minor': 0},
        {'journal_id': 'j-usd', 'account_id': 'acc_usd_b', 'debit_minor': 0, 'credit_minor': 200},
      ];
      expect(
        () => AccountingEngine.computeTrialBalance(usdAccounts, snap.ledger, journalLines: mixedJournals),
        throwsFormatException,
      );
      final tbUsdScoped = AccountingEngine.computeTrialBalance(
        usdAccounts,
        snap.ledger,
        journalLines: mixedJournals,
        currency: CurrencyCode.usd,
      );
      expect(tbUsdScoped.totalDebitTurnover, 2.0);
      expect(tbUsdScoped.totalCreditTurnover, 2.0);

      final integrity = await reader.rawQuery('PRAGMA integrity_check');
      expect(integrity.single.values.first, 'ok');
      final fkCheck = await reader.rawQuery('PRAGMA foreign_key_check');
      expect(fkCheck, isEmpty);
    } finally {
      await reader.close();
    }
  });
}
