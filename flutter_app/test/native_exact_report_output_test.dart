import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/models/erp_models.dart';
import 'package:nasqo_pro_erp/screens/dashboard_screen.dart';
import 'package:nasqo_pro_erp/screens/erp_hub_screen.dart';
import 'package:nasqo_pro_erp/screens/finance_screen.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/native_financial_numbers.dart';
import 'package:nasqo_pro_erp/state/erp_controller.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

const saleAccount = AccountRecord(
  id: 'history-sales', name: 'Synthetic sales', category: AccountCategory.sales,
);
const exact = '0.124691356902469056';

LedgerEntryRecord sale({
  double amount = 1.01,
  double rate = 0.1234567890123456,
  EntryDirection direction = EntryDirection.debit,
  String id = 'history-sale',
}) =>
    LedgerEntryRecord(
      id: id, accountId: saleAccount.id, accountName: saleAccount.name,
      kind: LedgerKind.invoice, typeLabel: 'Synthetic historical invoice',
      payment: PaymentMethod.credit, direction: direction,
      amount: amount, exchangeRate: rate, entryNumber: 1, entryDate: '2026-11-01',
    );

void main() {
  test('historical calculation survives all four exact report contracts', () {
    final rows = [sale()];
    final summary = AccountingEngine.computeAccountSummary(saleAccount, rows);
    final trial = AccountingEngine.computeTrialBalance([saleAccount], rows);
    final income = AccountingEngine.computeIncomeStatement([saleAccount], rows);
    final vat = AccountingEngine.computeVatSummary([saleAccount], rows);
    expect(summary.debitTotalExact.toExactString(), exact);
    expect(summary.netBalanceExact.toExactString(), '-$exact');
    expect(trial.rows.single.closingDebitExact.toExactString(), exact);
    expect(trial.totalClosingDebitExact.toExactString(), exact);
    expect(income.netProfitExact.toExactString(), exact);
    expect(vat.taxableSalesExact.toExactString(), exact);
    expect(vat.outputVatExact.toExactString(), '0.02');
    expect(() => income.salesRevenue, throwsFormatException);
    expect(jsonDecode(jsonEncode({'sales': income.salesRevenueExact.toExactString()})),
        {'sales': exact});
    expect(NativeReportDecimal.converted(1.01, 0.1234567890123456).toExactString(), exact);
  });

  test('preserves VAT rounding and authoritative subtotal; zero rate fails closed', () {
    final vat = AccountingEngine.computeVatSummary([saleAccount], [sale(amount: 1.50, rate: 1)]);
    expect(vat.outputVat, 0.22); // This is the existing VAT policy on this boundary.
    expect(vat.taxableSalesExact.toExactString(), '1.5');
    // Subtract the two policy-rounded cent amounts exactly. Reapplying
    // binary rounding to this difference used to create an extra cent.
    final reconciliation = AccountingEngine.computeVatSummary([], [
      sale(amount: 300239975158030, rate: 1),
      sale(amount: 7, rate: 1, direction: EntryDirection.credit, id: 'purchase'),
    ]);
    expect(reconciliation.outputVatExact.toExactString(), '45035996273704.5');
    expect(reconciliation.inputVatExact.toExactString(), '1.05');
    expect(reconciliation.netVatPayableExact.toExactString(), '45035996273703.45');
    for (final rate in [0.0, -1.0, double.nan, double.infinity]) {
      expect(() => AccountingEngine.computeIncomeStatement([saleAccount], [sale(rate: rate)]),
          throwsFormatException);
      expect(() => AccountingEngine.computeVatSummary([saleAccount], [sale(rate: rate)]),
          throwsFormatException);
    }
    expect(() => AccountingEngine.computeVatSummary(
      [saleAccount], [sale(amount: 1e100, rate: 1)],
    ), throwsFormatException);
  });

  test('reports read historical SQLite without changing any table, sequence or integrity', () async {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    final directory = await Directory.systemTemp.createTemp('nasqo-exact-report-');
    await databaseFactory.setDatabasesPath(directory.path);
    final local = LocalDatabase.instance;
    final db = await local.database;
    try {
      await local.saveSnapshot(
        accounts: [saleAccount], ledger: [sale()], warehouses: [], inventory: [],
        companyName: 'Synthetic QA', isDarkMode: false, nextEntryNumber: 17,
      );
      final backup = LocalBackupRestore(local);
      Future<String> payload() async =>
          (jsonDecode(utf8.decode(await backup.exportNative())) as Map)['payload'] as String;
      Future<List<Map<String, Object?>>?> sequences() async {
        final table = await db.rawQuery(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'",
        );
        return table.isEmpty ? null : db.rawQuery('SELECT * FROM sqlite_sequence ORDER BY name');
      }
      final before = await payload();
      final beforeSequences = await sequences();
      final loaded = await local.loadSnapshot();
      expect(AccountingEngine.computeIncomeStatement(loaded.accounts, loaded.ledger)
          .netSalesExact.toExactString(), exact);
      expect(AccountingEngine.computeVatSummary(loaded.accounts, loaded.ledger)
          .taxableSalesExact.toExactString(), exact);
      expect(AccountingEngine.computeTrialBalance(loaded.accounts, loaded.ledger)
          .totalClosingDebitExact.toExactString(), exact);
      expect(await payload(), before);
      expect(await sequences(), beforeSequences);
      expect((await db.rawQuery('PRAGMA integrity_check')).single.values.single, 'ok');
      expect(await db.rawQuery('PRAGMA foreign_key_check'), isEmpty);
    } finally {
      await db.close();
      await directory.delete(recursive: true);
    }
  });

  testWidgets('actual screens render history and contain validation failures', (tester) async {
    final controller = ErpController(autoInitDb: false)
      ..accounts.add(saleAccount)..ledger.add(sale());
    Future<void> open(Widget screen, String key) async {
      await tester.pumpWidget(MaterialApp(key: ValueKey(key),
        home: Scaffold(body: screen)));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
    }

    Widget dashboard() => DashboardScreen(controller: controller,
      onNavigateTab: (_) {}, onOpenModule: (_) {});
    Widget hub() => ErpHubScreen(controller: controller, onOpenModule: (_) {});
    Widget finance() => FinanceScreen(controller: controller);

    await open(dashboard(), 'good-home');
    expect(find.textContaining(exact), findsWidgets);
    await open(hub(), 'good-hub');
    expect(find.textContaining(exact), findsWidgets);
    await open(finance(), 'good-finance');
    await tester.tap(find.text('الدخل'));
    await tester.pumpAndSettle();
    expect(find.textContaining(exact), findsWidgets);
    await tester.tap(find.text('VAT 15%'));
    await tester.pumpAndSettle();
    expect(find.textContaining(exact), findsWidgets);
    expect(tester.takeException(), isNull);

    controller.ledger..clear()..add(sale(rate: 0));
    await open(dashboard(), 'bad-home');
    expect(find.text(AccountingEngine.reportUnavailable), findsWidgets);
    expect(find.text('فاتورة جديدة'), findsOneWidget);
    await open(hub(), 'bad-hub');
    expect(find.text(AccountingEngine.reportUnavailable), findsWidgets);
    expect(find.text('وحدات النظام المتكاملة'), findsOneWidget);
    await open(finance(), 'bad-finance');
    await tester.tap(find.text('الدخل'));
    await tester.pumpAndSettle();
    expect(find.text(AccountingEngine.reportUnavailable), findsOneWidget);
    await tester.tap(find.text('VAT 15%'));
    await tester.pumpAndSettle();
    expect(find.text(AccountingEngine.reportUnavailable), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
