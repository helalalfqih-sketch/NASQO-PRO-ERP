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
  test('Unified closed-period migration can make and restore its own native backup', () async {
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
      'accounts':[{'id':'vendor','name':'QA Supplier','category':'purchases','currency':'ريال','codeNumber':1,'openingBalance':0}],
      'warehouses':[{'id':'wh-a','name':'QA warehouse','isDefault':true}],
      'inventory':[{'id':'pending','name':'QA Item','unit':'piece','warehouseId':'wh-a',
        'quantity':2,'avgCost':5,'currencyCode':'ريال','quantityUnverified':true}],
      'ledger':[{'id':'historical-purchase','accountId':'vendor','accountName':'QA Supplier',
        'kind':'invoice','docType':3,'postingStatus':'posted','sourceOrigin':'legacy_sqlite','exchangeRate':1,
        'currency':'ريال','entryDate':'2020-01-01','entryNumber':1,'direction':'credit','payment':'credit',
        'warehouseId':'wh-a','amount':10,'rawMadin':10,'rawDain':0,'invoiceContent':'items','lines':[
          {'lineKind':'item','inventoryItemId':'pending','warehouseId':'wh-a','itemName':'QA Item',
            'quantity':2,'unitNum':1,'price':5,'total':10}]}],
    };
      final input=await File(dir.path+'/closed.json').writeAsString(jsonEncode(fixture));
      final source=await backup.inspect(input,'closed.json');
      await LegacyOperationalRestore(local).activate(source,prepareForUse:true);
      expect((await LocalWorkspaceSettings.read(db))['closedUntilDate'],close);
      final before=await backup.exportNative();
      final baseline=await AutomaticStockBaseline.read(db);
      final history=await db.rawQuery("SELECT amount,entryDate FROM ledger_entries WHERE id='historical-purchase'");
      expect(history.single['amount'],10);
      final journals=await db.rawQuery("SELECT journal_id,debit_minor,credit_minor FROM journal_lines");
      final inventory=await db.rawQuery("SELECT quantity,avgCost FROM inventory_items WHERE id='pending'");
      final output=await File(dir.path+'/after-import.back').writeAsBytes(before);
      final candidate=await backup.inspect(output,'after-import.back');
      final safety=await backup.replacementBackup();
      expect(candidate.native,true);
      expect(safety,isNotNull);
      final observations={'storedClose':close,'originalHistory':history,'stock':inventory,'cutovers':baseline,
        'journalLines':journals,'nativeExportSha':sha256.convert(before).toString()};
      try {
        await backup.restoreNative(candidate,replacementSha:sha256.convert(safety!).toString(),prepareForUse:true);
      } catch(error){
        final preserved=sha256.convert(await backup.exportNative()).toString()==sha256.convert(before).toString();
        print(jsonEncode({...observations,'restoreError':error.toString(),'rollbackKeptDestination':preserved}));
        expect(preserved,isTrue);
        rethrow;
      }
      await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse:true);
      expect(await db.rawQuery('PRAGMA foreign_key_check'),isEmpty);
      expect((await LocalWorkspaceSettings.read(db))['closedUntilDate'],close);
      print(jsonEncode({...observations,'restoreSucceeded':true}));
    } finally {await db.close();await dir.delete(recursive:true);}
  });
}
