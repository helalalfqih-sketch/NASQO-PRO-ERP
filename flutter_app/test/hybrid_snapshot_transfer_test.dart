import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/hybrid_read_only_protocol.dart';

Map<String,dynamic> request(String action, Map<String,dynamic> payload, {String id='test-req-1'}) => {
  'protocolVersion':'1.0.0','kind':'request','requestId':id,
  'action':action,'payload':payload,
};

Map<String,dynamic> fixture() => {
  'workspaceId':'local-erp-workspace','workspace':null,
  'currencies':[{'code':'YER','name':'ريال'}],
  'accountGroups':<dynamic>[],
  'accounts':<dynamic>[],
  'cashboxes':<dynamic>[],
  'ledger':[{'id':'a','amount':150.25,'details':'فاتورة ١'},
            {'id':'b','amount':300.00,'details':'بيانات UTF-8 ' + List.filled(620000, 'س').join()}],
  'warehouses':<dynamic>[],
  'inventory':<dynamic>[],
  'snapshotVersion':1,
};

Future<Map<String,dynamic>> invoke(
    HybridReadOnlyProtocol protocol,String action,Map<String,dynamic> payload) async {
  return jsonDecode(await protocol.handle(jsonEncode(request(action,payload))))
      as Map<String,dynamic>;
}

