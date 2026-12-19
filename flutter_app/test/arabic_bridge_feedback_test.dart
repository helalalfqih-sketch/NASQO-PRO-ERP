import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/hybrid_read_only_protocol.dart';

void main() {
  test('bridge protects native diagnostics and retains fiscal feedback', () async {
    for (final text in [
      'Catalog changes require a local-only workspace',
      'Workspace mismatch',
      'Invalid settings',
      'Missing baseline',
      'Unsupported posting currency',
      'Document number already exists',
      'Journal is not balanced across distinct accounts',
      'Missing account or currency mismatch',
      'Stock item missing',
      'Warehouse identity mismatch',
      'Free invoice total mismatch',
      'Invalid report filters',
      'Invalid recovery key length',
      'Sign in required',
      'SQLiteException: sentinel',
      'تعذّر الحفظ: SQLITE_BUSY sentinel',
      'فترة مالية مغلقة حتى 2026-12-12',
    ]) {
      final endpoint = HybridReadOnlyProtocol(
        readSnapshot: () async => {},
        saveErpRecords: (_, __, ___) async => throw StateError(text),
      );
      final reply = jsonDecode(await endpoint.handle(jsonEncode({
        'protocolVersion': '1.0.0',
        'kind': 'request',
        'requestId': 'test-feedback',
        'idempotencyKey': 'test-feedback-id',
        'action': 'saveErpRecords',
        'payload': {'workspaceId': 'local-erp-workspace', 'changes': []},
      })));
      expect(reply['ok'], false);
      expect(reply['error']['code'], 'VALIDATION_ERROR');
      expect(reply['error']['retryable'], false);
      final message = reply['error']['message'] as String;
      expect(message, matches(RegExp('[ء-ي]')));
      expect(message, isNot(contains('sentinel')));
      expect(message, isNot(matches(RegExp(r'\b(Error|Exception|SQLITE|Invalid|Missing)\b'))));
      if (text.startsWith('فترة')) expect(message, text);
      if (text == 'Catalog changes require a local-only workspace') {
        expect(message, 'تعذّر الحفظ. تعديل السجلات متاح في مساحة عمل محلية فقط.');
      }
      if (text == 'Workspace mismatch') expect(message, contains('مساحة العمل'));
      if (text == 'Unsupported posting currency') expect(message, contains('عملة الترحيل'));
      if (text == 'Document number already exists') expect(message, contains('رقم المستند'));
      if (text == 'Journal is not balanced across distinct accounts') {
        expect(message, contains('غير متزن'));
      }
      if (text == 'Invalid recovery key length') expect(message, contains('مفتاح الاسترداد'));
    }
  });
}
