import 'package:flutter/material.dart';
import '../models/erp_models.dart';
import '../services/accounting_engine.dart';
import '../state/erp_controller.dart';
import 'customer_list_sheet.dart';

class InvoiceFormSheet extends StatefulWidget {
  const InvoiceFormSheet({
    super.key,
    required this.controller,
  });

  final ErpController controller;

  @override
  State<InvoiceFormSheet> createState() => _InvoiceFormSheetState();
}

class _InvoiceFormSheetState extends State<InvoiceFormSheet> {
  late String _selectedAccountId;
  late String _selectedWhId;
  bool _useCustomCustomer = false;
  final _customNameCtrl = TextEditingController();
  PaymentMethod _payment = PaymentMethod.cash;
  bool _includeVat = true;
  final List<InvoiceItemRow> _rows = [];

  @override
  void initState() {
    super.initState();
    final preferredAccounts = _clientAccounts;
    _selectedAccountId = preferredAccounts.isNotEmpty ? preferredAccounts.first.id : '';
    _selectedWhId = widget.controller.warehouses.isNotEmpty
        ? widget.controller.warehouses.first.id
        : '';
    final firstItem = widget.controller.inventory.isNotEmpty
        ? widget.controller.inventory.first
        : null;
    _rows.add(
      InvoiceItemRow(
        id: 'row_${DateTime.now().millisecondsSinceEpoch}',
        itemId: firstItem?.id,
        productName: firstItem?.name ?? 'صنف افتراضي',
        quantity: 1,
        unitPrice: firstItem != null ? (firstItem.avgCost * 1.25).roundToDouble() : 100,
      ),
    );
  }

  @override
  void dispose() {
    _customNameCtrl.dispose();
    super.dispose();
  }

  List<AccountRecord> get _clientAccounts {
    final list = widget.controller.accounts
        .where((a) =>
            a.category == AccountCategory.clients ||
            a.category == AccountCategory.sales)
        .toList();
    return list.isNotEmpty ? list : widget.controller.accounts;
  }

  double get _subtotal => _rows.fold(0.0, (sum, r) => sum + r.lineTotal);
  double get _vat => _includeVat ? ((_subtotal * 0.15) * 100).roundToDouble() / 100 : 0.0;
  double get _grandTotal => _subtotal + _vat;

