// Synthetic host/SQLite FFI evidence only. No installed DB replacement or signing.
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_schema_integrity.dart';
import 'package:nasqo_pro_erp/services/stock_invoice_commands.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

const verifier = '../scripts/verify-android-upgrade-data.py';
Future<String> python(List<String> args) async {
  final r = await Process.run('python3', args);
  expect(r.exitCode, 0, reason: '${r.stdout}\n${r.stderr}');
  return r.stdout as String;
}
Object? serializable(Object? value) {
  if (value is Uint8List) return {'sqliteBlobBase64': base64Encode(value)};
  if (value is Map) return {for (final e in value.entries) e.key.toString(): serializable(e.value)};
  if (value is List) return value.map(serializable).toList();
  return value;
}
Future<Map<String, List<Map<String, Object?>>>> records(Database db) async {
  final names = await db.rawQuery("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  return {for (final row in names) row['name'] as String:
    await db.query(row['name'] as String, orderBy: 'rowid')};
}
Future<void> writeJson(Directory output, String name, Object? data) async {
  await File(p.join(output.path, name)).writeAsString(
      '${const JsonEncoder.withIndent('  ').convert(serializable(data))}\n');
}
Future<String> inode(String path) => python(['-c',
  'import os,sys; s=os.stat(sys.argv[1]); print(str(s.st_dev)+":"+str(s.st_ino))', path]);
Future<void> copyClosedSyntheticDb(String source, Directory output, String phase) async {
  // Source is a NEW temporary FFI fixture, never an installed baseline DB.
  for (final suffix in ['', '-wal', '-shm']) {
    final file = File('$source$suffix');
    if (await file.exists()) await file.copy(p.join(output.path, '$phase.db$suffix'));
  }
}

