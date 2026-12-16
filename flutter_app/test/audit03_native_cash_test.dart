import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/hybrid_read_only_protocol.dart';

void main() {
  Map<String, dynamic> voucher(Object value, {bool incoming = true, bool linked = true}) => {
    'entryDate': '2026-11-01', 'kind': 'voucher', 'payment': 'cash',
    'direction': incoming ? 'credit' : 'debit', 'postingStatus': 'posted',
    'amount': value, 'currency': 'ريال', 'importedRegister': true,
    if (linked) 'cashboxId': 1,
  };

  Future<Map<String, dynamic>> read(List<Map<String, dynamic>> entries, {bool home = false}) async {
    final snapshot = <String, dynamic>{
      'cashboxes': [{'id': 1, 'name': 'Box', 'currencyCode': 'ريال'}],
      'currencies': [{'name': 'ريال'}], 'warehouses': [], 'ledger': entries,
    };
    final before = jsonEncode(snapshot);
    final handler = HybridReadOnlyProtocol(readSnapshot: () async => snapshot);
    final reply = jsonDecode(await handler.handle(jsonEncode({
      'protocolVersion': HybridReadOnlyProtocol.version, 'kind': 'request',
      'requestId': 'cash-report', 'action': home ? 'getHomeDashboardInput' : 'getCashboxesReport',
      'payload': {
        'workspaceId': 'local-erp-workspace',
        'options': {
          'currency': 'ريال', 'fromDate': '2026-01-01', 'toDate': '2026-11-30',
          if (home) 'warehouseId': '', if (home) 'branchId': 'main',
        },
      },
    }))) as Map<String, dynamic>;
    expect(jsonEncode(snapshot), before);
    expect(reply['requestId'], 'cash-report');
    return reply;
  }

  for (final home in [false, true]) {
    test('ACC-002 hybrid linked cash keeps all minor units, home=$home', () async {
      final reply = await read([
        voucher(45035996273704.5),
        for (var i = 0; i < 4; i++) voucher(0.01),
        voucher(45035996273704.5, incoming: false),
      ], home: home);
      expect(reply['ok'], true);
      final report = home ? reply['data']['cash'] : reply['data'];
      final box = report['cashboxes'][0];
      expect(box['totalIn'], 45035996273704.54);
      expect(box['totalOut'], 45035996273704.5);
      expect(box['netBalance'], 0.04);
      expect(report['reconciliation']['linkedCashboxesNet'], 0.04);
      expect(report['reconciliation']['totalCashNet'], 0.04);
    });
  }

  test('ACC-002 unlinked and linked historical cash stay exact through reconciliation', () async {
    final reply = await read([
      voucher(45035996273704.5, linked: false),
      for (var i = 0; i < 4; i++) voucher(0.01, linked: false),
      voucher(45035996273704.5, incoming: false, linked: false),
      voucher('١٬٢٣٤٫٥٦'),
    ]);
    expect(reply['ok'], true);
    final totals = reply['data']['reconciliation'];
    expect(totals['unlinkedCashIn'], 45035996273704.54);
    expect(totals['unlinkedCashNet'], 0.04);
    expect(totals['linkedCashboxesNet'], 1234.56);
    expect(totals['totalCashNet'], 1234.6);
  });

  for (final values in [
    <Object>[90071992547409.9, 0.01], <Object>['1,23'], <Object>['١٬٢٣'],
  ]) {
    test('ACC-001/002 invalid or unrepresentable hybrid cash $values never becomes a balance', () async {
      final reply = await read([for (final value in values) voucher(value)]);
      expect(reply['ok'], false);
      expect(reply['error']['code'], 'SERVICE_UNAVAILABLE');
      expect(reply.containsKey('data'), false);
    });
  }
}
