import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';
import 'package:nasqo_pro_erp/services/legacy_history_reports.dart';

void main() {
  test('9,723 historical movements preserve undefined IDs 2 & 3 separately across all 3 modes', () {
    final currencies = [
      {'id': 1, 'code': 'YER', 'name': 'ريال', 'ratePrimary': 1},
      {'id': 4, 'code': 'SAR', 'name': 'سعودي', 'ratePrimary': 140},
      {'id': 5, 'code': 'USD', 'name': 'دولار', 'ratePrimary': 530},
      {'id': 6, 'code': 'AED', 'name': 'درهم', 'ratePrimary': 1},
    ];
    final ledger = <Map<String, dynamic>>[];
    var id = 1;
    void addMoves(
      int count, {
      required String accountId,
      required String kind,
      required String direction,
      required double amount,
      required String currency,
      int? legacyCurrencyId,
      double exchangeRate = 1,
      double? sourceExchangeRate,
      bool settled = false,
      String postingStatus = 'posted',
    }) {
      for (var i = 0; i < count; i++) {
        ledger.add({
          'id': 'm_${id++}',
          'accountId': accountId,
          'kind': kind,
          'direction': direction,
          'amount': amount,
          'currency': currency,
          if (legacyCurrencyId != null) 'legacyCurrencyId': legacyCurrencyId,
          'exchangeRate': exchangeRate,
          if (sourceExchangeRate != null) 'sourceExchangeRate': sourceExchangeRate,
          'settledOnReceipt': settled,
          'payment': settled ? 'cash' : 'credit',
          'cashboxId': settled ? 1 : null,
          'entryDate': '2026-10-15',
          'postingStatus': postingStatus,
          'localCashboxPosting': settled,
        });
      }
    }

    // Total = 4500 + 4500 + 250 + 250 + 100 + 100 + 16 + 4 + 3 = 9,723
    addMoves(4500, accountId: 'sales-1', kind: 'invoice', direction: 'debit', amount: 100, currency: 'ريال');
    addMoves(4500, accountId: 'sup-1', kind: 'invoice', direction: 'credit', amount: 50, currency: 'ريال');
    addMoves(250, accountId: 'sup-1', kind: 'invoice', direction: 'credit', amount: 10, currency: 'سعودي', exchangeRate: 142, sourceExchangeRate: 142);
    addMoves(250, accountId: 'sup-1', kind: 'invoice', direction: 'credit', amount: 10, currency: 'سعودي', exchangeRate: 1, sourceExchangeRate: 0);
    addMoves(100, accountId: 'cust-usd', kind: 'invoice', direction: 'debit', amount: 5, currency: 'دولار', exchangeRate: 535, sourceExchangeRate: 535);
    addMoves(100, accountId: 'cash-sup', kind: 'invoice', direction: 'debit', amount: 2, currency: 'دولار', exchangeRate: 535, sourceExchangeRate: 535, settled: true);
    addMoves(16, accountId: 'sup-1', kind: 'invoice', direction: 'credit', amount: 20, currency: 'درهم', exchangeRate: 1, sourceExchangeRate: 0);
    addMoves(4, accountId: 'sup-1', kind: 'invoice', direction: 'credit', amount: 250, currency: 'عملة غير معرّفة (2)', legacyCurrencyId: 2, postingStatus: 'historical_unposted');
    addMoves(3, accountId: 'cash-sup', kind: 'voucher', direction: 'debit', amount: 100, currency: 'عملة غير معرّفة (3)', legacyCurrencyId: 3, postingStatus: 'historical_unposted');

    expect(ledger.length, 9723);

    final unresolved = AccountingEngine.collectUnresolvedSnapshotCurrencies(ledger);
    expect(unresolved.length, 2);
    expect(unresolved.map((u) => u['legacyCurrencyId']), containsAll([2, 3]));

    // 1. All currencies grouped separately without summing
    final allRes = AccountingEngine.computeStatementByCurrencyMode(
      ledger,
      accountId: 'sup-1',
      currencyFilter: 'جميع العملات بدون مصارفة',
      currenciesCatalog: currencies,
    );
    final totals = (allRes['currencyTotals'] as List).cast<Map<String, dynamic>>();
    expect(totals.firstWhere((t) => t['currency'] == 'ريال')['credit'], 225000.0);
    expect(totals.firstWhere((t) => t['currency'] == 'سعودي')['credit'], 5000.0);
    expect(totals.firstWhere((t) => t['currency'] == 'درهم')['credit'], 320.0);
    final unresAll = (allRes['unresolvedCurrencyTotals'] as List).cast<Map<String, dynamic>>();
    expect(unresAll.single['legacyCurrencyId'], 2);
    expect(unresAll.single['count'], 4);
    expect(unresAll.single['rawCredit'], 1000.0);

    // 2. Local reconciliation: SAR converts via 142 (250) + 140 (250), YER=1, AED stays unconverted, ID=2 stays isolated
    final recRes = AccountingEngine.computeStatementByCurrencyMode(
      ledger,
      accountId: 'sup-1',
      currencyFilter: 'مصارفة الكل بعملة ريال',
      currenciesCatalog: currencies,
    );
    final recTotals = (recRes['currencyTotals'] as List).cast<Map<String, dynamic>>();
    expect(recTotals.single['currency'], 'ريال');
    expect(recTotals.single['credit'], 930000.0);
    final unconverted = (recRes['unconvertedTotals'] as List).cast<Map<String, dynamic>>();
    expect(unconverted.single['currency'], 'درهم');
    expect(unconverted.single['credit'], 320.0);

    // 3. Specific unresolved currency ID 3 never turns into YER
    final id3Cash = AccountingEngine.computeStatementByCurrencyMode(
      ledger,
      accountId: 'cash-sup',
      currencyFilter: 'عملة غير معرّفة (3)',
      currenciesCatalog: currencies,
    );
    expect((id3Cash['currencyTotals'] as List), isEmpty);
    expect((id3Cash['unresolvedCurrencyTotals'] as List).single['rawDebit'], 300.0);

    // 4. LegacyHistoryReports.cashboxes supports reconciled + all modes cleanly
    final snapshot = {
      'workspace': {'defaultCurrency': 'ريال'},
      'currencies': currencies,
      'cashboxes': [
        {'id': 1, 'name': 'الصندوق', 'currencyCode': 'دولار', 'isActive': true},
      ],
      'ledger': ledger,
    };
    final cashRec = LegacyHistoryReports.cashboxes(snapshot, {'currency': 'مصارفة الكل بعملة ريال'});
    expect(cashRec['reconciliation']['totalCashNet'], 107000.0);
    expect((cashRec['reconciliation']['unresolvedCurrencyTotals'] as List).length, 2);
  });
}