void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;
  test('AUDIT04 emits 26-table migration and same-db purchase/restart manifests without replacing a database', () async {
    final dir = await Directory.systemTemp.createTemp('nasqo-audit04-new-host-fixture-');
    final explicitOutput = Platform.environment['NASQO_DATA_PRESERVATION_EVIDENCE'];
    final output = Directory(explicitOutput ?? p.join(dir.path, 'evidence'));
    await output.create(recursive: true);
    await databaseFactory.setDatabasesPath(dir.path);
    final path = p.join(dir.path, LocalDatabase.dbName);
    final manifest = p.join(dir.path, 'original-fixture-manifest.json');
    final local = LocalDatabase.instance;
    Database? db;
    try {
      expect(await File(path).exists(), isFalse,
          reason: 'The approved host fixture must be created new, never over an installed DB');
      await python(['-c', '''import runpy,sys
from pathlib import Path
sys.path.insert(0,'..')
p=Path(sys.argv[2])
assert not p.exists()
runpy.run_path(sys.argv[1])['seed_db'](p,Path(sys.argv[3]),allow_create=True)
''', verifier, path, manifest]);
      final originalIdentity = (await inode(path)).trim();
      final originalManifest = jsonDecode(await File(manifest).readAsString()) as Map;
      expect(originalManifest['canonicalRecords'], hasLength(26));
      final verifiedBefore = jsonDecode(await python([verifier,'verify',path,manifest])) as Map;
      expect(verifiedBefore['userVersion'], 10);
      final raw = await databaseFactory.openDatabase(path,
          options: OpenDatabaseOptions(singleInstance: false));
      final before = await records(raw);
      expect(before, hasLength(26));
      await raw.close();
      await writeJson(output,'before-v10.json',before);
      await writeJson(output,'original-fixture-manifest.json',originalManifest);
      await writeJson(output,'before-verifier.json',verifiedBefore);
      await copyClosedSyntheticDb(path,output,'before-v10');

      db = await local.database;
      expect((await db.rawQuery('PRAGMA user_version')).single.values.single,11);
      expect((await db.rawQuery('PRAGMA foreign_keys')).single.values.single,1);
      await LocalSchemaIntegrity.verify(db);
      final migrated = await records(db);
      expect(migrated,before,reason:'Every protected value in all 26 old tables must survive v10 to v11');
      final verifiedAfter = jsonDecode(await python([verifier,'verify',path,manifest])) as Map;
      expect(verifiedAfter['canonicalSha256'],verifiedBefore['canonicalSha256']);
      expect(verifiedAfter['journalBalancedMinor'],962500);
      expect(verifiedAfter['backupRoundtrip']['restoredVerified'],isTrue);
      await writeJson(output,'after-migration-v11.json',migrated);
      await writeJson(output,'after-migration-verifier.json',verifiedAfter);
      await db.close();
      await copyClosedSyntheticDb(path,output,'after-migration-v11');
      expect((await inode(path)).trim(),originalIdentity);

      db = await local.database;
      final original = await local.loadSnapshot();
      final trialBefore = AccountingEngine.computeTrialBalance(original.accounts,
          original.ledger,journalLines:original.journalLines);
      expect(trialBefore.totalDebitTurnover,21125);
      expect(trialBefore.totalCreditTurnover,12125);
      final service=StockInvoiceCommands(local);
      const id='purchase-post-upgrade';
      const operation='purchase-post-upgrade-operation';
      const workspace='synthetic-upgrade-workspace';
      Future<String> post() => service.post(workspace,operation,{
        'id':id,'kind':'invoice','payment':'credit','direction':'credit',
        'invoiceContent':'items','accountId':'acc_supp_1',
        'counterpartAccountId':'acc_inv_1','amount':2500,'currency':'ريال',
        'warehouseId':'wh_main','entryDate':'2026-11-24',
        'lines':[{'inventoryItemId':'item_2','quantity':2,'price':1250,'total':2500}],
      });
      expect(await post(),id);
      final posted=await records(db);
      for(final name in migrated.keys){
        final history=migrated[name]!;
        final retained=posted[name]!.take(history.length);
        if(name=='inventory_items'){
          expect(retained,[for(final item in history)
            if(item['id']=='item_2') {...item,'quantity':10.0} else item]);
        }else{
          expect(retained,history,reason:'Protected history changed in $name');
        }
      }
      expect(posted['ledger_entries']!.last['entryNumber'],1005);
      final posting=posted['stock_posting_lines']!.last;
      expect(posting['before_value'],1000000);
      expect(posting['after_value'],1250000);
      final legs=await db.query('journal_lines',where:'journal_id = ?',whereArgs:[id]);
      expect(legs,hasLength(2));
      expect(legs.singleWhere((r)=>r['account_id']=='acc_inv_1')['debit_minor'],250000);
      expect(legs.singleWhere((r)=>r['account_id']=='acc_supp_1')['credit_minor'],250000);
      final totals=(await db.rawQuery('SELECT SUM(debit_minor) AS debit, SUM(credit_minor) AS credit FROM journal_lines')).single;
      expect(totals['debit'],1212500);
      expect(totals['credit'],1212500);
      expect(await post(),id);
      expect(await records(db),posted,reason:'Retry cannot repeat any row or numbering effect');
      await LocalSchemaIntegrity.verify(db);
      await writeJson(output,'after-new-purchase.json',posted);
      await writeJson(output,'purchase-journal-legs.json',legs);
      await db.close();
      await copyClosedSyntheticDb(path,output,'after-new-purchase');

      db=await local.database;
      expect(await records(db),posted);
      expect(await post(),id);
      expect(await records(db),posted);
      for(final table in ['sync_outbox','bridge_idempotency_keys']){
        expect(await db.query(table,where:'operation_id = ?',whereArgs:[operation]),hasLength(1));
      }
      final snapshot=await local.loadSnapshot();
      final trialAfter=AccountingEngine.computeTrialBalance(snapshot.accounts,snapshot.ledger,
          journalLines:snapshot.journalLines);
      expect(trialAfter.totalDebitTurnover,23625);
      expect(trialAfter.totalCreditTurnover,14625);
      await LocalSchemaIntegrity.verify(db);
      await writeJson(output,'after-restart.json',await records(db));
      await db.close();
      await copyClosedSyntheticDb(path,output,'after-restart');
      expect((await inode(path)).trim(),originalIdentity);
      await writeJson(output,'assertions.json',{
        'scope':'NEW disposable host FFI database only; NOT installed signed upgrade',
        'sourceSha':Platform.environment['GITHUB_SHA'],
        'protectedTables':26,'historicalMutationsDuringMigration':0,
        'unauthorizedHistoricalMutationsAfterPost':0,
        'schemaBefore':10,'schemaAfter':11,'integrity':'ok','foreignKeyViolations':0,
        'hostDatabaseIdentityBefore':originalIdentity,
        'hostDatabaseIdentityAfter':(await inode(path)).trim(),
        'newPurchase':{'quantity':2,'unitPrice':1250,'valueMinor':250000,
          'documentNumber':1005,'itemQuantityBefore':8,'itemQuantityAfter':10,
          'stockValueBeforeMinor':1000000,'stockValueAfterMinor':1250000,
          'inventoryDebitMinor':250000,'supplierCreditMinor':250000},
        'totalJournalBeforeMinor':962500,'totalJournalAfterMinor':1212500,
        'backupRoundTrip':true,'replayUnique':true,'restartPersistence':true,
        'androidUidContinuity':'NOT_TESTED','signedCandidate':'NOT_PROVIDED',
        'DATA_001':'NOT_CLOSED','DATA_02':'NOT_CLOSED','DATA_03':'NOT_CLOSED',
      });
      final checksums=<String>[];
      for(final entity in output.listSync().whereType<File>()){
        checksums.add('${sha256.convert(await entity.readAsBytes())}  ${p.basename(entity.path)}');
      }
      checksums.sort();
      await File(p.join(output.path,'SHA256SUMS')).writeAsString('${checksums.join('\n')}\n');
      print('AUDIT04 HOST PRESERVATION PASS: 26 tables exact, v10/v11, real 250000-minor purchase, restart/replay preserved; signed upgrade NOT TESTED.');
    }finally{
      if(db!=null && db.isOpen) await db.close();
      await dir.delete(recursive:true);
    }
  });
}
