import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/models/erp_models.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';

const sarSales = AccountRecord(
  id: 'p0-sar-sales',
  name: 'Synthetic SAR sales',
  category: AccountCategory.sales,
);

const secondSales = AccountRecord(
  id: 'p0-second-sales',
  name: 'Synthetic second-currency sales',
  category: AccountCategory.sales,
  currency: CurrencyCode.currency2,
);

LedgerEntryRecord syntheticSale(
  String id,
  AccountRecord account,
  double amount, {
  String? status = 'posted',
  bool deleted = false,
  LedgerKind kind = LedgerKind.invoice,
  EntryDirection direction = EntryDirection.debit,
}) => LedgerEntryRecord(
      id: id,
      accountId: account.id,
      accountName: account.name,
      kind: kind,
      typeLabel: 'Synthetic acceptance',
      payment: PaymentMethod.credit,
      direction: direction,
      amount: amount,
      currency: account.currency,
      exchangeRate: 1,
      postingStatus: status,
      deleted: deleted,
      entryNumber: 1,
      entryDate: '2026-12-15',
    );

void main() {
  test('P0: known SAR historical_unposted, draft and deleted entries never post to reports', () {
    final entries = [
      syntheticSale('posted-100', sarSales, 100),
      syntheticSale('historical-25', sarSales, 25, status: 'historical_unposted'),
      syntheticSale('draft-45', sarSales, 45, status: 'draft'),
      syntheticSale('deleted-70', sarSales, 70, deleted: true),
    ];

    // History remains readable with its immutable values and status.
    expect(entries.length, 4);
    expect(entries[1].amount, 25);
    expect(entries[1].currency, CurrencyCode.sar);
    expect(entries[1].postingStatus, 'historical_unposted');
    expect(AccountingEngine.computeAccountSummary(sarSales, entries).debitTotal, 100);
    final trial = AccountingEngine.computeTrialBalance(
      [sarSales], entries, currency: CurrencyCode.sar);
    expect(trial.totalDebitTurnover, 100);
    expect(trial.totalCreditTurnover, 0);
    expect(AccountingEngine.computeIncomeStatement(
        [sarSales], entries).salesRevenue, 100);
    expect(AccountingEngine.computeVatSummary(
        [sarSales], entries).taxableSales, 100);
  });

  test('P0: source-linked reversed return is retained while historical records stay excluded', () {
    final entries = [
      syntheticSale('sale-100', sarSales, 100),
      syntheticSale('return-10', sarSales, 10,
          kind: LedgerKind.returnEntry,
          direction: EntryDirection.credit,
          status: 'reversed'),
      syntheticSale('historical-25', sarSales, 25,
          status: 'historical_unposted'),
    ];
    final account = AccountingEngine.computeAccountSummary(sarSales, entries);
    expect(account.debitTotal, 100);
    expect(account.creditTotal, 10);
    final income = AccountingEngine.computeIncomeStatement([sarSales], entries);
    expect(income.salesRevenue, 100);
    expect(income.salesReturns, 10);
    expect(income.netSales, 90);
    final vat = AccountingEngine.computeVatSummary([sarSales], entries);
    expect(vat.taxableSales, 90);
    expect(AccountingEngine.computeTrialBalance(
        [sarSales], entries, currency: CurrencyCode.sar).totalCreditTurnover, 10);
  });

  test('P0: legitimate second currency is not a historical-unposted sentinel', () {
    final entries = [
      syntheticSale('valid-second-30', secondSales, 30),
      syntheticSale('unposted-second-40', secondSales, 40,
          status: 'historical_unposted'),
    ];
    expect(AccountingEngine.computeAccountSummary(secondSales, entries).debitTotal, 30);
    final scoped = AccountingEngine.computeTrialBalance(
        [secondSales], entries, currency: CurrencyCode.currency2);
    expect(scoped.rows.length, 1);
    expect(scoped.totalDebitTurnover, 30);
    expect(scoped.totalCreditTurnover, 0);
    // Preserve previous unscoped behavior; do not silently combine currencies.
    final unscoped = AccountingEngine.computeTrialBalance(
        [sarSales, secondSales], entries);
    expect(unscoped.totalDebitTurnover, 0);
  });

  test('P0: legacy null posting status remains compatible and posted', () {
    final entry = syntheticSale('legacy-100', sarSales, 100, status: null);
    expect(AccountingEngine.computeAccountSummary(
        sarSales, [entry]).debitTotal, 100);
  });
}
