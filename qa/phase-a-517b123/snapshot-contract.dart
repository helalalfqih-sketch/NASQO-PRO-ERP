import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/hybrid_read_only_protocol.dart';
import 'package:nasqo_pro_erp/models/erp_models.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';

void main() {
  test('snapshot sends raw history factors, not a rounded derived native amount', () async {
    const historical = {'id': 'qa-history', 'accountId': 'qa-account',
      'amount': 1.01, 'exchangeRate': 0.1234567890123456};
    var reads = 0;
    final endpoint = HybridReadOnlyProtocol(readSnapshot: () async {
      reads++;
      return {'workspaceId': 'local-erp-workspace', 'currencies': [], 'accountGroups': [],
        'accounts': [], 'cashboxes': [], 'ledger': [historical], 'warehouses': [], 'inventory': []};
    });
    final response = jsonDecode(await endpoint.handle(jsonEncode({
      'protocolVersion': '1.0.0', 'kind': 'request', 'requestId': 'qa-report-read',
      'action': 'getSnapshot', 'payload': {'workspaceId': 'local-erp-workspace'},
    }))) as Map<String,dynamic>;
    expect(response['ok'], true);
    expect(response['requestId'], 'qa-report-read');
    expect(response['action'], 'getSnapshot');
    expect(reads, 1);
    final data = response['data'] as Map<String,dynamic>;
    expect(data.keys.toSet(), {'workspaceId','currencies','accountGroups','accounts',
      'cashboxes','ledger','warehouses','inventory'});
    final item = (data['ledger'] as List).single as Map<String,dynamic>;
    expect(item, historical);
    const account = AccountRecord(id:'qa-account',name:'Synthetic',category:AccountCategory.sales);
    final model = LedgerEntryRecord(
      id:item['id'], accountId:account.id, accountName:account.name,
      kind:LedgerKind.invoice, typeLabel:'QA', payment:PaymentMethod.credit,
      direction:EntryDirection.debit, amount:item['amount'], exchangeRate:item['exchangeRate'],
      entryNumber:1, entryDate:'2026-11-01',
    );
    expect(AccountingEngine.computeIncomeStatement([account],[model]).netSalesExact.toExactString(),
      '0.124691356902469056');
  });
}
