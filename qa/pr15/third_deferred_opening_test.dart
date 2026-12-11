import 'dart:convert';
import 'dart:io';
import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/services/automatic_stock_baseline.dart';
import 'package:nasqo_pro_erp/services/legacy_operational_restore.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_workspace_settings.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  test('Closed migration retains independent stock and historical legs through authorized reopening', () async {
    sqfliteFfiInit();
    databaseFactory=databaseFactoryFfi;
    final dir=await Directory.systemTemp.createTemp('pr15-cutover-backup-');
    await databaseFactory.setDatabasesPath(dir.path);
    final local=LocalDatabase.instance;
    final db=await local.database;
    final backup=LocalBackupRestore(local);
    final close=DateTime.now().toUtc().toIso8601String().substring(0,10);
    try {
    final fixture={
      'format':'nasqo-unified-sqlite-export-v2','version':2,
      'workspace':{'companyName':'QA Store','defaultCurrency':'ريال','closedUntilDate':close},
      'currencies':[{'id':1,'code':'SAR','name':'ريال'}],
      'accountGroups':[],'cashboxes':[],
      'accounts':[{'id':'vendor','name':'QA Supplier','category':'purchases','currency':'ريال','codeNumber':1,'openingBalance':0},
      {'id':'old-clearing','name':'Archived clearing','category':'shop','currency':'ريال','codeNumber':2,'openingBalance':0}],
      'warehouses':[{'id':'wh-a','name':'QA warehouse','isDefault':true}],
      'inventory':[{'id':'pending','name':'QA Item','unit':'piece','warehouseId':'wh-a',
        'quantity':2,'avgCost':5,'currencyCode':'ريال','quantityUnverified':true},
      {'id':'confirmed-prior','name':'Verified balance','unit':'piece','warehouseId':'wh-a','quantity':3,'avgCost':1.234567,'currencyCode':'ريال','quantityUnverified':false}],
      'ledger':[{'id':'historical-purchase','accountId':'vendor','accountName':'QA Supplier',
        'kind':'invoice','docType':3,'postingStatus':'posted','sourceOrigin':'legacy_sqlite','exchangeRate':1,
        'currency':'ريال','entryDate':'2020-01-01','entryNumber':1,'direction':'credit','payment':'credit',
        'warehouseId':'wh-a','amount':10,'rawMadin':10,'rawDain':0,'invoiceContent':'items','journalLines':[{'accountId':'old-clearing','debitMinor':1000,'creditMinor':0},{'accountId':'vendor','debitMinor':0,'creditMinor':1000}],'lines':[
          {'lineKind':'item','inventoryItemId':'pending','warehouseId':'wh-a','itemName':'QA Item',
            'quantity':2,'unitNum':1,'price':5,'total':10}]}],
    };
      final input=await File(dir.path+'/closed.json').writeAsString(jsonEncode(fixture));
      final source=await backup.inspect(input,'closed.json');
      await LegacyOperationalRestore(local).activate(source,prepareForUse:true);
      expect((await LocalWorkspaceSettings.read(db))['closedUntilDate'],close);
      final before=await backup.exportNative();
      Future<List<Map<String,Object?>>> history()=>db.rawQuery("SELECT account_id,debit_minor,credit_minor FROM journal_lines WHERE journal_id='historical-purchase' ORDER BY account_id");
      Future<List<Map<String,Object?>>> confirmed()=>db.rawQuery("SELECT quantity,avgCost FROM inventory_items WHERE id='confirmed-prior'");
      expect(await confirmed(),[{'quantity':3.0,'avgCost':1.234567}]);
      final originalLegs=await history();
      expect(originalLegs,[{'account_id':'old-clearing','debit_minor':1000,'credit_minor':0},{'account_id':'vendor','debit_minor':0,'credit_minor':1000}]);
      final originalRaw=await db.rawQuery("SELECT collection,record_id,row_json FROM legacy_operational_rows ORDER BY collection,record_id");
      final output=await File(dir.path+'/roundtrip.back').writeAsBytes(before);
      final inspected=await backup.inspect(output,'roundtrip.back');
      expect(inspected.native,true);
      final safe=await backup.replacementBackup();
      await backup.restoreNative(inspected,replacementSha:sha256.convert(safe!).toString(),prepareForUse:true);
      for(var n=0;n<2;n++){
        await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse:true);
        expect(await AutomaticStockBaseline.read(db),isEmpty);
        expect(await db.rawQuery("SELECT id FROM ledger_entries WHERE kind='opening'"),isEmpty);
        expect(await LocalWorkspaceSettings.read(db),containsPair('closedUntilDate',close));
        expect(await history(),originalLegs);
        expect(await confirmed(),[{'quantity':3.0,'avgCost':1.234567}]);
      }
      final open=DateTime.parse(close).subtract(const Duration(days:1)).toIso8601String().substring(0,10);
      await LocalWorkspaceSettings(local).save('local-erp-workspace',{'closedUntilDate':open});
      for(var n=0;n<2;n++){
        await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse:true);
        final rows=await AutomaticStockBaseline.read(db);
        expect(rows.keys,['pending']);
        final posting=rows['pending']!;
        expect(posting['value_minor'],1000);expect(posting['quantity'],2);
        expect((posting['valuation_date'] as String).compareTo(open),greaterThan(0));
        expect(await db.rawQuery("SELECT SUM(debit_minor) AS d,SUM(credit_minor) AS c,COUNT(*) AS n FROM journal_lines WHERE journal_id=?",[posting['ledger_id']]),[{'d':1000,'c':1000,'n':2}]);
        expect(await db.rawQuery("SELECT count(*) AS n FROM ledger_entries WHERE kind='opening'"),[{'n':1}]);
        expect(await db.rawQuery("SELECT quantity,avgCost FROM inventory_items WHERE id='pending'"),[{'quantity':2.0,'avgCost':5.0}]);
        expect(await confirmed(),[{'quantity':3.0,'avgCost':1.234567}]);expect(await history(),originalLegs);
        expect(await db.rawQuery("SELECT collection,record_id,row_json FROM legacy_operational_rows ORDER BY collection,record_id"),originalRaw);
      }
      final reader=await databaseFactoryFfi.openDatabase(db.path,options:OpenDatabaseOptions(readOnly:true,singleInstance:false));
      try{
        final journal=await reader.rawQuery("SELECT journal_id,SUM(debit_minor) AS debit,SUM(credit_minor) AS credit FROM journal_lines GROUP BY journal_id ORDER BY journal_id");
        expect(journal,hasLength(2));expect(await reader.rawQuery('PRAGMA foreign_key_check'),isEmpty);
        expect((await reader.rawQuery('PRAGMA integrity_check')).single.values.single,'ok');
        expect(await LocalWorkspaceSettings.read(reader),containsPair('closedUntilDate',open));
        print(jsonEncode({'closed':close,'open':open,'activeInventory':await reader.rawQuery("SELECT id,quantity,avgCost FROM inventory_items ORDER BY id"),'persistedJournal':journal,'artifactSHA256':sha256.convert(await output.readAsBytes()).toString()}));
      }finally{await reader.close();}
    } finally {await db.close();await dir.delete(recursive:true);}
  });
}
