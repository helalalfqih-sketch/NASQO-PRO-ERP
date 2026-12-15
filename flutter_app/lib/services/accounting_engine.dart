import 'package:intl/intl.dart';
import '../models/erp_models.dart';
import 'native_financial_numbers.dart';

// Authoritative report fields are exact. The existing double getters remain
// compatibility adapters for callers that can represent the value losslessly;
// reading an unrepresentable getter throws rather than rounding.
class AccountSummary {
  const AccountSummary({
    required this.debitTotalExact,
    required this.creditTotalExact,
    required this.netBalanceExact,
  });

  final NativeReportDecimal debitTotalExact;
  double get debitTotal => debitTotalExact.toDouble();
  final NativeReportDecimal creditTotalExact;
  double get creditTotal => creditTotalExact.toDouble();
  final NativeReportDecimal netBalanceExact;
  double get netBalance => netBalanceExact.toDouble();
}

class TrialBalanceRow {
  const TrialBalanceRow({
    required this.accountId,
    required this.codeNumber,
    required this.accountName,
    required this.category,
    required this.debitTurnoverExact,
    required this.creditTurnoverExact,
    required this.closingDebitExact,
    required this.closingCreditExact,
  });

  final String accountId;
  final int codeNumber;
  final String accountName;
  final AccountCategory category;
  final NativeReportDecimal debitTurnoverExact;
  double get debitTurnover => debitTurnoverExact.toDouble();
  final NativeReportDecimal creditTurnoverExact;
  double get creditTurnover => creditTurnoverExact.toDouble();
  final NativeReportDecimal closingDebitExact;
  double get closingDebit => closingDebitExact.toDouble();
  final NativeReportDecimal closingCreditExact;
  double get closingCredit => closingCreditExact.toDouble();
}

class TrialBalanceReport {
  const TrialBalanceReport({
    required this.rows,
    required this.totalDebitTurnoverExact,
    required this.totalCreditTurnoverExact,
    required this.totalClosingDebitExact,
    required this.totalClosingCreditExact,
  });

  final List<TrialBalanceRow> rows;
  final NativeReportDecimal totalDebitTurnoverExact;
  double get totalDebitTurnover => totalDebitTurnoverExact.toDouble();
  final NativeReportDecimal totalCreditTurnoverExact;
  double get totalCreditTurnover => totalCreditTurnoverExact.toDouble();
  final NativeReportDecimal totalClosingDebitExact;
  double get totalClosingDebit => totalClosingDebitExact.toDouble();
  final NativeReportDecimal totalClosingCreditExact;
  double get totalClosingCredit => totalClosingCreditExact.toDouble();
}

class IncomeStatementReport {
  const IncomeStatementReport({
    required this.salesRevenueExact,
    required this.salesReturnsExact,
    required this.netSalesExact,
    required this.cogsExact,
    required this.grossProfitExact,
    required this.totalOperatingExpensesExact,
    required this.netProfitExact,
  });

  final NativeReportDecimal salesRevenueExact;
  double get salesRevenue => salesRevenueExact.toDouble();
  final NativeReportDecimal salesReturnsExact;
  double get salesReturns => salesReturnsExact.toDouble();
  final NativeReportDecimal netSalesExact;
  double get netSales => netSalesExact.toDouble();
  final NativeReportDecimal cogsExact;
  double get cogs => cogsExact.toDouble();
  final NativeReportDecimal grossProfitExact;
  double get grossProfit => grossProfitExact.toDouble();
  final NativeReportDecimal totalOperatingExpensesExact;
  double get totalOperatingExpenses => totalOperatingExpensesExact.toDouble();
  final NativeReportDecimal netProfitExact;
  double get netProfit => netProfitExact.toDouble();
}

class VatSummaryReport {
  const VatSummaryReport({
    required this.taxableSalesExact,
    required this.outputVatExact,
    required this.taxablePurchasesExact,
    required this.inputVatExact,
    required this.netVatPayableExact,
  });

  final NativeReportDecimal taxableSalesExact;
  double get taxableSales => taxableSalesExact.toDouble();
  final NativeReportDecimal outputVatExact;
  double get outputVat => outputVatExact.toDouble();
  final NativeReportDecimal taxablePurchasesExact;
  double get taxablePurchases => taxablePurchasesExact.toDouble();
  final NativeReportDecimal inputVatExact;
  double get inputVat => inputVatExact.toDouble();
  final NativeReportDecimal netVatPayableExact;
  double get netVatPayable => netVatPayableExact.toDouble();
}

class AccountingEngine {
  static double parseArabicNumber(String raw) =>
      NativeFinancialNumbers.parse(raw).toDouble();