  void _openCustomerList() {
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      builder: (_) => CustomerListSheet(
        controller: widget.controller,
        onSelectCustomer: (acc) {
          setState(() {
            _selectedAccountId = acc.id;
            _useCustomCustomer = false;
          });
        },
      ),
    );
  }

  Future<void> _quickCreateCustomer() async {
    final created = await showDialog<AccountRecord>(
      context: context,
      builder: (_) => _QuickCreateFormDialog<AccountRecord>(
        title: 'إضافة عميل سريع',
        confirmLabel: 'حفظ واختيار',
        fields: const [
          _QuickFieldSpec(key: 'name', label: 'اسم العميل *'),
          _QuickFieldSpec(
            key: 'phone',
            label: 'رقم الهاتف (اختياري)',
            keyboardType: TextInputType.phone,
          ),
        ],
        onSubmit: (values) => widget.controller.addCustomer(
          name: values['name'] ?? '',
          phone: values['phone'] ?? '',
        ),
        fallbackError: 'تعذر حفظ العميل',
      ),
    );
    if (created != null && mounted) {
      setState(() {
        _selectedAccountId = created.id;
        _useCustomCustomer = false;
      });
    }
  }

  Future<void> _quickCreateWarehouse() async {
    final created = await showDialog<WarehouseRecord>(
      context: context,
      builder: (_) => _QuickCreateFormDialog<WarehouseRecord>(
        title: 'إضافة مخزن سريع',
        confirmLabel: 'حفظ واختيار',
        fields: const [
          _QuickFieldSpec(key: 'name', label: 'اسم المخزن *'),
          _QuickFieldSpec(key: 'details', label: 'الموقع / التفاصيل'),
        ],
        onSubmit: (values) => widget.controller.quickCreateWarehouse(
          name: values['name'] ?? '',
          details: values['details'] ?? '',
        ),
        fallbackError: 'تعذر حفظ المخزن',
      ),
    );
    if (created != null && mounted) {
      setState(() => _selectedWhId = created.id);
    }
  }

  Future<void> _quickCreateItem() async {
    final created = await showDialog<InventoryItemRecord>(
      context: context,
      builder: (_) => _QuickCreateFormDialog<InventoryItemRecord>(
        title: 'إضافة بطاقة صنف سريعة',
        confirmLabel: 'حفظ الصنف وإضافته',
        fields: const [
          _QuickFieldSpec(key: 'name', label: 'اسم الصنف *'),
          _QuickFieldSpec(key: 'unit', label: 'الوحدة الأساسية', initialValue: 'حبة'),
          _QuickFieldSpec(key: 'sku', label: 'الباركود (اختياري)'),
        ],
        onSubmit: (values) => widget.controller.quickCreateInventoryItem(
          name: values['name'] ?? '',
          unit: values['unit'] ?? 'حبة',
          sku: values['sku'] ?? '',
          warehouseId: _selectedWhId,
        ),
        fallbackError: 'تعذر حفظ الصنف',
      ),
    );
    if (created != null && mounted) {
      setState(() {
        _rows.add(
          InvoiceItemRow(
            id: 'row_${DateTime.now().millisecondsSinceEpoch}_${_rows.length}',
            itemId: created.id,
            productName: created.name,
            quantity: 1,
            unitPrice: 0,
          ),
        );
      });
    }
  }

  void _saveInvoice() {
    if (widget.controller.accounts.isEmpty || widget.controller.warehouses.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('أضف حساب عميل ومستودعًا قبل إنشاء فاتورة.')),
      );
      return;
    }
    final activeAcc = widget.controller.accounts.firstWhere(
      (a) => a.id == _selectedAccountId,
      orElse: () => widget.controller.accounts.first,
    );
    final wh = widget.controller.warehouses.firstWhere(
      (w) => w.id == _selectedWhId,
      orElse: () => widget.controller.warehouses.first,
    );
    final customerName = _useCustomCustomer
        ? _customNameCtrl.text.trim()
        : activeAcc.name;
    if (customerName.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('أدخل اسم العميل أولًا')),
      );
      return;
    }

    widget.controller.submitSalesInvoice(
      accountId: activeAcc.id,
      customerName: customerName,
      warehouse: wh,
      payment: _payment,
      includeVat: _includeVat,
      rows: _rows,
    );

    Navigator.pop(context);
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          'تمت إضافة الفاتورة للعميل ($customerName) بقيمة ${AccountingEngine.formatAmount(_grandTotal)} ${widget.controller.defaultCurrency.label}',
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    // A fresh offline database contains no accounts or warehouses. Never
    // show invalid dropdown defaults or generate placeholder financial data.
    if (widget.controller.accounts.isEmpty || widget.controller.warehouses.isEmpty) {
      return SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text('لا يمكن إنشاء فاتورة بعد',
                  style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
              const SizedBox(height: 12),
              const Text('أضف حساب عميل ومستودعًا أولًا. قاعدة البيانات تبدأ فارغة دون بيانات تجريبية.'),
              const SizedBox(height: 16),
              Align(
                alignment: AlignmentDirectional.centerEnd,
                child: TextButton(
                  onPressed: () => Navigator.of(context).pop(),
                  child: const Text('إغلاق'),
                ),
              ),
            ],
          ),
        ),
      );
    }
    final currencyLabel = widget.controller.defaultCurrency.label;
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.only(
          left: 12,
          right: 12,
          top: 10,
          bottom: MediaQuery.of(context).viewInsets.bottom + 12,
        ),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text(
                    'إصدار فاتورة مبيعات جديدة',
                    style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
                  ),
                  IconButton(
                    onPressed: () => Navigator.pop(context),
                    icon: const Icon(Icons.close),
                  ),
                ],
              ),
              Row(
                children: [
                  Expanded(
                    child: SegmentedButton<bool>(
                      segments: const [
                        ButtonSegment(value: false, label: Text('حساب مسجل')),
                        ButtonSegment(value: true, label: Text('اسم حر')),
                      ],
                      selected: {_useCustomCustomer},
                      onSelectionChanged: (s) =>
                          setState(() => _useCustomCustomer = s.first),
                    ),
                  ),
                  const SizedBox(width: 8),
                  FilledButton.tonal(
                    onPressed: _openCustomerList,
                    child: const Text('قائمة العملاء'),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              if (_useCustomCustomer)
                TextField(
                  controller: _customNameCtrl,
                  decoration: const InputDecoration(
                    labelText: 'اسم العميل أو الجهة',
                    isDense: true,
                    border: OutlineInputBorder(),
                  ),
                )
              else
                Row(
                  children: [
                    Expanded(
                      child: DropdownButtonFormField<String>(
                        value: _selectedAccountId,
                        decoration: const InputDecoration(
                          labelText: 'العميل',
                          isDense: true,
                          border: OutlineInputBorder(),
                        ),
                        items: _clientAccounts
                            .map((a) => DropdownMenuItem(value: a.id, child: Text(a.name)))
                            .toList(),
                        onChanged: (v) {
                          if (v != null) setState(() => _selectedAccountId = v);
                        },
                      ),
                    ),
                    const SizedBox(width: 6),
                    IconButton.filledTonal(
                      key: const Key('native_qc_customer_btn'),
                      tooltip: 'إضافة عميل سريع',
                      constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
                      onPressed: _quickCreateCustomer,
                      icon: const Icon(Icons.add),
                    ),
                  ],
                ),
              const SizedBox(height: 8),
              Row(
                children: [
                  Expanded(
                    child: DropdownButtonFormField<String>(
                      value: _selectedWhId,
                      decoration: const InputDecoration(
                        labelText: 'المستودع',
                        isDense: true,
                        border: OutlineInputBorder(),
                      ),
                      items: widget.controller.warehouses
                          .map((w) => DropdownMenuItem(value: w.id, child: Text(w.name)))
                          .toList(),
                      onChanged: (v) {
                        if (v != null) setState(() => _selectedWhId = v);
                      },
                    ),
                  ),
                  const SizedBox(width: 6),
                  IconButton.filledTonal(
                    key: const Key('native_qc_warehouse_btn'),
                    tooltip: 'إضافة مخزن سريع',
                    constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
                    onPressed: _quickCreateWarehouse,
                    icon: const Icon(Icons.add),
                  ),
                  const SizedBox(width: 6),
                  SegmentedButton<PaymentMethod>(
                    segments: const [
                      ButtonSegment(value: PaymentMethod.cash, label: Text('نقدي')),
                      ButtonSegment(value: PaymentMethod.credit, label: Text('آجل')),
                    ],
                    selected: {_payment},
                    onSelectionChanged: (s) => setState(() => _payment = s.first),
                  ),
                ],
              ),
              CheckboxListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: const Text('ضريبة القيمة المضافة 15%'),
                value: _includeVat,
                onChanged: (v) => setState(() => _includeVat = v ?? true),
              ),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text('بنود الأصناف',
                      style: TextStyle(fontWeight: FontWeight.bold)),
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      IconButton.filledTonal(
                        key: const Key('native_qc_item_btn'),
                        tooltip: 'إضافة بطاقة صنف سريعة',
                        constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
                        onPressed: _quickCreateItem,
                        icon: const Icon(Icons.add_box_outlined),
                      ),
                      TextButton.icon(
                        onPressed: () {
                          final firstItem = widget.controller.inventory.isNotEmpty
                              ? widget.controller.inventory.first
                              : null;
                          setState(() {
                            _rows.add(
                              InvoiceItemRow(
                                id: 'row_${DateTime.now().millisecondsSinceEpoch}_${_rows.length}',
                                itemId: firstItem?.id,
                                productName: firstItem?.name ?? 'صنف جديد',
                                quantity: 1,
                                unitPrice: firstItem != null
                                    ? (firstItem.avgCost * 1.25).roundToDouble()
                                    : 100,
                              ),
                            );
                          });
                        },
                        icon: const Icon(Icons.add, size: 16),
                        label: const Text('إضافة صنف'),
                      ),
                    ],
                  ),
                ],
              ),
              ..._rows.map((row) {
                return Padding(
                  padding: const EdgeInsets.only(bottom: 6),
                  child: Row(
                    children: [
                      Expanded(
                        flex: 3,
                        child: DropdownButtonFormField<String?>(
                          value: row.itemId,
                          isExpanded: true,
                          decoration: const InputDecoration(
                            isDense: true,
                            border: OutlineInputBorder(),
                          ),
                          items: widget.controller.inventory
                              .map((inv) => DropdownMenuItem(
                                    value: inv.id,
                                    child: Text(inv.name,
                                        overflow: TextOverflow.ellipsis),
                                  ))
                              .toList(),
                          onChanged: (val) {
                            setState(() {
                              row.itemId = val;
                              final matched = widget.controller.inventory
                                  .where((i) => i.id == val)
                                  .firstOrNull;
                              if (matched != null) {
                                row.productName = matched.name;
                                row.unitPrice =
                                    (matched.avgCost * 1.25).roundToDouble();
                              }
                            });
                          },
                        ),
                      ),
                      const SizedBox(width: 6),
                      Expanded(
                        child: TextFormField(
                          initialValue: row.quantity.toString(),
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(
                            labelText: 'الكمية',
                            isDense: true,
                            border: OutlineInputBorder(),
                          ),
                          onChanged: (v) => setState(() {
                            row.quantity = (double.tryParse(v) ?? 1).clamp(1, 99999);
                          }),
                        ),
                      ),
                      const SizedBox(width: 6),
                      Expanded(
                        child: TextFormField(
                          initialValue: row.unitPrice.toString(),
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(
                            labelText: 'السعر',
                            isDense: true,
                            border: OutlineInputBorder(),
                          ),
                          onChanged: (v) => setState(() {
                            row.unitPrice = (double.tryParse(v) ?? 0).clamp(0, 999999);
                          }),
                        ),
                      ),
                      IconButton(
                        icon: const Icon(Icons.delete_outline, color: Colors.red),
                        onPressed: _rows.length > 1
                            ? () => setState(() => _rows.remove(row))
                            : null,
                      ),
                    ],
                  ),
                );
              }),
              const SizedBox(height: 6),
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: Theme.of(context)
                      .colorScheme
                      .primaryContainer
                      .withOpacity(0.35),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Column(
                  children: [
                    _summaryRow('المجموع الفرعي',
                        '${AccountingEngine.formatAmount(_subtotal)} $currencyLabel'),
                    if (_includeVat)
                      _summaryRow('الضريبة (15%)',
                          '${AccountingEngine.formatAmount(_vat)} $currencyLabel'),
                    const Divider(height: 10),
                    _summaryRow(
                      'الإجمالي النهائي',
                      '${AccountingEngine.formatAmount(_grandTotal)} $currencyLabel',
                      bold: true,
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 10),
              FilledButton.icon(
                onPressed: _saveInvoice,
                icon: const Icon(Icons.check_circle_outline),
                label: const Text('حفظ الفاتورة وترحيل المبيعات'),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _summaryRow(String label, String value, {bool bold = false}) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Text(label,
            style: TextStyle(
                fontWeight: bold ? FontWeight.bold : FontWeight.normal)),
        Text(value,
            style: TextStyle(
              fontWeight: bold ? FontWeight.bold : FontWeight.w600,
              color: bold ? const Color(0xFF169B62) : null,
            )),
      ],
    );
  }
}

