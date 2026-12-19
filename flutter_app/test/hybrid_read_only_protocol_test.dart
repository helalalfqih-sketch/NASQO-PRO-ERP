import 'dart:async';
import 'dart:convert';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/hybrid_read_only_protocol.dart';

Map<String, dynamic> request(String action, {Map<String, dynamic>? payload}) => {
  'protocolVersion': '1.0.0',
  'kind': 'request',
  'requestId': 'test-1',
  'action': action,
  'payload': payload ?? <String, dynamic>{},
};

Map<String, dynamic> emptySnapshot() => {
  'workspaceId': 'local-erp-workspace',
  'workspace': null,
  'currencies': <dynamic>[],
  'accountGroups': <dynamic>[],
  'accounts': <dynamic>[],
  'cashboxes': <dynamic>[],
  'ledger': <dynamic>[],
  'warehouses': <dynamic>[],
  'inventory': <dynamic>[],
  'capabilities': {'offlineReady': true, 'readOnlyFinancial': true},
};

void main() {
  test('home reads one snapshot, matches committed cash and rejects foreign or invalid scope', () async {
    var reads=0;
    final data={...emptySnapshot(), 'currencies':[{'code':'YER','name':'ريال'}], 'warehouses':[{'id':'w1','name':'QA'}],
      'cashboxes':[{'id':1,'name':'QA cash','currencyCode':'ريال','isActive':true}],
      'ledger':[
        for(final status in ['posted','draft','historical_unposted']) {'id':status,'kind':'voucher','payment':'cash','direction':'credit','amount':80,'currency':'ريال','entryDate':'2026-11-28','cashboxId':1,'postingStatus':status,'localCashboxPosting':true}
      ]};
    final endpoint=HybridReadOnlyProtocol(readSnapshot:() async {reads++;return data;});
    final scope={'currency':'ريال','warehouseId':'w1','branchId':'main','fromDate':'2026-01-01','toDate':'2026-11-28'};
    Future<Map<String,dynamic>> call(Map<String,dynamic> options,{String workspace='local-erp-workspace'}) async =>
      jsonDecode(await endpoint.handle(jsonEncode(request('getHomeDashboardInput',payload:{'workspaceId':workspace,'options':options}))));
    final result=await call(scope);
    expect(result['ok'],true);expect(reads,1);
    expect(result['data']['cash']['cashboxes'][0]['netBalance'],80);
    expect(result['data']['snapshot']['ledger'].length,3);
    expect((await call(scope,workspace:'foreign'))['ok'],false);expect(reads,1);
    for(final invalid in [{'currency':'الكل'},{'currency':'missing'},{'warehouseId':'missing'},{'fromDate':'2026-02-30'},{'fromDate':'2026-12-01'},{'role':'manager'}]) {
      expect((await call({...scope,...invalid}))['ok'],false);
    }
    data['backupReview']=true;expect((await call(scope))['ok'],false);
  });

  test('large valid batches reach handlers; oversized controls retain request correlation',()async{
    var calls=0;
    final endpoint=HybridReadOnlyProtocol(readSnapshot:()async=>emptySnapshot(),
      manageCatalog:(action,key,p)async{calls++;return {'count':(p['items'] as List).length};},
      saveErpRecords:(w,key,rows)async{calls++;return {'count':rows.length};});
    Future<Map<String,dynamic>> invoke(String action,Map<String,dynamic> payload)async=>jsonDecode(await endpoint.handle(jsonEncode({
      ...request(action,payload:payload),'idempotencyKey':'large-test-operation',
    }))) as Map<String,dynamic>;
    final rows=List.generate(10000,(i)=>{'name':'Synthetic card $i','unit':'حبة','sku':'000$i','sellingPrice':25});
    final imported=await invoke('importInventoryItems',{'workspaceId':'local-erp-workspace','items':rows,'mode':'insert-only'});
    expect(imported['ok'],true);expect(imported['data']['count'],10000);
    final erp=await invoke('saveErpRecords',{'workspaceId':'local-erp-workspace','changes':[{'note':'x'*40000}]});
    expect(erp['ok'],true);
    final oversized=await invoke('getSnapshot',{'note':'x'*40000});
    expect(oversized['ok'],false);expect(oversized['requestId'],'test-1');expect(oversized['action'],'getSnapshot');
    expect(calls,2);
    final hardLimit=jsonDecode(await endpoint.handle('x'*(HybridReadOnlyProtocol.maxBulkRequestLength+1)));
    expect(hardLimit['ok'],false);expect(calls,2);
  });
  test('native cloud bridge restricts identity, Drive actions and local tools',()async{
    final called=<String>[];
    final endpoint=HybridReadOnlyProtocol(readSnapshot:()async=>emptySnapshot(),
      cloudAction:(action,operation,args)async{
        called.add('$action:$operation');
        return {'configured':true,'connected':false,'signedIn':false};
      },
      localToolsAction:(operation)async=>{'review':operation=='status','imported':true});
    Future<Map<String,dynamic>> invoke(String action,Map<String,dynamic> p)async=>
      jsonDecode(await endpoint.handle(jsonEncode(request(action,payload:p)))) as Map<String,dynamic>;
    expect((await invoke('cloudIdentityAction',{'operation':'status'}))['ok'],true);
    expect((await invoke('googleDriveAction',{'operation':'connect','args':{'chooseAccount':true}}))['ok'],true);
    expect((await invoke('googleDriveAction',{'operation':'deleteFilePermanently'}))['ok'],false);
    expect((await invoke('googleDriveAction',{'operation':'connect','args':{'accessToken':'never accepted'}}))['ok'],false);
    expect((await invoke('cloudIdentityAction',{'operation':'signIn','args':{'url':'https://example.invalid'}}))['ok'],false);
    expect((await invoke('googleDriveAction',{'operation':'status','args':[] }))['ok'],false);
    expect(called,['cloudIdentityAction:status','googleDriveAction:connect']);
    expect((await invoke('localToolsAction',{'workspaceId':'other','operation':'status'}))['ok'],false);
    expect((await invoke('localToolsAction',{'workspaceId':'local-erp-workspace','operation':'status'}))['data']['review'],true);
  });

  test('native print and share commands reject HTML, arbitrary URLs and foreign workspace',()async{
    var prints=0,shares=0;
    final endpoint=HybridReadOnlyProtocol(readSnapshot:()async=>emptySnapshot(),
      printCurrentPage:(title)async{prints++;return true;},
      shareText:(p)async{shares++;return {'opened':true,'targeted':false};});
    Future<Map<String,dynamic>> invoke(String action,Map<String,dynamic> payload)async=>
      jsonDecode(await endpoint.handle(jsonEncode(request(action,payload:payload)))) as Map<String,dynamic>;
    expect((await invoke('printDocument',{'title':'Report','kind':'report','htmlSnapshot':'<script>'}))['ok'],false);
    expect((await invoke('shareText',{'workspaceId':'other','title':'Report','text':'x'}))['ok'],false);
    expect((await invoke('shareText',{'workspaceId':'local-erp-workspace','title':'Report','text':'x','phone':'https://example.test'}))['ok'],false);
    expect(prints,0);expect(shares,0);
    expect((await invoke('printDocument',{'title':'Report','kind':'report'}))['data']['opened'],true);
    expect((await invoke('shareText',{'workspaceId':'local-erp-workspace','title':'Report','text':'Synthetic'}))['data']['opened'],true);
    expect(prints,1);expect(shares,1);
  });

  test('native print declines and platform failures are never acknowledged as opened', () async {
    for (final action in ['printDocument', 'exportPdf']) {
      for (final throwsOnOpen in [false, true]) {
        var opens = 0, reads = 0;
        final endpoint = HybridReadOnlyProtocol(
          readSnapshot: () async { reads++; return emptySnapshot(); },
          printCurrentPage: (_) async {
            opens++;
            if (throwsOnOpen) throw StateError('platform details');
            return false;
          },
        );
        final result = jsonDecode(await endpoint.handle(jsonEncode(
          request(action, payload: {'title': 'Report', 'kind': 'report'}),
        ))) as Map<String, dynamic>;
        expect(result['ok'], false);
        expect(result['requestId'], 'test-1');
        expect(result['action'], action);
        expect(result['error']['code'], 'SERVICE_UNAVAILABLE');
        expect(result['error']['message'], 'تعذر فتح معاينة طباعة Android.');
        expect(result['data'], isNull);
        expect(opens, 1);
        expect(reads, 0);
      }
    }
  });

  test('document handoff errors are distinct from input validation and cancellation', () async {
    final endpoint = HybridReadOnlyProtocol(
      readSnapshot: () async => emptySnapshot(),
      documentOutput: (action, payload) async {
        if (action != 'finishDocumentExport') throw ArgumentError('invalid fixture');
        if (payload['exportId'] == 'fail') {
          throw PlatformException(code: 'DOCUMENT_OUTPUT_FAILED', message: 'private fixture detail');
        }
        return {'completed': false, 'mode': 'share'};
      },
    );
    Future<Map<String, dynamic>> invoke(String action, String id) async =>
        jsonDecode(await endpoint.handle(jsonEncode(request(action, payload: {
          'workspaceId': 'local-erp-workspace', 'exportId': id,
        })))) as Map<String, dynamic>;

    final failure = await invoke('finishDocumentExport', 'fail');
    expect(failure['ok'], false);
    expect(failure['error']['code'], 'SERVICE_UNAVAILABLE');
    expect(failure['error']['message'], 'تعذر فتح الطباعة أو المشاركة على الهاتف.');
    expect(jsonEncode(failure), isNot(contains('private fixture detail')));
    final invalid = await invoke('appendDocumentExport', 'invalid');
    expect(invalid['ok'], false);
    expect(invalid['error']['code'], 'VALIDATION_ERROR');
    final cancelled = await invoke('finishDocumentExport', 'cancel');
    expect(cancelled['ok'], true);
    expect(cancelled['data']['completed'], false);
  });

  test('stock reconciliation opens only scoped local product and warehouse references',()async{
    String? warehouse,product;
    var calls=0;
    final endpoint=HybridReadOnlyProtocol(readSnapshot:()async=>emptySnapshot(),
      openStockReconciliation:(w,p)async{warehouse=w;product=p;calls++;return true;});
    Future<Map<String,dynamic>> invoke(Map<String,dynamic> payload)async=>
      jsonDecode(await endpoint.handle(jsonEncode(request('openStockReconciliation',payload:payload)))) as Map<String,dynamic>;
    expect((await invoke({'workspaceId':'other'}))['ok'],false);
    expect((await invoke({'workspaceId':'local-erp-workspace','productId':7}))['ok'],false);
    expect(calls,0);
    final result=await invoke({'workspaceId':'local-erp-workspace','warehouseId':'legacy-wh-1','productId':'legacy-prod-2'});
    expect(result['data']['changed'],true);
    expect(warehouse,'legacy-wh-1');expect(product,'legacy-prod-2');
  });

  test('native restore action accepts only workspace, no SQL or base64',()async{
    var picked=0,settings=0;
    final endpoint=HybridReadOnlyProtocol(readSnapshot:()async=>emptySnapshot(),
      pickBackup:()async{picked++;return {'nativeRestored':true,'restoreMode':'operational'};},
      openInvoiceRoles:()async{settings++;});
    Future<Map<String,dynamic>> invoke(String action,Map<String,dynamic> payload)async=>
      jsonDecode(await endpoint.handle(jsonEncode(request(action,payload:payload)))) as Map<String,dynamic>;
    expect((await invoke('restoreLocalBackup',{'workspaceId':'other'}))['ok'],false);
    expect((await invoke('restoreLocalBackup',{'workspaceId':'local-erp-workspace','base64Content':'x'}))['ok'],false);
    expect(picked,0);
    final response=await invoke('restoreLocalBackup',{'workspaceId':'local-erp-workspace'});
    expect(response['ok'],true);
    expect(response['data']['restoreMode'],'operational');
    expect(picked,1);
    expect((await invoke('openInvoiceRoles',{'workspaceId':'local-erp-workspace'}))['ok'],true);
    expect(settings,1);
  });

  test('restoreStatus tracks active single-flight restore and exact completion receipt', () async {
    final gate = Completer<Map<String, dynamic>?>();
    var calls = 0;
    final endpoint = HybridReadOnlyProtocol(
      readSnapshot: () async => emptySnapshot(),
      pickBackup: () async {
        calls++;
        if (calls == 1) return gate.future;
        return const {'cancelled': true};
      },
    );
    Future<Map<String, dynamic>> send(String reqId, String action, Map<String, dynamic> payload) async =>
      jsonDecode(await endpoint.handle(jsonEncode({
        'protocolVersion': '1.0.0',
        'kind': 'request',
        'requestId': reqId,
        'action': action,
        'payload': payload,
      }))) as Map<String, dynamic>;

    final firstFuture = send('req-restore-1', 'restoreLocalBackup', {'workspaceId': 'local-erp-workspace'});
    await Future<void>.delayed(Duration.zero);

    final activeStatus = await send('req-status-1', 'localToolsAction', {
      'workspaceId': 'local-erp-workspace',
      'operation': 'restoreStatus',
      'requestId': 'req-restore-1',
    });
    expect(activeStatus['ok'], isTrue);
    expect(activeStatus['data']['state'], 'in_progress');
    expect(activeStatus['data']['busy'], isTrue);
    expect(activeStatus['data']['trackedRequestId'], 'req-restore-1');

    final concurrent = await send('req-restore-2', 'restoreLocalBackup', {'workspaceId': 'local-erp-workspace'});
    expect(concurrent['ok'], isFalse);
    expect(concurrent['error']['code'], 'DUPLICATE_REQUEST');
    expect(calls, 1);

    gate.complete(const {'nativeRestored': true, 'restoreMode': 'operational'});
    final firstResp = await firstFuture;
    expect(firstResp['ok'], isTrue);
    expect(firstResp['data']['nativeRestored'], isTrue);

    final completedStatus = await send('req-status-2', 'localToolsAction', {
      'workspaceId': 'local-erp-workspace',
      'operation': 'restoreStatus',
      'requestId': 'req-restore-1',
    });
    expect(completedStatus['ok'], isTrue);
    expect(completedStatus['data']['state'], 'completed');
    expect(completedStatus['data']['busy'], isFalse);
    expect(completedStatus['data']['receipt']['requestId'], 'req-restore-1');
    expect(completedStatus['data']['receipt']['ok'], isTrue);
    expect(completedStatus['data']['receipt']['data']['nativeRestored'], isTrue);

    final unknownStatus = await send('req-status-3', 'localToolsAction', {
      'workspaceId': 'local-erp-workspace',
      'operation': 'restoreStatus',
      'requestId': 'req-restore-other',
    });
    expect(unknownStatus['ok'], isTrue);
    expect(unknownStatus['data']['state'], 'idle');
    expect(unknownStatus['data']['busy'], isFalse);

    final retryResp = await send('req-restore-3', 'restoreLocalBackup', {'workspaceId': 'local-erp-workspace'});
    expect(retryResp['ok'], isTrue);
    expect(retryResp['data']['cancelled'], isTrue);
    expect(calls, 2);
  });

  test('returns valid local snapshot without calling any network service', () async {
    var reads = 0;
    final endpoint = HybridReadOnlyProtocol(readSnapshot: () async {
      reads++;
      return emptySnapshot();
    });
    final response = jsonDecode(await endpoint.handle(jsonEncode(request('getSnapshot'))))
        as Map<String, dynamic>;
    expect(response['ok'], isTrue);
    expect(response['requestId'], 'test-1');
    expect((response['data'] as Map<String, dynamic>)['ledger'], isEmpty);
    expect(reads, 1);
  });

  test('rejects financial writes and never invokes the database callback', () async {
    var reads = 0;
    final endpoint = HybridReadOnlyProtocol(readSnapshot: () async {
      reads++;
      return emptySnapshot();
    });
    final response = jsonDecode(await endpoint.handle(
      jsonEncode(request('createLedgerEntry', payload: {'sql': 'DROP TABLE accounts'})),
    )) as Map<String, dynamic>;
    expect(response['ok'], isFalse);
    expect((response['error'] as Map<String, dynamic>)['code'], 'UNAUTHORIZED_ACTION');
    expect(reads, 0);
  });

  test('persists only whitelisted non-financial UI preferences', () async {
    var saved = <String, dynamic>{};
    final endpoint = HybridReadOnlyProtocol(
      readSnapshot: () async => emptySnapshot(),
      saveUiPreferences: (prefs) async {
        saved = prefs;
      },
    );
    final response = jsonDecode(await endpoint.handle(jsonEncode(request(
      'saveUiPreferences',
      payload: {
        'preferences': {'themeMode': 'dark', 'hapticsEnabled': false},
      },
    )))) as Map<String, dynamic>;
    expect(response['ok'], isTrue);
    expect(saved, {'themeMode': 'dark', 'hapticsEnabled': false});
  });

  test('rejects unknown preference fields and never calls persistence', () async {
    var called = false;
    final endpoint = HybridReadOnlyProtocol(
      readSnapshot: () async => emptySnapshot(),
      saveUiPreferences: (_) async { called = true; },
    );
    final response = jsonDecode(await endpoint.handle(jsonEncode(request(
      'saveUiPreferences',
      payload: {
        'preferences': {'sql': 'DROP TABLE ledger_entries'},
      },
    )))) as Map<String, dynamic>;
    expect(response['ok'], isFalse);
    expect((response['error'] as Map<String, dynamic>)['code'], 'VALIDATION_ERROR');
    expect(called, isFalse);
  });

  test('rejects malformed JSON and oversized requests', () async {
    final endpoint = HybridReadOnlyProtocol(readSnapshot: () async => emptySnapshot());
    final malformed = jsonDecode(await endpoint.handle('{bad')) as Map<String, dynamic>;
    expect(malformed['ok'], isFalse);
    final oversized = jsonDecode(
      await endpoint.handle('x' * (HybridReadOnlyProtocol.maxRequestLength + 1)),
    ) as Map<String, dynamic>;
    expect(oversized['ok'], isFalse);
  });

  test('rejects missing arrays instead of claiming success', () async {
    final endpoint = HybridReadOnlyProtocol(readSnapshot: () async => {
      'workspaceId': 'local-erp-workspace',
      'accounts': <dynamic>[],
    });
    final response = jsonDecode(await endpoint.handle(jsonEncode(request('getSnapshot'))))
        as Map<String, dynamic>;
    expect(response['ok'], isFalse);
  });
}
