// Replacement QA fixture, NOT Dot's recovered original.
// Candidate baseline 18bcf9148ed578b98c36f51cb44ef496bd489238.
// Synthetic read-only data; no database or production credentials.
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/models/erp_models.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';

const sales = AccountRecord(id: 'qa-sales', name: 'Synthetic QA sales',
    category: AccountCategory.sales);

LedgerEntryRecord sale(String id, double amount, {double rate = 1}) =>
    LedgerEntryRecord(
      id: id, accountId: sales.id, accountName: sales.name,
      kind: LedgerKind.invoice, typeLabel: 'Synthetic QA invoice',
      payment: PaymentMethod.credit, direction: EntryDirection.debit,
      amount: amount, exchangeRate: rate, entryNumber: 1,
      entryDate: '2026-11-01',
    );

void main() {
  group('ACC-001/002 replacement report boundary evidence', () {
    test('income statement accumulates exact decimal sales', () {
      final report = AccountingEngine.computeIncomeStatement(
        [sales], [sale('a', 0.1), sale('b', 0.2)],
      );
      expect(report.salesRevenue, 0.3);
      expect(report.netSales, 0.3);
    });

    test('VAT summary accumulates exact taxable sales', () {
      final report = AccountingEngine.computeVatSummary(
        [sales], [sale('a', 0.1), sale('b', 0.2)],
      );
      expect(report.taxableSales, 0.3);
      // No assertion of an incorrect final tax amount on the baseline.
    });

    test('income statement rejects explicit zero conversion rate', () {
      expect(() => AccountingEngine.computeIncomeStatement(
        [sales], [sale('zero', 1, rate: 0)],
      ), throwsA(isA<FormatException>()));
    });

    test('VAT summary rejects explicit zero conversion rate', () {
      expect(() => AccountingEngine.computeVatSummary(
        [sales], [sale('zero', 1, rate: 0)],
      ), throwsA(isA<FormatException>()));
    });

    test('historical small positive rate remains supported by both reports', () {
      final rows = [sale('small', 100000, rate: 0.00001)];
      expect(AccountingEngine.computeIncomeStatement([sales], rows)
          .salesRevenue, 1);
      expect(AccountingEngine.computeVatSummary([sales], rows)
          .taxableSales, 1);
    });
  });
}
