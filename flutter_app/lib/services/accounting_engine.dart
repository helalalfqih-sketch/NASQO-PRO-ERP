import 'package:intl/intl.dart';
import '../models/erp_models.dart';
import 'native_financial_numbers.dart';

class AccountSummary {
  const AccountSummary({
    required this.debitTotal,
    required this.creditTotal,
    required this.netBalance,
  });

  final double debitTotal;
  final double creditTotal;
  final double netBalance;
}

class TrialBalanceRow {
  const TrialBalanceRow({
    required this.accountId,
    required this.codeNumber,
    required this.accountName,
    required this.category,
    required this.debitTurnover,
    required this.creditTurnover,
    required this.closingDebit,
    required this.closingCredit,
  });

  final String accountId;
  final int codeNumber;
  final String accountName;
  final AccountCategory category;
  final double debitTurnover;
  final double creditTurnover;
  final double closingDebit;
  final double closingCredit;
}

class TrialBalanceReport {
  const TrialBalanceReport({
    required this.rows,
    required this.totalDebitTurnover,
    required this.totalCreditTurnover,
    required this.totalClosingDebit,
    required this.totalClosingCredit,
  });

  final List<TrialBalanceRow> rows;
  final double totalDebitTurnover;
  final double totalCreditTurnover;
  final double totalClosingDebit;
  final double totalClosingCredit;
}

class IncomeStatementReport {
  const IncomeStatementReport({
    required this.salesRevenue,
    required this.salesReturns,
    required this.netSales,
    required this.cogs,
    required this.grossProfit,
    required this.totalOperatingExpenses,
    required this.netProfit,
  });

  final double salesRevenue;
  final double salesReturns;
  final double netSales;
  final double cogs;
  final double grossProfit;
  final double totalOperatingExpenses;
  final double netProfit;
}

class VatSummaryReport {
  const VatSummaryReport({
    required this.taxableSales,
    required this.outputVat,
    required this.taxablePurchases,
    required this.inputVat,
    required this.netVatPayable,
  });

  final double taxableSales;
  final double outputVat;
  final double taxablePurchases;
  final double inputVat;
  final double netVatPayable;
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
    final opening = NativeReportDecimal.fromNumber(account.openingBalance);
    var debit = account.openingDirection == EntryDirection.debit
        ? opening : NativeReportDecimal.zero;
    var credit = account.openingDirection == EntryDirection.credit
        ? opening : NativeReportDecimal.zero;
    for (final entry in entries) {
      if (entry.deleted || entry.accountId != account.id) continue;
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
      debitTotal: totals.debit.toDouble(),
      creditTotal: totals.credit.toDouble(),
      netBalance: (totals.credit - totals.debit).toDouble(),
    );
  }

  static TrialBalanceReport computeTrialBalance(
    List<AccountRecord> accounts,
    List<LedgerEntryRecord> entries,
  ) {
    final rows = <TrialBalanceRow>[];
    var totalDebit = NativeReportDecimal.zero;
    var totalCredit = NativeReportDecimal.zero;
    var totalClosingDebit = NativeReportDecimal.zero;
    var totalClosingCredit = NativeReportDecimal.zero;

    for (final acc in accounts) {
      final s = _accountTotals(acc, entries);
      final netSigned = s.credit - s.debit;
      final closingDebit = netSigned.isNegative
          ? netSigned.absolute : NativeReportDecimal.zero;
      final closingCredit = netSigned.isPositive
          ? netSigned : NativeReportDecimal.zero;

      rows.add(TrialBalanceRow(
        accountId: acc.id,
        codeNumber: acc.codeNumber,
        accountName: acc.name,
        category: acc.category,
        debitTurnover: s.debit.toDouble(),
        creditTurnover: s.credit.toDouble(),
        closingDebit: closingDebit.toDouble(),
        closingCredit: closingCredit.toDouble(),
      ));

      totalDebit = totalDebit + s.debit;
      totalCredit = totalCredit + s.credit;
      totalClosingDebit = totalClosingDebit + closingDebit;
      totalClosingCredit = totalClosingCredit + closingCredit;
    }

    return TrialBalanceReport(
      rows: rows,
      totalDebitTurnover: totalDebit.toDouble(),
      totalCreditTurnover: totalCredit.toDouble(),
      totalClosingDebit: totalClosingDebit.toDouble(),
      totalClosingCredit: totalClosingCredit.toDouble(),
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
      if (acc.category == AccountCategory.sales && acc.openingBalance > 0) {
        salesRevenue += NativeReportDecimal.fromNumber(acc.openingBalance);
      }
    }

    for (final entry in entries) {
      if (entry.deleted) continue;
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
      salesRevenue: salesRevenue.toDouble(),
      salesReturns: salesReturns.toDouble(),
      netSales: netSales.toDouble(),
      cogs: cogs.toDouble(),
      grossProfit: grossProfit.toDouble(),
      totalOperatingExpenses: operatingExpenses.toDouble(),
      netProfit: netProfit.toDouble(),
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
      if (entry.deleted) continue;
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

    final sales = taxableSales.isNegative ? 0.0 : taxableSales.toDouble();
    final purchases = taxablePurchases.isNegative ? 0.0 : taxablePurchases.toDouble();
    // Keep the existing two-decimal tax policy after exact subtotal accumulation.
    final outputVat = ((sales * vatRate) * 100).roundToDouble() / 100;
    final inputVat = ((purchases * vatRate) * 100).roundToDouble() / 100;

    return VatSummaryReport(
      taxableSales: sales,
      outputVat: outputVat,
      taxablePurchases: purchases,
      inputVat: inputVat,
      netVatPayable: ((outputVat - inputVat) * 100).roundToDouble() / 100,
    );
  }

  static double computeInventoryValue(List<InventoryItemRecord> items) {
    return items.fold(0.0, (sum, item) => sum + (item.approvedStockValue ?? item.quantity * item.avgCost));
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
