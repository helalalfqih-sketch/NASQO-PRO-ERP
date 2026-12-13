// Synthetic fixture reused from immutable benchmark 5ee971ff6f0619175dd8634662a040974564bbf3.
// No private records or production data. Exact accounting oracle remains independent.
import 'dart:convert';
import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/legacy_operational_restore.dart';
import 'package:nasqo_pro_erp/services/local_workspace_readiness.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

const ws='local-erp-workspace';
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