  static String formatAmount(double value) {
    final safe = value.isFinite ? value : 0.0;
    final rounded = (safe * 100).roundToDouble() / 100.0;
    return NumberFormat('#,##0.##', 'en_US').format(rounded);
  }

  // A historical archive entry is visible in history but is never an operational posting.
  // Null retains the existing native legacy-posting compatibility contract.
  static bool _isOperationalEntry(LedgerEntryRecord entry) =>
      !entry.deleted &&
      entry.postingStatus != 'draft' &&
      entry.postingStatus != 'historical_unposted';

  static ({NativeReportDecimal debit, NativeReportDecimal credit}) _accountTotals(
    AccountRecord account,
    List<LedgerEntryRecord> entries,
  ) {
    final opening = NativeReportDecimal.fromNumber(account.openingBalance);
    var debit = account.openingDirection == EntryDirection.debit
        ? opening : NativeReportDecimal.zero;
    var credit = account.openingDirection == EntryDirection.credit
        ? opening : NativeReportDecimal.zero;
    for (final entry in entries) {
      if (!_isOperationalEntry(entry) ||
          entry.accountId != account.id ||
          entry.currency != account.currency) {
        continue;
      }
      if (entry.kind == LedgerKind.quote || entry.kind == LedgerKind.order) {
        continue;
      }
      final amount = NativeReportDecimal.converted(entry.amount, entry.exchangeRate);
      if (entry.direction == EntryDirection.debit) {
        debit = debit + amount;
      } else {
        credit = credit + amount;
      }
    }
    return (debit: debit, credit: credit);
  }

  static AccountSummary computeAccountSummary(
    AccountRecord account,
    List<LedgerEntryRecord> entries,
  ) {
    final totals = _accountTotals(account, entries);
    return AccountSummary(
      debitTotalExact: totals.debit,
      creditTotalExact: totals.credit,
      netBalanceExact: (totals.credit - totals.debit),
    );
  }

  static TrialBalanceReport computeTrialBalance(
    List<AccountRecord> accounts,
    List<LedgerEntryRecord> entries, {
    List<Map<String, Object?>>? journalLines,
    CurrencyCode? currency,
  }) {
    final rows = <TrialBalanceRow>[];
    var totalDebit = NativeReportDecimal.zero;
    var totalCredit = NativeReportDecimal.zero;
    var totalClosingDebit = NativeReportDecimal.zero;
    var totalClosingCredit = NativeReportDecimal.zero;

    final accById = <String, AccountRecord>{for (final a in accounts) a.id: a};
    final useJournals = journalLines != null && journalLines.isNotEmpty;
    final journalDebitByAcc = <String, BigInt>{};
    final journalCreditByAcc = <String, BigInt>{};
    final linkedJournalIds = <String>{};
    final activeJournalCurrencies = <CurrencyCode>{};
    if (useJournals) {
      for (final line in journalLines) {
        final accId = line['account_id'] as String?;
        final jId = line['journal_id'] as String?;
        if (accId == null) continue;
        final acc = accById[accId];
        if (acc == null) continue;
        final d = BigInt.from((line['debit_minor'] as int?) ?? 0);
        final c = BigInt.from((line['credit_minor'] as int?) ?? 0);
        if (d > BigInt.zero || c > BigInt.zero) {
          activeJournalCurrencies.add(acc.currency);
        }
        if (currency != null && acc.currency != currency) continue;
        if (jId != null) linkedJournalIds.add(jId);
        journalDebitByAcc[accId] = (journalDebitByAcc[accId] ?? BigInt.zero) + d;
        journalCreditByAcc[accId] = (journalCreditByAcc[accId] ?? BigInt.zero) + c;
      }
      if (currency == null && activeJournalCurrencies.length > 1) {
        throw const FormatException(
          'لا يمكن دمج عملات متعددة في ميزان مراجعة واحد دون تحديد العملة.',
        );
      }
    }
    // Preserve the prior unscoped default, but allow explicitly scoped
    // legitimate second-currency postings. Unknown historical placeholders
    // carry historical_unposted and are excluded independently of currency.
    final activeEntries = entries.where((e) =>
        _isOperationalEntry(e) &&
        (currency != null || e.currency != CurrencyCode.currency2)).toList();
    final scopedAccounts = (currency == null
            ? accounts.where((a) => a.currency != CurrencyCode.currency2)
            : accounts.where((a) => a.currency == currency))
        .toList();
    final unlinkedEntries = useJournals
        ? activeEntries.where((e) => !linkedJournalIds.contains(e.id) && (currency == null || e.currency == currency)).toList()
        : (currency == null ? activeEntries : activeEntries.where((e) => e.currency == currency).toList());

    for (final acc in scopedAccounts) {
      final base = _accountTotals(acc, unlinkedEntries);
      final jDebitMinor = journalDebitByAcc[acc.id] ?? BigInt.zero;
      final jCreditMinor = journalCreditByAcc[acc.id] ?? BigInt.zero;
      final sDebit = jDebitMinor == BigInt.zero
          ? base.debit
          : base.debit + NativeReportDecimal.fromMinorBigInt(jDebitMinor);
      final sCredit = jCreditMinor == BigInt.zero
          ? base.credit
          : base.credit + NativeReportDecimal.fromMinorBigInt(jCreditMinor);
      final netSigned = sCredit - sDebit;
      final closingDebit = netSigned.isNegative
          ? netSigned.absolute : NativeReportDecimal.zero;
      final closingCredit = netSigned.isPositive
          ? netSigned : NativeReportDecimal.zero;

      rows.add(TrialBalanceRow(
        accountId: acc.id,
        codeNumber: acc.codeNumber,
        accountName: acc.name,
        category: acc.category,
        debitTurnoverExact: sDebit,
        creditTurnoverExact: sCredit,
        closingDebitExact: closingDebit,
        closingCreditExact: closingCredit,
      ));

      totalDebit = totalDebit + sDebit;
      totalCredit = totalCredit + sCredit;
      totalClosingDebit = totalClosingDebit + closingDebit;
      totalClosingCredit = totalClosingCredit + closingCredit;
    }

    return TrialBalanceReport(
      rows: List.unmodifiable(rows),
      totalDebitTurnoverExact: totalDebit,
      totalCreditTurnoverExact: totalCredit,
      totalClosingDebitExact: totalClosingDebit,
      totalClosingCreditExact: totalClosingCredit,
    );
  }

