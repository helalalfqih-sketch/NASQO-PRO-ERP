import 'package:flutter/material.dart';
import '../models/erp_models.dart';
import '../services/accounting_engine.dart';
import '../state/erp_controller.dart';

class FinanceScreen extends StatefulWidget {
  const FinanceScreen({super.key, required this.controller});
  final ErpController controller;

  @override
  State<FinanceScreen> createState() => _FinanceScreenState();
}

class _FinanceScreenState extends State<FinanceScreen> {
  int _tab = 0;
  CurrencyCode? _selectedCurrency;
  bool _showAllCurrenciesGrouped = false;

  List<CurrencyCode> _availableCurrencies(List<AccountRecord> accounts) {
    final result = <CurrencyCode>[widget.controller.defaultCurrency];
    for (final a in accounts) {
      if (!result.contains(a.currency)) result.add(a.currency);
    }
    return result;
  }

  @override
  Widget build(BuildContext context) {
    final accounts = widget.controller.accounts;
    final ledger = widget.controller.ledger;
    final currencies = _availableCurrencies(accounts);
    final activeCurrency = (_selectedCurrency != null && currencies.contains(_selectedCurrency))
        ? _selectedCurrency!
        : widget.controller.defaultCurrency;
    final cur = activeCurrency.label;
    // Do not compute a report on an inactive tab. A rejected report only
    // affects its own tab, never navigation or a different report.
    final unresolvedCount = ledger.where((e) => !e.deleted && e.currency == CurrencyCode.currency2).length;
    final trial = _tab == 0 && !_showAllCurrenciesGrouped ? AccountingEngine.readReport(
      () => AccountingEngine.computeTrialBalance(
        accounts,
        ledger,
        journalLines: widget.controller.journalLines,
        currency: activeCurrency,
      ),
    ) : null;
    final groupedTrials = _tab == 0 && _showAllCurrenciesGrouped
        ? currencies
            .map((c) => MapEntry(
                  c,
                  AccountingEngine.readReport(() => AccountingEngine.computeTrialBalance(
                        accounts,
                        ledger,
                        journalLines: widget.controller.journalLines,
                        currency: c,
                      )),
                ))
            .where((e) => e.value != null && e.value!.rows.isNotEmpty)
            .toList()
        : const <MapEntry<CurrencyCode, TrialBalanceReport?>>[];
    final income = _tab == 1 ? AccountingEngine.readReport(
      () => AccountingEngine.computeIncomeStatement(accounts, ledger),
    ) : null;
    final vat = _tab == 2 ? AccountingEngine.readReport(
      () => AccountingEngine.computeVatSummary(accounts, ledger),
    ) : null;

    return ListView(
      padding: const EdgeInsets.all(12),
      children: [
        SegmentedButton<int>(
          segments: const [
            ButtonSegment(value: 0, label: Text('ميزان المراجعة')),
            ButtonSegment(value: 1, label: Text('الدخل')),
            ButtonSegment(value: 2, label: Text('VAT 15%')),
          ],
          selected: {_tab},
          onSelectionChanged: (s) => setState(() => _tab = s.first),
        ),
        if (_tab == 0 && currencies.length > 1) ...[
          const SizedBox(height: 8),
          Row(
            children: [
              const Text('العملة:'),
              const SizedBox(width: 8),
              Tooltip(
                message: 'اختيار العملة',
                child: DropdownButton<CurrencyCode>(
                  value: activeCurrency,
                  items: [
                    for (final c in currencies)
                      DropdownMenuItem(value: c, child: Text(c.label)),
                  ],
                  onChanged: (next) {
                    if (next != null) {
                      setState(() {
                        _selectedCurrency = next;
                        _showAllCurrenciesGrouped = false;
                      });
                    }
                  },
                ),
              ),
              const SizedBox(width: 8),
              FilterChip(
                label: const Text('جميع العملات (منفصل)'),
                selected: _showAllCurrenciesGrouped,
                onSelected: (v) => setState(() => _showAllCurrenciesGrouped = v),
              ),
            ],
          ),
        ],
        if (unresolvedCount > 0)
          Card(
            color: const Color(0xFFFEF3C7),
            margin: const EdgeInsets.only(top: 8),
            child: ListTile(
              dense: true,
              leading: const Icon(Icons.warning_amber_rounded, color: Color(0xFFB45309)),
              title: Text(
                'توجد $unresolvedCount حركة بعملة تاريخية غير معرّفة معزولة عن الأرصدة',
                style: const TextStyle(fontSize: 12, color: Color(0xFF92400E)),
              ),
            ),
          ),
        const SizedBox(height: 12),
        if ((_tab == 0 && !_showAllCurrenciesGrouped && trial == null) ||
            (_tab == 1 && income == null) ||
            (_tab == 2 && vat == null))
          const ListTile(
            leading: Icon(Icons.info_outline),
            title: Text(AccountingEngine.reportUnavailable),
          ),
        if (groupedTrials.isNotEmpty)
          ...groupedTrials.expand((entry) => [
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Text(
                    'عملة: ${entry.key.label}',
                    style: const TextStyle(fontWeight: FontWeight.bold, color: Color(0xFF0B5CA8)),
                  ),
                ),
                ...entry.value!.rows.map((r) => Card(
                      margin: const EdgeInsets.only(bottom: 6),
                      child: ListTile(
                        title: Text('${r.codeNumber} · ${r.accountName}'),
                        subtitle: Text('${r.category.label} · ${entry.key.label}'),
                        trailing: ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 160),
                          child: Column(
                            mainAxisAlignment: MainAxisAlignment.center,
                            crossAxisAlignment: CrossAxisAlignment.end,
                            children: [
                              _balanceText('مدين: ${r.closingDebitExact.toExactString()}', const Color(0xFFD84949)),
                              _balanceText('دائن: ${r.closingCreditExact.toExactString()}', const Color(0xFF169B62)),
                            ],
                          ),
                        ),
                      ),
                    )),
              ]),
        if (trial != null)
          ...trial.rows.map((r) => Card(
                margin: const EdgeInsets.only(bottom: 6),
                child: ListTile(
                  title: Text('${r.codeNumber} · ${r.accountName}'),
                  subtitle: Text(r.category.label),
                  trailing: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 160),
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: [
                        _balanceText('مدين: ${r.closingDebitExact.toExactString()}', const Color(0xFFD84949)),
                        _balanceText('دائن: ${r.closingCreditExact.toExactString()}', const Color(0xFF169B62)),
                      ],
                    ),
                  ),
                ),
              )),
        if (income != null)
          Card(
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                children: [
                  _row('إجمالي المبيعات', '${income.salesRevenueExact.toExactString()} $cur'),
                  _row('مردودات المبيعات', '${income.salesReturnsExact.toExactString()} $cur'),
                  _row('تكلفة المبيعات (COGS)', '${income.cogsExact.toExactString()} $cur'),
                  _row('مجمل الربح', '${income.grossProfitExact.toExactString()} $cur'),
                  _row('المصروفات التشغيلية', '${income.totalOperatingExpensesExact.toExactString()} $cur'),
                  const Divider(),
                  _row('صافي الربح', '${income.netProfitExact.toExactString()} $cur', bold: true),
                ],
              ),
            ),
          ),
        if (vat != null)
          Card(
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                children: [
                  _row('المبيعات الخاضعة للضريبة', '${vat.taxableSalesExact.toExactString()} $cur'),
                  _row('ضريبة المخرجات (15%)', '${vat.outputVatExact.toExactString()} $cur'),
                  _row('المشتريات الخاضعة للضريبة', '${vat.taxablePurchasesExact.toExactString()} $cur'),
                  _row('ضريبة المدخلات (15%)', '${vat.inputVatExact.toExactString()} $cur'),
                  const Divider(),
                  _row('صافي الضريبة المستحقة', '${vat.netVatPayableExact.toExactString()} $cur', bold: true),
                ],
              ),
            ),
          ),
      ],
    );
  }

  Widget _balanceText(String value, Color color) => Tooltip(
    message: value,
    excludeFromSemantics: true,
    child: Text(value, maxLines: 1, overflow: TextOverflow.ellipsis,
      style: TextStyle(color: color, fontSize: 12)),
  );

  Widget _row(String label, String val, {bool bold = false}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(child: Text(label, style: TextStyle(
            fontWeight: bold ? FontWeight.bold : FontWeight.normal,
          ))),
          const SizedBox(width: 12),
          Flexible(child: Tooltip(message: val, excludeFromSemantics: true, child: Text(val,
            maxLines: 3, overflow: TextOverflow.ellipsis,
            style: TextStyle(fontWeight: bold ? FontWeight.bold : FontWeight.w600),
          ))),
        ],
      ),
    );
  }
}