void main() {
  late Directory isolatedSpool;
  setUpAll(() async {
    isolatedSpool = await Directory.systemTemp.createTemp('nasqo-native-memory-qa-');
  });
  tearDownAll(() async {
    if (await isolatedSpool.exists()) await isolatedSpool.delete(recursive: true);
  });

  test('bounded transfer preserves exact UTF8, source version and all monetary records',() async {
    var reads=0;
    final original=fixture();
    final protocol=HybridReadOnlyProtocol(snapshotTestDirectory: isolatedSpool, readSnapshot:() async {reads++;return original;});
    final workspace='local-erp-workspace';
    final begin=await invoke(protocol,'beginSnapshotTransfer',{'workspaceId':workspace});
    expect(begin['ok'],true);
    final meta=Map<String,dynamic>.from(begin['data']);
    expect(meta['workspaceId'],workspace);
    expect(meta['chunkBytes'],256*1024);
    expect(meta['encoding'],'utf8-base64');
    expect(meta['totalBytes'],greaterThan(512*1024));
    expect(protocol.snapshotEncodedFileBytes, meta['totalBytes']);
    expect(protocol.snapshotRetainedEncodedHeapBytes, 0);
    expect(protocol.snapshotWriterPeakBufferBytes, lessThanOrEqualTo(64*1024));
    final transfer=meta['transferId'] as String;
    expect(transfer,hasLength(32));
    expect(reads,1);

    // A live write would not alter the pinned read. Only the original
    // transaction's immutable JSON bytes may cross the bridge.
    original['ledger']=[{'id':'CORRUPTED','amount':999999}];
    final decoded=<int>[];
    for(var offset=0;offset<meta['totalBytes'];offset+=meta['chunkBytes'] as int) {
      final chunk=await invoke(protocol,'readSnapshotChunk',{
        'workspaceId':workspace,'transferId':transfer,'offset':offset});
      expect(chunk['ok'],true);
      final part=base64Decode(chunk['data']['base64'] as String);
      expect(part.length,lessThanOrEqualTo(256*1024));
      expect(part.length,chunk['data']['bytes']);
      expect(sha256.convert(part).toString(),chunk['data']['chunkSha256']);
      decoded.addAll(part);
    }
    expect(decoded.length,meta['totalBytes']);
    expect(sha256.convert(decoded).toString(),meta['totalSha256']);
    final actual=jsonDecode(utf8.decode(decoded)) as Map<String,dynamic>;
    expect(actual['ledger'][0]['amount'],150.25);
    expect(actual['ledger'][1]['details'],contains('س'));
    expect(actual['ledger'][1]['id'],'b');
    expect((await invoke(protocol,'finishSnapshotTransfer',{
      'workspaceId':workspace,'transferId':transfer}))['data']['released'],true);
    expect((await invoke(protocol,'readSnapshotChunk',{
      'workspaceId':workspace,'transferId':transfer,'offset':0}))['ok'],false);
    expect(reads,1);
    // Finishing cancels the private disk lease; no financial bytes survive.
    await Future<void>.delayed(const Duration(milliseconds: 60));
    expect(await isolatedSpool.list().toList(), isEmpty);
  });

  test('malformed page, wrong workspace and mismatched token fail without exposing data',()async {
    var reads=0;
    final p=HybridReadOnlyProtocol(snapshotTestDirectory: isolatedSpool, readSnapshot:() async {reads++;return fixture();});
    Future<Map<String,dynamic>> call(String action,Map<String,dynamic> params) =>
      invoke(p,action,params);
    expect((await call('beginSnapshotTransfer',{'workspaceId':'other'}))['ok'],false);
    expect(reads,0);
    expect((await call('beginSnapshotTransfer',{'workspaceId':'local-erp-workspace','sql':'select'}))['ok'],false);
    expect(reads,0);
    final start=await call('beginSnapshotTransfer',{'workspaceId':'local-erp-workspace'});
    expect(start['ok'],true);
    final id=start['data']['transferId'];
    for(final params in [
      {'workspaceId':'other','transferId':id,'offset':0},
      {'workspaceId':'local-erp-workspace','transferId':'0'*32,'offset':0},
      {'workspaceId':'local-erp-workspace','transferId':id,'offset':1},
      {'workspaceId':'local-erp-workspace','transferId':id,'offset':-1},
      {'workspaceId':'local-erp-workspace','transferId':id,'offset':1.1},
      {'workspaceId':'local-erp-workspace','transferId':id,'offset':0,'sql':'SELECT *'},
    ]) {
      final reply=await call('readSnapshotChunk',params);
      expect(reply['ok'],false);
      expect(jsonEncode(reply),isNot(contains('150.25')));
    }
    expect((await call('finishSnapshotTransfer',{
      'workspaceId':'local-erp-workspace','transferId':'wrong'}))['ok'],false);
    expect((await call('finishSnapshotTransfer',{
      'workspaceId':'local-erp-workspace','transferId':id}))['ok'],true);
  });

  test('a newer lease prevents old pages from leaking or interleaving',()async {
    var count=0;
    final p=HybridReadOnlyProtocol(snapshotTestDirectory: isolatedSpool, readSnapshot:()async{
      count++;
      return {...fixture(),'workspace':{'number':count}};
    });
    Future<Map<String,dynamic>> call(String action,Map<String,dynamic> params) =>
      invoke(p,action,params);
    const ws='local-erp-workspace';
    final first=(await call('beginSnapshotTransfer',{'workspaceId':ws}))['data']['transferId'];
    final second=(await call('beginSnapshotTransfer',{'workspaceId':ws}))['data']['transferId'];
    expect(first,isNot(second));
    expect((await call('readSnapshotChunk',{'workspaceId':ws,'transferId':first,'offset':0}))['ok'],false);
    expect((await call('readSnapshotChunk',{'workspaceId':ws,'transferId':second,'offset':0}))['ok'],true);
    expect(count,2);
    expect((await call('finishSnapshotTransfer',{'workspaceId':ws,'transferId':second}))['ok'],true);
  });

  test('native lease rejects out-of-order and duplicate chunks without advancing cursor',()async {
    final p=HybridReadOnlyProtocol(snapshotTestDirectory: isolatedSpool, readSnapshot:()async=>fixture());
    const ws='local-erp-workspace';
    final begin=await invoke(p,'beginSnapshotTransfer',{'workspaceId':ws});
    expect(begin['ok'],true);
    final id=begin['data']['transferId'];
    final total=begin['data']['totalBytes'] as int;
    const chunkBytes=HybridReadOnlyProtocol.snapshotChunkBytes;
    expect(total,greaterThan(chunkBytes*2));
    final ahead=await invoke(p,'readSnapshotChunk',{
      'workspaceId':ws,'transferId':id,'offset':chunkBytes});
    expect(ahead['ok'],false);
    final first=await invoke(p,'readSnapshotChunk',{
      'workspaceId':ws,'transferId':id,'offset':0});
    expect(first['ok'],true);
    final replay=await invoke(p,'readSnapshotChunk',{
      'workspaceId':ws,'transferId':id,'offset':0});
    expect(replay['ok'],false);
    final skip=await invoke(p,'readSnapshotChunk',{
      'workspaceId':ws,'transferId':id,'offset':chunkBytes*2});
    expect(skip['ok'],false);
    final next=await invoke(p,'readSnapshotChunk',{
      'workspaceId':ws,'transferId':id,'offset':chunkBytes});
    expect(next['ok'],true);
    for(var offset=chunkBytes*2;offset<total;offset+=chunkBytes){
      expect((await invoke(p,'readSnapshotChunk',{
        'workspaceId':ws,'transferId':id,'offset':offset}))['ok'],true);
    }
    final done=await invoke(p,'finishSnapshotTransfer',{'workspaceId':ws,'transferId':id});
    expect(done['ok'],true);
    expect(done['data']['released'],true);
  });

  test('overlapping native begins cannot resurrect an older snapshot lease',()async {
    final firstRead=Completer<Map<String,dynamic>>();
    var reads=0;
    final p=HybridReadOnlyProtocol(snapshotTestDirectory: isolatedSpool, readSnapshot:() {
      reads++;
      if(reads==1) return firstRead.future;
      return Future.value(fixture());
    });
    const ws='local-erp-workspace';
    final pendingFirst=invoke(p,'beginSnapshotTransfer',{'workspaceId':ws});
    final second=await invoke(p,'beginSnapshotTransfer',{'workspaceId':ws});
    expect(second['ok'],true);
    final secondId=second['data']['transferId'];
    firstRead.complete(fixture());
    final delayedFirst=await pendingFirst;
    expect(delayedFirst['ok'],false);
    expect(reads,2);
    final firstPage=await invoke(p,'readSnapshotChunk',{
      'workspaceId':ws,'transferId':secondId,'offset':0});
    expect(firstPage['ok'],true);
    // Cleanup releases the newer lease without exposing partial financial data.
    expect((await invoke(p,'finishSnapshotTransfer',{
      'workspaceId':ws,'transferId':secondId}))['data']['released'],true);
  });


  test('overlapping reads cannot return the same native page twice', () async {
    final p=HybridReadOnlyProtocol(snapshotTestDirectory: isolatedSpool,
        readSnapshot:() async=>fixture());
    const ws='local-erp-workspace';
    final begin=await invoke(p,'beginSnapshotTransfer',{'workspaceId':ws});
    expect(begin['ok'],true);
    final transfer=begin['data']['transferId'] as String;
    final pair=await Future.wait([
      invoke(p,'readSnapshotChunk',{'workspaceId':ws,'transferId':transfer,'offset':0}),
      invoke(p,'readSnapshotChunk',{'workspaceId':ws,'transferId':transfer,'offset':0}),
    ]);
    expect(pair.where((x)=>x['ok']==true).length,1);
    expect(pair.where((x)=>x['ok']==false).length,1);
    expect((await invoke(p,'finishSnapshotTransfer',{
      'workspaceId':ws,'transferId':transfer}))['ok'],true);
  });

  test('original getSnapshot remains backward compatible and unchanged',()async {
    final data=fixture();
    final p=HybridReadOnlyProtocol(snapshotTestDirectory: isolatedSpool, readSnapshot:()async=>data);
    final old=await invoke(p,'getSnapshot',{'workspaceId':'local-erp-workspace','forceRefresh':true});
    expect(old['ok'],true);
    expect(old['data']['ledger'][0]['amount'],150.25);
    expect(old['data']['workspaceId'],'local-erp-workspace');
  });
}