  static IncomeStatementReport computeIncomeStatement(
    List<AccountRecord> accounts,
    List<LedgerEntryRecord> entries, {
    CurrencyCode? currency,
  }) {
    final accountMap = {for (final a in accounts) a.id: a};
    var salesRevenue = NativeReportDecimal.zero;
    var salesReturns = NativeReportDecimal.zero;
    var cogs = NativeReportDecimal.zero;
    var operatingExpenses = NativeReportDecimal.zero;

    for (final acc in accounts) {
      if (acc.category == AccountCategory.sales &&
          (currency == null
              ? acc.currency != CurrencyCode.currency2
              : acc.currency == currency) &&
          acc.openingBalance > 0) {
        salesRevenue += NativeReportDecimal.fromNumber(acc.openingBalance);
      }
    }

    for (final entry in entries) {
      if (!_isOperationalEntry(entry) ||
          (currency == null
              ? entry.currency == CurrencyCode.currency2
              : entry.currency != currency)) {
        continue;
      }
      if (entry.kind == LedgerKind.quote || entry.kind == LedgerKind.order) {
        continue;
      }
      final amt = NativeReportDecimal.converted(entry.amount, entry.exchangeRate);
      if (!amt.isPositive) continue;

      final acc = accountMap[entry.accountId];
      final isSale = acc?.category == AccountCategory.sales ||
          (entry.kind == LedgerKind.invoice &&
              entry.direction == EntryDirection.debit);

      if (isSale) {
        if (entry.kind == LedgerKind.returnEntry) {
          salesReturns += amt;
        } else {
          salesRevenue += amt;
        }
        continue;
      }

      if (acc?.category == AccountCategory.purchases ||
          (entry.kind == LedgerKind.invoice &&
              entry.direction == EntryDirection.credit)) {
        if (entry.kind == LedgerKind.returnEntry) {
          final remaining = cogs - amt;
          cogs = remaining.isNegative ? NativeReportDecimal.zero : remaining;
        } else {
          cogs += amt;
        }
        continue;
      }

      if (acc?.category == AccountCategory.shop ||
          acc?.category == AccountCategory.employees ||
          (entry.kind == LedgerKind.voucher &&
              entry.direction == EntryDirection.debit)) {
        operatingExpenses += amt;
      }
    }

    final salesAfterReturns = salesRevenue - salesReturns;
    final netSales = salesAfterReturns.isNegative
        ? NativeReportDecimal.zero
        : salesAfterReturns;
    final grossProfit = netSales - cogs;
    final netProfit = grossProfit - operatingExpenses;

    return IncomeStatementReport(
      salesRevenueExact: salesRevenue,
      salesReturnsExact: salesReturns,
      netSalesExact: netSales,
      cogsExact: cogs,
      grossProfitExact: grossProfit,
      totalOperatingExpensesExact: operatingExpenses,
      netProfitExact: netProfit,
    );
  }

