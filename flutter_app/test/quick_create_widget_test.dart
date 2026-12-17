import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/screens/invoice_form_sheet.dart';
import 'package:nasqo_pro_erp/state/erp_controller.dart';

void main() {
  testWidgets(
      'InvoiceFormSheet exposes 48x48dp quick-create triggers, preserves parent draft, and creates master-only records',
      (tester) async {
    final controller = ErpController(autoInitDb: false, demoData: true);
    addTearDown(controller.dispose);

    final initialLedgerCount = controller.ledger.length;
    final initialJournalCount = controller.journalLines.length;
    final initialAccountsCount = controller.accounts.length;
    final initialWarehousesCount = controller.warehouses.length;
    final initialInventoryCount = controller.inventory.length;

    await tester.pumpWidget(
      MaterialApp(
        home: Directionality(
          textDirection: TextDirection.rtl,
          child: Scaffold(
            body: InvoiceFormSheet(controller: controller),
          ),
        ),
      ),
    );

    // 1. Verify minimum 48x48dp touch targets for all quick-create buttons.
    for (final key in const [
      Key('native_qc_customer_btn'),
      Key('native_qc_warehouse_btn'),
      Key('native_qc_item_btn'),
    ]) {
      final size = tester.getSize(find.byKey(key));
      expect(size.width, greaterThanOrEqualTo(48));
      expect(size.height, greaterThanOrEqualTo(48));
    }

    // Toggle VAT off as parent draft state that must survive quick-create dialogs.
    await tester.tap(find.text('ضريبة القيمة المضافة 15%'));
    await tester.pumpAndSettle();

    // 2. Quick-create Customer Account
    await tester.tap(find.byKey(const Key('native_qc_customer_btn')));
    await tester.pumpAndSettle();
    expect(find.text('إضافة عميل سريع'), findsOneWidget);
    await tester.enterText(
      find.widgetWithText(TextField, 'اسم العميل *'),
      'عميل اختبار فوري',
    );
    await tester.tap(find.text('حفظ واختيار'));
    await tester.pumpAndSettle();

    expect(controller.accounts.length, initialAccountsCount + 1);
    expect(controller.accounts.first.name, 'عميل اختبار فوري');
    expect(controller.accounts.first.openingBalance, 0);

    // 3. Quick-create Warehouse
    await tester.tap(find.byKey(const Key('native_qc_warehouse_btn')));
    await tester.pumpAndSettle();
    expect(find.text('إضافة مخزن سريع'), findsOneWidget);
    await tester.enterText(
      find.widgetWithText(TextField, 'اسم المخزن *'),
      'مستودع شمال',
    );
    await tester.tap(find.text('حفظ واختيار'));
    await tester.pumpAndSettle();

    expect(controller.warehouses.length, initialWarehousesCount + 1);
    expect(controller.warehouses.last.name, 'مستودع شمال');

    // 4. Quick-create Master-Only Catalog Item (quantity = 0, avgCost = 0)
    await tester.tap(find.byKey(const Key('native_qc_item_btn')));
    await tester.pumpAndSettle();
    expect(find.text('إضافة بطاقة صنف سريعة'), findsOneWidget);
    await tester.enterText(
      find.widgetWithText(TextField, 'اسم الصنف *'),
      'صنف كتالوج فوري',
    );
    await tester.enterText(
      find.widgetWithText(TextField, 'الباركود (اختياري)'),
      '00998811',
    );
    await tester.tap(find.text('حفظ الصنف وإضافته'));
    await tester.pumpAndSettle();

    expect(controller.inventory.length, initialInventoryCount + 1);
    final createdItem = controller.inventory.first;
    expect(createdItem.name, 'صنف كتالوج فوري');
    expect(createdItem.sku, '00998811');
    expect(createdItem.quantity, 0);
    expect(createdItem.avgCost, 0);

    // 5. Parent financial ledger and journal must be untouched by master-only quick-creates
    expect(controller.ledger.length, initialLedgerCount);
    expect(controller.journalLines.length, initialJournalCount);
    // Parent VAT checkbox stayed unchecked
    expect(find.textContaining('الضريبة (15%)'), findsNothing);
  });

  test('ErpController rejects duplicate quick-created accounts, warehouses, and barcodes', () {
    final controller = ErpController(autoInitDb: false);
    addTearDown(controller.dispose);

    controller.addCustomer(name: 'شركة النجم');
    expect(() => controller.addCustomer(name: 'شركة النجم'), throwsArgumentError);

    controller.quickCreateWarehouse(name: 'مستودع 1');
    expect(() => controller.quickCreateWarehouse(name: 'مستودع 1'), throwsArgumentError);

    controller.quickCreateInventoryItem(name: 'صنف 1', sku: '001122');
    expect(
      () => controller.quickCreateInventoryItem(name: 'صنف 1', sku: '009999'),
      throwsArgumentError,
    );
    expect(
      () => controller.quickCreateInventoryItem(name: 'صنف آخر', sku: '001122'),
      throwsArgumentError,
    );
  });
}
