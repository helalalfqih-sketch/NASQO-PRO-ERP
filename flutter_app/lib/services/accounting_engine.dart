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

  static ({NativeReportDecimal debit, NativeReportDecimal credit}) _accountTotals(
    AccountRecord account,
    List<LedgerEntryRecord> entries,
  ) {
    if (account.currency == CurrencyCode.currency2) {
      return (debit: NativeReportDecimal.zero, credit: NativeReportDecimal.zero);
    }
    final opening = NativeReportDecimal.fromNumber(account.openingBalance);
    var debit = account.openingDirection == EntryDirection.debit
        ? opening : NativeReportDecimal.zero;
    var credit = account.openingDirection == EntryDirection.credit
        ? opening : NativeReportDecimal.zero;
    for (final entry in entries) {
      if (entry.deleted ||
          entry.postingStatus == 'draft' ||
          entry.accountId != account.id ||
          entry.currency == CurrencyCode.currency2 ||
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
      CurrencyCode? parseJournalCurrency(Object? raw) {
        if (raw is! String || raw.isEmpty) return null;
        for (final v in CurrencyCode.values) {
          if (v.name == raw || v.label == raw) return v;
        }
        return null;
      }

      for (final line in journalLines) {
        final accId = line['account_id'] as String?;
        final jId = line['journal_id'] as String?;
        if (accId == null) continue;
        final acc = accById[accId];
        if (acc == null) continue;
        final lineCurrency =
            parseJournalCurrency(line['journal_currency']) ?? acc.currency;
        final d = BigInt.from((line['debit_minor'] as int?) ?? 0);
        final c = BigInt.from((line['credit_minor'] as int?) ?? 0);
        if (d > BigInt.zero || c > BigInt.zero) {
          activeJournalCurrencies.add(lineCurrency);
        }
        if (currency != null && lineCurrency != currency) continue;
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
    final activeEntries = entries.where((e) =>
        !e.deleted &&
        e.postingStatus != 'draft' &&
        e.currency != CurrencyCode.currency2).toList();
    final scopedAccounts = (currency == null
            ? accounts.where((a) => a.currency != CurrencyCode.currency2)
            : accounts.where((a) =>
                (a.currency == currency && a.currency != CurrencyCode.currency2) ||
                ((journalDebitByAcc[a.id] ?? BigInt.zero) > BigInt.zero) ||
                ((journalCreditByAcc[a.id] ?? BigInt.zero) > BigInt.zero)))
        .toList();
    final unlinkedEntries = useJournals
        ? activeEntries.where((e) => !linkedJournalIds.contains(e.id) && (currency == null || e.currency == currency)).toList()
        : (currency == null ? activeEntries : activeEntries.where((e) => e.currency == currency).toList());

    for (final acc in scopedAccounts) {
      final base = (currency != null && acc.currency != currency)
          ? (debit: NativeReportDecimal.zero, credit: NativeReportDecimal.zero)
          : _accountTotals(acc, unlinkedEntries);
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
    List<LedgerEntryRecord> entries,
  ) {
    final accountMap = {for (final a in accounts) a.id: a};
    var salesRevenue = NativeReportDecimal.zero;
    var salesReturns = NativeReportDecimal.zero;
    var cogs = NativeReportDecimal.zero;
    var operatingExpenses = NativeReportDecimal.zero;

    for (final acc in accounts) {
      if (acc.category == AccountCategory.sales &&
          acc.currency != CurrencyCode.currency2 &&
          acc.openingBalance > 0) {
        salesRevenue += NativeReportDecimal.fromNumber(acc.openingBalance);
      }
    }

    for (final entry in entries) {
      if (entry.deleted ||
          entry.postingStatus == 'draft' ||
          entry.currency == CurrencyCode.currency2) {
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
  }) {
    final accountMap = {for (final a in accounts) a.id: a};
    var taxableSales = NativeReportDecimal.zero;
    var taxablePurchases = NativeReportDecimal.zero;

    for (final entry in entries) {
      if (entry.deleted ||
          entry.postingStatus == 'draft' ||
          entry.currency == CurrencyCode.currency2) {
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

  static bool isKnownCurrencyLabel(Object? value) {
    final v = (value ?? '').toString().trim();
    return v.isNotEmpty && v != 'عملة غير معرّفة' && !v.startsWith('عملة غير معرّفة ');
  }

  static int? extractUndefinedCurrencyId(Object? value) {
    final v = (value ?? '').toString().trim();
    final m = RegExp(r'^عملة غير معرّفة\s*\((\d+)\)$').firstMatch(v);
    return m == null ? null : int.tryParse(m.group(1)!);
  }

  static List<Map<String, dynamic>> collectUnresolvedSnapshotCurrencies(
    Iterable<Map<String, dynamic>> rawEntries,
  ) {
    final map = <String, Map<String, dynamic>>{};
    for (final raw in rawEntries) {
      if (raw['deleted'] == true || raw['postingStatus'] == 'draft') continue;
      final label = (raw['currency'] ?? '').toString().trim();
      final effective = label.isEmpty ? 'عملة غير معرّفة' : label;
      if (isKnownCurrencyLabel(effective)) continue;
      final bucket = map.putIfAbsent(effective, () => <String, dynamic>{
        'currency': effective,
        'legacyCurrencyId': raw['legacyCurrencyId'] ?? extractUndefinedCurrencyId(effective),
        'count': 0,
        'rawDebit': 0.0,
        'rawCredit': 0.0,
      });
      bucket['count'] = (bucket['count'] as int) + 1;
      final amt = (raw['amount'] is num) ? (raw['amount'] as num).toDouble() : 0.0;
      final d = raw['rawDain'] is num
          ? (raw['rawDain'] as num).toDouble()
          : (raw['direction'] == 'debit' ? amt : 0.0);
      final c = raw['rawMadin'] is num
          ? (raw['rawMadin'] as num).toDouble()
          : (raw['direction'] == 'credit' ? amt : 0.0);
      bucket['rawDebit'] = (((bucket['rawDebit'] as double) + d) * 100).round() / 100;
      bucket['rawCredit'] = (((bucket['rawCredit'] as double) + c) * 100).round() / 100;
    }
    return map.values.toList();
  }

  static double? resolveVerifiedLocalRate(
    Map<String, dynamic> entry, {
    String localCurrency = 'ريال',
    List<Map<String, dynamic>> currenciesCatalog = const [],
  }) {
    final curr = (entry['currency'] ?? '').toString().trim();
    if (!isKnownCurrencyLabel(curr)) return null;
    if (curr == localCurrency.trim()) return 1.0;
    final srcRate = entry['sourceExchangeRate'];
    final docRate = entry['exchangeRate'];
    final hasExplicitZero = (srcRate is num && srcRate == 0) || (docRate is num && docRate == 0);
    if (!hasExplicitZero && docRate is num && docRate.isFinite && docRate > 0 && docRate != 1) {
      return docRate.toDouble();
    }
    for (final c in currenciesCatalog) {
      final name = (c['name'] ?? '').toString().trim();
      final code = (c['code'] ?? '').toString().trim();
      if (name == curr || code == curr) {
        final rp = c['ratePrimary'];
        if (rp is num && rp.isFinite && rp > 0 && rp != 1) return rp.toDouble();
      }
    }
    return null;
  }

  static Map<String, dynamic> computeStatementByCurrencyMode(
    List<Map<String, dynamic>> rawEntries, {
    required String accountId,
    String currencyFilter = 'جميع العملات بدون مصارفة',
    String localCurrency = 'ريال',
    List<Map<String, dynamic>> currenciesCatalog = const [],
    double openingBalance = 0,
    String accountCurrency = 'ريال',
    String openingDirection = 'debit',
  }) {
    final filter = currencyFilter.trim();
    final isReconcile = filter.startsWith('مصارفة الكل بعملة ');
    final targetCurr = isReconcile && filter.substring('مصارفة الكل بعملة '.length).trim().isNotEmpty
        ? filter.substring('مصارفة الكل بعملة '.length).trim()
        : localCurrency.trim();
    final isAll = filter.isEmpty ||
        filter == 'الكل' ||
        filter == 'جميع العملات' ||
        filter == 'جميع العملات بدون مصارفة';

    final rows = <Map<String, dynamic>>[];
    final perCurrency = <String, Map<String, dynamic>>{};
    final unconverted = <String, Map<String, dynamic>>{};
    final unresolved = <String, Map<String, dynamic>>{};

    Map<String, dynamic> ensureGroup(Map<String, Map<String, dynamic>> target, String key) {
      return target.putIfAbsent(key, () => <String, dynamic>{
        'currency': key,
        'debit': 0.0,
        'credit': 0.0,
        'balance': 0.0,
        'count': 0,
      });
    }

    if (openingBalance > 0 && isKnownCurrencyLabel(accountCurrency)) {
      if (isReconcile) {
        final rate = resolveVerifiedLocalRate({'currency': accountCurrency},
            localCurrency: targetCurr, currenciesCatalog: currenciesCatalog);
        if (rate != null) {
          final g = ensureGroup(perCurrency, targetCurr);
          final val = ((openingBalance * rate) * 100).round() / 100;
          if (openingDirection == 'credit') {
            g['credit'] = (((g['credit'] as double) + val) * 100).round() / 100;
          } else {
            g['debit'] = (((g['debit'] as double) + val) * 100).round() / 100;
          }
        } else {
          final g = ensureGroup(unconverted, accountCurrency);
          final val = (openingBalance * 100).round() / 100;
          if (openingDirection == 'credit') {
            g['credit'] = (((g['credit'] as double) + val) * 100).round() / 100;
          } else {
            g['debit'] = (((g['debit'] as double) + val) * 100).round() / 100;
          }
        }
      } else if (isAll || filter == accountCurrency) {
        final g = ensureGroup(perCurrency, accountCurrency);
        final val = (openingBalance * 100).round() / 100;
        if (openingDirection == 'credit') {
          g['credit'] = (((g['credit'] as double) + val) * 100).round() / 100;
        } else {
          g['debit'] = (((g['debit'] as double) + val) * 100).round() / 100;
        }
      }
    }

    for (final raw in rawEntries) {
      if (raw['deleted'] == true || raw['postingStatus'] == 'draft') continue;
      final isPrimary = raw['accountId'] == accountId;
      final isCounter = raw['counterpartAccountId'] == accountId && (raw['counterpartAccountId'] ?? '') != '';
      if (!isPrimary && !isCounter) continue;

      final currLabelRaw = (raw['currency'] ?? '').toString().trim();
      final currLabel = currLabelRaw.isEmpty ? 'عملة غير معرّفة' : currLabelRaw;
      if (!isAll && !isReconcile && currLabel != filter) continue;

      final amt = (raw['amount'] is num) ? (raw['amount'] as num).toDouble() : 0.0;
      final dRaw = raw['rawDain'] is num
          ? (raw['rawDain'] as num).toDouble()
          : (isPrimary
              ? (raw['direction'] == 'debit' || raw['settledOnReceipt'] == true ? amt : 0.0)
              : (raw['direction'] == 'credit' ? amt : 0.0));
      final cRaw = raw['rawMadin'] is num
          ? (raw['rawMadin'] as num).toDouble()
          : (isPrimary
              ? (raw['direction'] == 'credit' || raw['settledOnReceipt'] == true ? amt : 0.0)
              : (raw['direction'] == 'debit' ? amt : 0.0));

      final unposted = raw['postingStatus'] == 'historical_unposted' || !isKnownCurrencyLabel(currLabel);
      if (unposted || raw['kind'] == 'quote' || raw['kind'] == 'order') {
        if (!isKnownCurrencyLabel(currLabel)) {
          final u = unresolved.putIfAbsent(currLabel, () => <String, dynamic>{
            'currency': currLabel,
            'legacyCurrencyId': raw['legacyCurrencyId'] ?? extractUndefinedCurrencyId(currLabel),
            'count': 0,
            'rawDebit': 0.0,
            'rawCredit': 0.0,
          });
          u['count'] = (u['count'] as int) + 1;
          u['rawDebit'] = (((u['rawDebit'] as double) + dRaw) * 100).round() / 100;
          u['rawCredit'] = (((u['rawCredit'] as double) + cRaw) * 100).round() / 100;
        }
        rows.add({
          ...raw,
          'originalAmount': amt,
          'originalCurrency': currLabel,
          'conversionStatus': !isKnownCurrencyLabel(currLabel) ? 'unresolved_currency' : 'historical_unposted',
        });
        continue;
      }

      if (isReconcile) {
        final rate = resolveVerifiedLocalRate(raw, localCurrency: targetCurr, currenciesCatalog: currenciesCatalog);
        if (rate == null) {
          final g = ensureGroup(unconverted, currLabel);
          g['debit'] = (((g['debit'] as double) + dRaw) * 100).round() / 100;
          g['credit'] = (((g['credit'] as double) + cRaw) * 100).round() / 100;
          g['count'] = (g['count'] as int) + 1;
          rows.add({
            ...raw,
            'originalAmount': amt,
            'originalCurrency': currLabel,
            'conversionStatus': 'unconverted_missing_rate',
          });
          continue;
        }
        final dConv = ((dRaw * rate) * 100).round() / 100;
        final cConv = ((cRaw * rate) * 100).round() / 100;
        final g = ensureGroup(perCurrency, targetCurr);
        g['debit'] = (((g['debit'] as double) + dConv) * 100).round() / 100;
        g['credit'] = (((g['credit'] as double) + cConv) * 100).round() / 100;
        g['count'] = (g['count'] as int) + 1;
        rows.add({
          ...raw,
          'currency': targetCurr,
          'amount': ((amt * rate) * 100).round() / 100,
          'originalAmount': amt,
          'originalCurrency': currLabel,
          'appliedExchangeRate': rate,
          'conversionStatus': 'converted',
        });
      } else {
        final g = ensureGroup(perCurrency, currLabel);
        g['debit'] = (((g['debit'] as double) + dRaw) * 100).round() / 100;
        g['credit'] = (((g['credit'] as double) + cRaw) * 100).round() / 100;
        g['count'] = (g['count'] as int) + 1;
        rows.add({
          ...raw,
          'originalAmount': amt,
          'originalCurrency': currLabel,
        });
      }
    }

    for (final g in perCurrency.values) {
      g['balance'] = (((g['credit'] as double) - (g['debit'] as double)).abs() * 100).round() / 100;
    }
    for (final g in unconverted.values) {
      g['balance'] = (((g['credit'] as double) - (g['debit'] as double)).abs() * 100).round() / 100;
    }

    return {
      'rows': rows,
      'currencyTotals': perCurrency.values.toList(),
      'unconvertedTotals': unconverted.values.toList(),
      'unresolvedCurrencyTotals': unresolved.values.toList(),
    };
  }
}
