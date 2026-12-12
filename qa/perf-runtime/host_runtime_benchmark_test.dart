// Independent benchmark. Synthetic SQLite fixture; actual adapter and protocol.
// Host FFI + loopback transport only. No Android/WebView or production data.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/hybrid/hybrid_read_only_protocol.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/legacy_operational_restore.dart';
import 'package:nasqo_pro_erp/services/local_workspace_readiness.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

const ws='local-erp-workspace';
final env=Platform.environment;
String requiredEnv(String name)=>env[name]??(throw StateError('Missing '+name));
double ms(Stopwatch s)=>s.elapsedMicroseconds/1000;
Map<String,int> memory(){
  final s=File('/proc/self/status').readAsStringSync();
  int v(String key)=>int.parse(RegExp('^'+key+r':\s+(\d+)\s+kB',multiLine:true).firstMatch(s)!.group(1)!)*1024;
  return {'rssBytes':v('VmRSS'),'processHwmBytes':v('VmHWM')};
}
class QueryCounter implements Transaction {
  QueryCounter(this.inner);
  final Transaction inner;
  int calls=0;
  @override
  Future<List<Map<String,Object?>>> rawQuery(String sql,[List<Object?>? arguments]){
    calls++;return inner.rawQuery(sql,arguments);
  }
  @override
  Future<List<Map<String,Object?>>> query(String table,{bool? distinct,List<String>? columns,String? where,List<Object?>? whereArgs,String? groupBy,String? having,String? orderBy,int? limit,int? offset}){
    calls++;return inner.query(table,distinct:distinct,columns:columns,where:where,whereArgs:whereArgs,groupBy:groupBy,having:having,orderBy:orderBy,limit:limit,offset:offset);
  }
  @override
  dynamic noSuchMethod(Invocation i)=>throw UnsupportedError('Uninstrumented transaction call: '+i.memberName.toString());
}
Future<void> integrity(Database db,int n,int count) async {
  expect((await db.rawQuery('PRAGMA integrity_check')).single.values.single,'ok');
  expect(await db.rawQuery('PRAGMA foreign_key_check'),isEmpty);
  expect((await db.rawQuery('SELECT COUNT(*) n FROM ledger_entries')).single['n'],n);
  expect((await db.rawQuery('SELECT COUNT(*) n FROM journal_entries')).single['n'],n);
  expect((await db.rawQuery('SELECT COUNT(*) n FROM journal_lines')).single['n'],n*2);
  expect((await db.rawQuery('SELECT COUNT(*) n FROM legacy_unverified_stock')).single['n'],count);
  final sum=(await db.rawQuery('SELECT SUM(debit_minor) d,SUM(credit_minor) c FROM journal_lines')).single;
  expect(sum['d'],n*901);expect(sum['c'],n*901);
}
Future<void> seed(LocalDatabase local,Database db,int n,int pct) async{
  final items=n~/10;
  final collections=<String,List<Map<String,dynamic>>>{
    'currencies':[{'id':1,'code':'SAR','name':'ريال','symbol':'ريال','ratePrimary':1,'rateSecondary':1,'nameSecondary':''}],
    'accountGroups':[],'cashboxes':[],
    'accounts':[
      {'id':'qa-client','name':'عميل قياس اصطناعي','category':'clients','currency':'ريال','codeNumber':1,'openingBalance':0,'openingDirection':'debit'},
      {'id':'qa-revenue','name':'إيراد قياس اصطناعي','category':'sales','currency':'ريال','codeNumber':2,'openingBalance':0,'openingDirection':'debit'}
    ],
    'warehouses':[{'id':'qa-warehouse','name':'مخزن اصطناعي','details':'','isDefault':true}],
    'inventory':[for(var i=0;i<items;i++){'id':'qa-item-$i','name':'صنف قياس $i','warehouseId':'qa-warehouse','unit':'حبة','quantity':100,'avgCost':5,'currencyCode':'ريال','quantityUnverified':i%100<pct,'minThreshold':0,'sku':'qa-$i'}],
    'ledger':[],
  };
  final meta=<String,dynamic>{'unifiedSource':true,'workspace':{'id':ws,'ownerId':ws,'companyName':'منشأة قياس NASQO اصطناعية','defaultCurrency':'ريال'},'sourceExtraCounts':{'store_trans':0,'trans_details':0},'unifiedTransferEvidence':true};
  final bytes=Uint8List.fromList(utf8.encode(jsonEncode({'format':'nasqo-unified-sqlite-export-v2','syntheticCatalog':collections,'workspace':meta['workspace']})));
  final digest=sha256.convert(bytes).toString();
  await LegacyOperationalRestore(local).activate(BackupCandidate('qa-catalog.json','nasqo-unified-sqlite-export-v2',bytes,digest,collections,meta,null));
  // A seeded, already-initialized catalog; do not automatically approve its
  // unresolved legacy quantities as part of the benchmark.
  await db.insert('erp_state',{'stateKey':LocalWorkspaceReadiness.marker,'payloadJson':jsonEncode(digest),'updatedAt':'2026-01-01T00:00:00.000Z'});
  await db.transaction((t) async{
    await t.execute('''WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i < $n)
      INSERT INTO ledger_entries(id,accountId,accountName,kind,typeLabel,payment,direction,amount,currency,exchangeRate,details,documentNumber,warehouseId,warehouseName,expenseCategory,entryNumber,deleted,entryDate,counterpartAccountId,counterpartAccountName,invoiceContent,postingStatus)
      SELECT 'qa-ledger-'||i,'qa-client','عميل قياس اصطناعي','invoice','فاتورة قياس اصطناعية','credit','debit',9.01,'sar',1,'Synthetic fixture only '||i,printf('QA-%06d',i),'','','',i,0,'2026-01-01','qa-revenue','إيراد قياس اصطناعي','free','posted' FROM seq''');
    await t.execute("INSERT INTO journal_entries(id,currency,created_at) SELECT id,'sar','2026-01-01T00:00:00.000Z' FROM ledger_entries");
    await t.execute("INSERT INTO journal_lines(id,journal_id,account_id,debit_minor,credit_minor) SELECT id||':0',id,'qa-client',901,0 FROM ledger_entries");
    await t.execute("INSERT INTO journal_lines(id,journal_id,account_id,debit_minor,credit_minor) SELECT id||':1',id,'qa-revenue',0,901 FROM ledger_entries");
  });
  await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse:true);
  await integrity(db,n,items*pct~/100);
}
void main(){
  sqfliteFfiInit();databaseFactory=databaseFactoryFfi;
  test('six-scenario host real native read and protocol benchmark',()async{
    final mode=requiredEnv('PERF_MODE'),n=int.parse(requiredEnv('PERF_N')),pct=int.parse(requiredEnv('PERF_PCT'));
    final dir=requiredEnv('PERF_DB_DIR');
    await Directory(dir).create(recursive:true);
    await databaseFactory.setDatabasesPath(dir);
    final local=LocalDatabase.instance,db=await local.database;
    final count=(n~/10)*pct~/100;
    if(mode=='seed'){
      await seed(local,db,n,pct);
      final snap=await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse:true);
      expect((snap['ledger'] as List).length,n);
      expect((snap['inventory'] as List).where((x)=>x['quantityUnverified']==true).length,count);
      print('PERF_SEED '+jsonEncode({'n':n,'pct':pct,'inventory':n~/10,'unverified':count,'path':db.path,'sqlite':(await db.rawQuery('SELECT sqlite_version() version')).single}));
      await db.close();return;
    }
    await integrity(db,n,count);
    final nativeCalls=<Map<String,dynamic>>[];
    final reads=<Map<String,dynamic>>[];
    final endpoint=HybridReadOnlyProtocol(readSnapshot:()async{
      final timer=Stopwatch()..start();
      var queries=0;
      final snap=await db.transaction((t)async{
        // Same production readiness + readInTransaction sequence; count
        // assembly SELECT API calls, excluding readiness checks.
        await LocalWorkspaceReadiness.prepare(t,local);
        final counter=QueryCounter(t);
        final data=await HybridLocalSnapshotAdapter.readInTransaction(counter,local);
        queries=counter.calls;return data;
      });
      timer.stop();
      expect((snap['ledger'] as List).length,n);
      expect((snap['inventory'] as List).where((x)=>x['quantityUnverified']==true).length,count);
      reads.add({'snapshotReadMs':ms(timer),'snapshotReadQueryCalls':queries,...memory()});
      return snap;
    });
    final server=await HttpServer.bind(InternetAddress.loopbackIPv4,0);
    final sub=server.listen((req)async{
      try{
        if(req.method!='POST'||req.uri.path!='/bridge'){req.response.statusCode=404;await req.response.close();return;}
        final raw=await utf8.decoder.bind(req).join();
        final action=(jsonDecode(raw) as Map)['action'];
        final readBefore=reads.length;
        final timer=Stopwatch()..start();
        final reply=await endpoint.handle(raw);
        final encoded=utf8.encode(reply);
        timer.stop();
        nativeCalls.add({'action':action,'requestBytes':utf8.encode(raw).length,'responseBytes':encoded.length,'handlerPlusUtf8Ms':ms(timer),'readIndexBefore':readBefore,'readIndexAfter':reads.length,...memory()});
        req.response.headers.contentType=ContentType.json;
        req.response.add(encoded);
        await req.response.close();
      }catch(e,st){
        print('PERF_HOST_ERROR $e\n$st');
        try{req.response.statusCode=500;await req.response.close();}catch(_){}
      }
    });
    final before=memory();
    try{
      final result=await Process.run('node',['--import','tsx',requiredEnv('PERF_CLIENT'),mode,'http://127.0.0.1:${server.port}/bridge',requiredEnv('PERF_REPO_ROOT'),requiredEnv('PERF_CLIENT_OUTPUT'),n.toString(),pct.toString()],workingDirectory:requiredEnv('PERF_REPO_ROOT'));
      print(result.stdout);print(result.stderr);
      expect(result.exitCode,0);
      // A standalone serialization measurement outside the measured path.
      final snap=await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse:true);
      final serial=Stopwatch()..start();final bytes=utf8.encode(jsonEncode(snap));serial.stop();
      final out={'mode':mode,'n':n,'pct':pct,'sourceSha':requiredEnv('PERF_SOURCE_SHA'),'environment':'Linux Flutter test, SQLite FFI, actual production read/bridge, loopback HTTP, no installed Android','sqlite':(await db.rawQuery('SELECT sqlite_version() version')).single,'nativeProcessMemoryBefore':before,'nativeProcessMemoryAfter':memory(),'reads':reads,'nativeMessages':nativeCalls,'serializationProbeMs':ms(serial),'serializationProbeBytes':bytes.length,'serializationProbeSha256':sha256.convert(bytes).toString(),'firstUsableScreenLatencyMs':null,'androidFrameTiming':null};
      File(requiredEnv('PERF_NATIVE_OUTPUT')).writeAsStringSync(jsonEncode(out));
      expect(reads.length,6); // one warmup + five measured starts
      await integrity(db,n,count);
      print('PERF_NATIVE_DONE '+jsonEncode({'mode':mode,'n':n,'pct':pct,'reads':reads.length,'messages':nativeCalls.length,'memory':memory()}));
    }finally{
      await sub.cancel();await server.close(force:true);await db.close();
    }
  },timeout:const Timeout(Duration(minutes:18)));
}
