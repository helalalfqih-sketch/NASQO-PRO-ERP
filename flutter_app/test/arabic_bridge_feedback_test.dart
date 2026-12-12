import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/hybrid_read_only_protocol.dart';

void main() {
  test('bridge protects native diagnostics and retains fiscal feedback', () async {
    for (final text in [
      'Workspace mismatch',
      'Invalid settings',
      'Missing baseline',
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
      if (text.startsWith('فترة')) expect(message, text);
      if (text == 'Workspace mismatch') expect(message, contains('مساحة العمل'));
    }
  });
}
