import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/hybrid_read_only_protocol.dart';
import 'package:nasqo_pro_erp/services/local_schema_integrity.dart';
import 'package:sqflite/sqflite.dart';

Map<String, dynamic> _req(String action, [Map<String, dynamic>? payload]) => {
  'protocolVersion': '1.0.0',
  'kind': 'request',
  'requestId': 'zc360-1',
  'action': action,
  'payload': payload ?? <String, dynamic>{},
};

Map<String, dynamic> _sampleSnapshot() => {
  'workspaceId': 'local-erp-workspace',
  'workspace': null,
  'currencies': [
    {'code': 'YER', 'name': 'ريال'},
  ],
  'accountGroups': <dynamic>[],
  'accounts': <dynamic>[],
  'cashboxes': [
    {'id': 1, 'name': 'الصندوق الرئيسي', 'currencyCode': 'ريال', 'isActive': true},
  ],
  'ledger': [
    {
      'id': 'led_1',
      'kind': 'voucher',
      'payment': 'cash',
      'direction': 'credit',
      'amount': 125,
      'currency': 'ريال',
      'entryDate': '2026-12-01',
      'cashboxId': 1,
      'postingStatus': 'posted',
      'localCashboxPosting': true,
    },
  ],
  'warehouses': [
    {'id': 'w1', 'name': 'المخزن الرئيسي'},
  ],
  'inventory': <dynamic>[],
  'capabilities': {'offlineReady': true, 'readOnlyFinancial': false},
};

class _IndexSpyExecutor implements DatabaseExecutor {
  final List<String> executedSql = <String>[];

  @override
  Future<void> execute(String sql, [List<Object?>? arguments]) async {
    executedSql.add(sql);
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

void main() {
  test('getHomeDashboardInput honors omitSnapshot while computing committed cash', () async {
    final protocol = HybridReadOnlyProtocol(readSnapshot: () async => _sampleSnapshot());
    final res = jsonDecode(
      await protocol.handle(
        jsonEncode(
          _req('getHomeDashboardInput', {
            'workspaceId': 'local-erp-workspace',
            'options': {'currency': 'ريال'},
            'omitSnapshot': true,
          }),
        ),
      ),
    ) as Map<String, dynamic>;

    expect(res['ok'], isTrue);
    final data = res['data'] as Map<String, dynamic>;
    expect(data.containsKey('snapshot'), isFalse);
    expect((data['cash'] as Map<String, dynamic>)['cashboxes'][0]['netBalance'], 125);
  });

  test('UI telemetry actions fast-acknowledge without reading SQLite snapshot', () async {
    var reads = 0;
    final protocol = HybridReadOnlyProtocol(
      readSnapshot: () async {
        reads++;
        return _sampleSnapshot();
      },
    );

    for (final action in [
      'navigate',
      'changeCurrency',
      'openInvoice',
      'openVoucher',
      'openAccountStatement',
      'showMessage',
    ]) {
      final res = jsonDecode(await protocol.handle(jsonEncode(_req(action, {'screen': 'home'}))))
          as Map<String, dynamic>;
      expect(res['ok'], isTrue);
      expect((res['data'] as Map<String, dynamic>)['acknowledged'], isTrue);
    }
    expect(reads, 0);
  });

  test('installPerformanceIndexes emits all 8 required CREATE INDEX statements', () async {
    final spy = _IndexSpyExecutor();
    await LocalSchemaIntegrity.installPerformanceIndexes(spy);
    expect(spy.executedSql.length, 8);
    expect(
      spy.executedSql.any((s) => s.contains('CREATE INDEX IF NOT EXISTS journal_lines_journal')),
      isTrue,
    );
    expect(
      spy.executedSql.any((s) => s.contains('CREATE INDEX IF NOT EXISTS stock_posting_document')),
      isTrue,
    );
    expect(
      spy.executedSql.any((s) => s.contains('CREATE INDEX IF NOT EXISTS accounts_category_name')),
      isTrue,
    );
  });
}
