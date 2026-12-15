import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/screens/legacy_stock_opening_screen.dart';
import 'package:nasqo_pro_erp/services/legacy_stock_opening.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';

const _dateError = 'Opening date must not precede the most recent document';
const _dateGuidance = 'اختر تاريخ جرد يوافق تاريخ آخر مستند أو يليه.';

class _Opening extends LegacyStockOpening {
  _Opening() : super(LocalDatabase.instance);

  String reason = _dateError;
  final single = <Map<String, dynamic>>[];
  final batches = <List<Map<String, dynamic>>>[];

  @override
  Future<Map<String, dynamic>> load() async => {
    'sourceSha': 'synthetic',
    'timeZone': 'Asia/Aden',
    'products': [
      {'id': 'p', 'name': 'صنف تجريبي', 'unit': 'كجم', 'currencyCode': 'ريال', 'avgCost': 10},
    ],
    'warehouses': [
      {'id': 'w', 'name': 'مخزن تجريبي'},
    ],
    'accounts': [
      {'id': 'stock', 'name': 'أصل تجريبي'},
      {'id': 'equity', 'name': 'حساب تجريبي'},
    ],
    'openings': [],
    'quantityApprovals': [],
    'unresolvedTransfers': [],
  };

  @override
  Future<String> approve(String workspace, Map<String, dynamic> input, {String? expectedSourceSha}) async {
    single.add(input);
    throw StateError(reason);
  }

  @override
  Future<List<String>> approveBatch(String workspace, List<Map<String, dynamic>> inputs, {String? expectedSourceSha}) async {
    batches.add(inputs);
    throw StateError(reason);
  }
}

Future<_Opening> _start(WidgetTester tester) async {
  await tester.binding.setSurfaceSize(const Size(460, 1800));
  addTearDown(() => tester.binding.setSurfaceSize(null));
  final service = _Opening();
  await tester.pumpWidget(MaterialApp(home: LegacyStockOpeningScreen(
    initialWarehouseId: 'w', initialProductId: 'p', service: service,
  )));
  await tester.pumpAndSettle();
  expect(find.text('صنف تجريبي'), findsOneWidget);
  return service;
}

Future<void> _tap(WidgetTester tester, String label) async {
  await tester.tap(find.text(label).last);
  await tester.pumpAndSettle();
}

Future<void> _type(WidgetTester tester, String label, String text) async {
  final field = find.byWidgetPredicate((w) => w is TextField && w.decoration?.labelText == label);
  await tester.enterText(field.last, text);
  await tester.pumpAndSettle();
}

Future<void> _accounts(WidgetTester tester, {bool batch = false}) async {
  await _tap(tester, 'حساب أصل المخزون');
  await _tap(tester, 'أصل تجريبي');
  await _tap(tester, batch ? 'الحساب المقابل' : 'الحساب المقابل للتسوية الافتتاحية');
  await _tap(tester, 'حساب تجريبي');
  await _type(tester, 'مرجع محضر الجرد والتقييم', 'QA 42');
}

Future<void> _draft(WidgetTester tester, String quantity, String cost) async {
  await _type(tester, 'الكمية الفعلية بالوحدة الأساسية', quantity);
  await _type(tester, 'إجمالي تكلفة الكمية بالريال', cost);
  await _tap(tester, 'تحققت من الجرد والتكلفة والحسابات، ولن أكرر قيمة مثبتة سابقًا.');
}

void main() {
  testWidgets('raw grouped, exponent and lossy input cannot preview or confirm an opening', (tester) async {
    final service = await _start(tester);
    await _accounts(tester);
    for (final input in [
      ('١٬٢٣', '100'), ('1', '١٬٢٣'), ('1e2', '100'), ('1', '1e2'),
      ('1.000000001', '10'), ('1.025', '1.001'), ('1', '1.00000000000000001'),
    ]) {
      await _draft(tester, input.$1, input.$2);
      expect(find.textContaining('متوسط التكلفة:'), findsNothing, reason: input.toString());
      await _tap(tester, 'اعتماد المخزون');
      expect(find.byType(AlertDialog), findsNothing);
      expect(find.textContaining('أدخل كمية'), findsOneWidget);
      expect(service.single, isEmpty);
    }
    expect(tester.takeException(), isNull);
  });

  testWidgets('single approval retains valid Arabic amounts and suppresses unknown mixed diagnostics', (tester) async {
    final service = await _start(tester);
    await _accounts(tester);
    await _draft(tester, '١٫٠٢٥', '١٬٢٣٤٫٥٦');
    expect(find.textContaining('متوسط التكلفة:'), findsOneWidget);
    await _tap(tester, 'اعتماد المخزون');
    expect(service.single, isEmpty);
    await _tap(tester, 'اعتماد');
    expect(service.single.single['quantity'], 1.025);
    expect(service.single.single['totalValue'], 1234.56);
    expect(service.single.single['evidence'], 'QA 42');
    expect(find.textContaining(_dateGuidance), findsOneWidget);
    expect(find.textContaining(_dateError), findsNothing);
    expect(find.text('١٬٢٣٤٫٥٦'), findsOneWidget);
    service.reason = 'تعذر الجرد: UNIQUE constraint failed: PRIVATE_SENTINEL';
    await _tap(tester, 'اعتماد المخزون');
    await _tap(tester, 'اعتماد');
    expect(service.single, hasLength(2));
    expect(find.textContaining('PRIVATE_SENTINEL'), findsNothing);
    expect(find.textContaining('قبل إعادة المحاولة'), findsOneWidget);
    expect(find.byType(SnackBar), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('batch validates pasted operands, then localizes rejection without losing the draft', (tester) async {
    final service = await _start(tester);
    await _tap(tester, 'اعتماد جرد جماعي');
    await _tap(tester, 'لصق جرد فعلي');
    final input = find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextField));
    for (final text in ['p\t١٬٢٣\t100', 'p\t1\t1e2']) {
      await tester.enterText(input, text);
      await _tap(tester, 'إضافة إلى المسودة');
      expect(find.textContaining('الكمية أو إجمالي التكلفة غير صالح'), findsOneWidget);
      expect(service.batches, isEmpty);
    }
    await tester.enterText(input, 'p\t١٫٠٢٥\t١٬٢٣٤٫٥٦');
    await _tap(tester, 'إضافة إلى المسودة');
    await _tap(tester, 'مراجعة واعتماد الأرصدة المحددة');
    await _accounts(tester, batch: true);
    await _tap(tester, 'طابقت الكميات والتكاليف فعليًا ولن أكرر قيمة مثبتة سابقًا.');
    await _tap(tester, 'متابعة التأكيد النهائي');
    expect(service.batches, isEmpty);
    await _tap(tester, 'اعتماد');
    expect(service.batches.single.single['quantity'], 1.025);
    expect(service.batches.single.single['totalValue'], 1234.56);
    expect(find.textContaining(_dateGuidance), findsOneWidget);
    expect(find.textContaining(_dateError), findsNothing);
    expect(find.textContaining('القيمة: 1234.56'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