  static VatSummaryReport computeVatSummary(
    List<AccountRecord> accounts,
    List<LedgerEntryRecord> entries, {
    double vatRate = 0.15,
    CurrencyCode? currency,
  }) {
    final accountMap = {for (final a in accounts) a.id: a};
    var taxableSales = NativeReportDecimal.zero;
    var taxablePurchases = NativeReportDecimal.zero;

    for (final entry in entries) {
      if (!_isOperationalEntry(entry) ||
          (currency == null
              ? entry.currency == CurrencyCode.currency2
              : entry.currency != currency)) {
        continue;
      }
      if (entry.kind != LedgerKind.invoice &&
          entry.kind != LedgerKind.returnEntry) {
        continue;
      }
      final amt = NativeReportDecimal.converted(entry.amount, entry.exchangeRate);
      final acc = accountMap[entry.accountId];
      final isSale = acc?.category == AccountCategory.sales ||
          entry.direction == EntryDirection.debit;
      if (isSale) {
        taxableSales = entry.kind == LedgerKind.returnEntry
            ? taxableSales - amt
            : taxableSales + amt;
      } else {
        taxablePurchases = entry.kind == LedgerKind.returnEntry
            ? taxablePurchases - amt
            : taxablePurchases + amt;
      }
    }

    final sales = taxableSales.isNegative ? NativeReportDecimal.zero : taxableSales;
    final purchases = taxablePurchases.isNegative ? NativeReportDecimal.zero : taxablePurchases;
    final outputVat = _roundVatPolicy(sales, vatRate);
    final inputVat = _roundVatPolicy(purchases, vatRate);

    return VatSummaryReport(
      taxableSalesExact: sales,
      outputVatExact: outputVat,
      taxablePurchasesExact: purchases,
      inputVatExact: inputVat,
      netVatPayableExact: outputVat - inputVat,
    );
  }

  // The existing VAT policy rounds each tax component to cents using the
  // legacy binary formula (including its midpoint behavior). Its inputs here
  // are temporary only; the authoritative taxable subtotals never use double.
  // Work in rounded integer cents after applying that policy.
  static NativeReportDecimal _roundVatPolicy(NativeReportDecimal subtotal, double rate) {
    if (!rate.isFinite || rate < 0) {
      throw const FormatException('نسبة الضريبة غير صالحة.');
    }
    final policyInput = double.parse(subtotal.toExactString());
    final scaled = (policyInput * rate) * 100;
    if (!scaled.isFinite ||
        scaled.abs() > 9007199254740991 ||
        (rate > 0 && subtotal.isPositive && (policyInput == 0 || scaled == 0))) {
      throw const FormatException('تعذر تطبيق سياسة تقريب الضريبة على هذا المبلغ.');
    }
    final cents = scaled.round();
    return NativeReportDecimal.fromNumber(cents) * NativeReportDecimal.fromNumber(0.01);
  }

  /// A missing report is not a zero total. Only known financial validation
  /// failures are translated into an unavailable state; other bugs propagate.
  static T? readReport<T>(T Function() calculate) {
    try {
      return calculate();
    } on FormatException {
      return null;
    }
  }

  static const reportUnavailable = 'التقرير غير متاح: تعذر حسابه بدقة.';

  static double computeInventoryValue(List<InventoryItemRecord> items) {
    var totalMinor = BigInt.zero;
    for (final item in items) {
      final exact = item.approvedStockValue != null
          ? NativeReportDecimal.fromNumber(item.approvedStockValue!)
          : NativeReportDecimal.fromNumber(item.quantity) *
              NativeReportDecimal.fromNumber(item.avgCost);
      totalMinor += exact.roundHalfUpMinorBigInt();
    }
    return NativeReportDecimal.fromMinorBigInt(totalMinor).toDouble();
  }

  static double computeWeightedAverageCost(
    double currentQty,
    double currentAvgCost,
    double addedQty,
    double addedCost,
  ) {
    final totalQty = currentQty + addedQty;
    if (totalQty <= 0) return addedCost;
    return ((currentQty * currentAvgCost) + (addedQty * addedCost)) / totalQty;
  }

  static double computePurchaseOrderTotal(ErpPurchaseOrder po) {
    return po.lines.fold(0.0, (sum, l) => sum + l.quantity * l.unitCost);
  }

  static double computeTotalNetPayroll(List<ErpEmployeeProfile> employees) {
    return employees
        .where((e) => e.status == 'active')
        .fold(0.0, (sum, e) => sum + e.netSalary);
  }
}
