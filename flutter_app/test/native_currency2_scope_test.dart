import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/models/erp_models.dart';
import 'package:nasqo_pro_erp/screens/finance_screen.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';
import 'package:nasqo_pro_erp/services/legacy_operational_restore.dart';
import 'package:nasqo_pro_erp/state/erp_controller.dart';

const sar = AccountRecord(id: 'sar-sale', name: 'SAR sales',
    category: AccountCategory.sales, currency: CurrencyCode.sar);
const second = AccountRecord(id: 'second-sale', name: 'Second currency sales',
    category: AccountCategory.sales, currency: CurrencyCode.currency2);

LedgerEntryRecord invoice(String id, AccountRecord account, double amount,
        {String status = 'posted'}) =>
    LedgerEntryRecord(
      id: id, accountId: account.id, accountName: account.name,
      kind: LedgerKind.invoice, typeLabel: 'Synthetic invoice',
      payment: PaymentMethod.credit, direction: EntryDirection.debit,
      amount: amount, currency: account.currency, postingStatus: status,
      entryNumber: 1, entryDate: '2026-12-15',
    );

void main() {
  test('valid second-currency identity is distinct from an unresolved source label', () {
    expect(LegacyOperationalRestore.currency('عملة 2'), 'currency2');
    expect(LegacyOperationalRestore.currency('عملة غير معرّفة (99)'), isNull);
    expect(LegacyOperationalRestore.isUnknownCurrency('عملة 2'), false);
    expect(LegacyOperationalRestore.isUnknownCurrency('عملة غير معرّفة (99)'), true);
  });

  test('currency-scoped income and VAT retain valid second currency without mixing SAR', () {
    final entries = [
      invoice('sar-100', sar, 100),
      invoice('second-30', second, 30),
      invoice('second-history-40', second, 40, status: 'historical_unposted'),
    ];
    expect(AccountingEngine.computeIncomeStatement(
        [sar, second], entries, currency: CurrencyCode.sar).salesRevenue, 100);
    expect(AccountingEngine.computeIncomeStatement(
        [sar, second], entries, currency: CurrencyCode.currency2).salesRevenue, 30);
    expect(AccountingEngine.computeVatSummary(
        [sar, second], entries, currency: CurrencyCode.sar).taxableSales, 100);
    expect(AccountingEngine.computeVatSummary(
        [sar, second], entries, currency: CurrencyCode.currency2).taxableSales, 30);
    // Legacy unscoped totals continue excluding the second currency by design.
    expect(AccountingEngine.computeIncomeStatement([sar, second], entries).salesRevenue, 100);
  });

  testWidgets('FinanceScreen selects the second currency on both income and VAT tabs',
      (tester) async {
    final controller = ErpController(autoInitDb: false)
      ..accounts.addAll([sar, second])
      ..ledger.addAll([
        invoice('sar-100', sar, 100),
        invoice('second-30', second, 30),
        invoice('second-history-40', second, 40, status: 'historical_unposted'),
      ]);
    await tester.pumpWidget(MaterialApp(
      home: Directionality(
        textDirection: TextDirection.rtl,
        child: Scaffold(body: FinanceScreen(controller: controller)),
      ),
    ));
    await tester.pumpAndSettle();
    await tester.tap(find.text('الدخل'));
    await tester.pumpAndSettle();
    expect(find.text('100 ريال'), findsWidgets);
    final dropdown = find.byType(DropdownButton<CurrencyCode>);
    expect(dropdown, findsOneWidget);
    await tester.tap(dropdown);
    await tester.pumpAndSettle();
    await tester.tap(find.text('عملة 2').last);
    await tester.pumpAndSettle();
    expect(find.text('30 عملة 2'), findsWidgets);
    await tester.tap(find.text('VAT 15%'));
    await tester.pumpAndSettle();
    expect(find.text('30 عملة 2'), findsWidgets);
    controller.dispose();
  });
}