class _QuickFieldSpec {
  const _QuickFieldSpec({
    required this.key,
    required this.label,
    this.initialValue = '',
    this.keyboardType,
  });

  final String key;
  final String label;
  final String initialValue;
  final TextInputType? keyboardType;
}

class _QuickCreateFormDialog<T> extends StatefulWidget {
  const _QuickCreateFormDialog({
    required this.title,
    required this.confirmLabel,
    required this.fields,
    required this.onSubmit,
    required this.fallbackError,
  });

  final String title;
  final String confirmLabel;
  final List<_QuickFieldSpec> fields;
  final T Function(Map<String, String> values) onSubmit;
  final String fallbackError;

  @override
  State<_QuickCreateFormDialog<T>> createState() =>
      _QuickCreateFormDialogState<T>();
}

class _QuickCreateFormDialogState<T> extends State<_QuickCreateFormDialog<T>> {
  late final Map<String, TextEditingController> _controllers;
  String? _errorText;

  @override
  void initState() {
    super.initState();
    _controllers = {
      for (final f in widget.fields)
        f.key: TextEditingController(text: f.initialValue),
    };
  }

  @override
  void dispose() {
    for (final c in _controllers.values) {
      c.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(widget.title),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (var i = 0; i < widget.fields.length; i++) ...[
            if (i > 0) const SizedBox(height: 8),
            TextField(
              controller: _controllers[widget.fields[i].key],
              keyboardType: widget.fields[i].keyboardType,
              decoration: InputDecoration(
                labelText: widget.fields[i].label,
                border: const OutlineInputBorder(),
              ),
            ),
          ],
          if (_errorText != null) ...[
            const SizedBox(height: 8),
            Text(_errorText!, style: const TextStyle(color: Colors.red)),
          ],
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('إلغاء'),
        ),
        FilledButton(
          onPressed: () {
            try {
              final result = widget.onSubmit({
                for (final e in _controllers.entries) e.key: e.value.text,
              });
              Navigator.of(context).pop(result);
            } catch (e) {
              setState(() {
                _errorText = e is ArgumentError
                    ? (e.message?.toString() ?? 'بيانات غير صالحة')
                    : widget.fallbackError;
              });
            }
          },
          child: Text(widget.confirmLabel),
        ),
      ],
    );
  }
}
