import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/screens/legacy_stock_feedback.dart';

void main() {
  test('stock validation keeps actionable Arabic reasons and fiscal dates', () {
    const fiscal = 'لا يمكن الترحيل أو التسجيل في فترة مالية مغلقة (الفترة مغلقة حتى 2026-12-12، وتاريخ المستند 2026-12-11).';
    for (final reason in [
      fiscal,
      'تغيرت الكميات أو حالة الاعتماد؛ أعد المراجعة.',
      'اعتمد تكلفة الكمية المثبتة دون تغييرها؛ يلزم مسار مستقل لتعديل الكمية.',
    ]) {
      expect(stockApprovalFeedback(StateError(reason)), reason);
    }
    for (final diagnostic in [
      'Imported workspace required',
      'This product and warehouse have already been counted',
      'Imported product or warehouse missing',
      'Only unverified base-currency imported stock can be approved',
      'Opening date must not precede the most recent document',
      'Source stock already contains operational history',
      'Warehouse stock identity already exists',
      'Operation identity reused with different content',
      'Select the inventory account used for the pending purchases',
    ]) {
      final message = stockApprovalFeedback(StateError(diagnostic), rejection: 'رُفضت الدفعة');
      expect(message, startsWith('رُفضت الدفعة'));
      expect(message, isNot(matches(RegExp('[a-zA-Z]'))));
    }
    for (final diagnostic in [
      'PRIVATE_SENTINEL', 'تغيرت الكميات؛ أعد المراجعة. token=PRIVATE_SENTINEL',
      'تعذر الحفظ: SQLiteException: PRIVATE_SENTINEL', '$fiscal PRIVATE_SENTINEL',
    ]) {
      final message = stockApprovalFeedback(StateError(diagnostic));
      expect(message, contains('قبل إعادة المحاولة'));
      expect(message, isNot(contains('PRIVATE_SENTINEL')));
    }
  });
}
