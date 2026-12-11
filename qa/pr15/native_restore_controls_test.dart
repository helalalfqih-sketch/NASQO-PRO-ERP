import 'dart:convert';
import 'dart:io';
import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_workspace_settings.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/legacy_operational_restore.dart';
import 'package:nasqo_pro_erp/services/legacy_stock_opening.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main(){
  test('Manual stock opening is guarded and an app-native backup retains the inclusive lock',() async{
    sqfliteFfiInit();databaseFactory=databaseFactoryFfi;
    final tmp=await Directory.systemTemp.createTemp('pr15-native-backup-');
    await databaseFactory.setDatabasesPath(tmp.path);
    final local=LocalDatabase.instance,db=await local.database;
    final backup=LocalBackupRestore(local),settings=LocalWorkspaceSettings(local);
    const w='local-erp-workspace';
    try{
      final bundle={'format':'nasqo-unified-sqlite-export-v2','version':2,'workspace':{'companyName':'QA Store','defaultCurrency':'ريال'},
        'currencies':[{'id':1,'code':'SAR','name':'ريال'}],'cashboxes':[],'accountGroups':[],
        'accounts':[for(final id in ['asset','offset']) {'id':id,'name':id,'category':'shop','currency':'ريال','codeNumber':id=='asset'?1:2}],
        'warehouses':[{'id':'wh','name':'QA Warehouse','isDefault':true}],'ledger':[],
        'inventory':[{'id':'i','name':'QA Item','unit':'piece','currencyCode':'ريال','quantity':0,
          'avgCost':5,'quantityUnverified':true,'warehouseId':'wh'}]};
      final file=await File('${tmp.path}/manual.json').writeAsString(jsonEncode(bundle));
      final source=await backup.inspect(file,'manual.json');
      await LegacyOperationalRestore(local).activate(source);
      await settings.save(w,{'closedUntilDate':'2024-02-29'});
      final opening=LegacyStockOpening(local);
      final params={'sourceItemId':'i','warehouseId':'wh','inventoryAccountId':'asset','offsetAccountId':'offset',
        'quantity':2,'totalValue':10,'confirmed':true,'entryDate':'2024-02-29','evidence':'Synthetic physical count'};
      final before=await backup.exportNative();
      final closed=throwsA(isA<StateError>().having((e)=>e.message,'reason',contains('فترة مالية مغلقة')));
      await expectLater(opening.approve(w,params,expectedSourceSha:source.sha),closed);
      expect(await backup.exportNative(),orderedEquals(before));
      await expectLater(opening.approveBatch(w,[params],expectedSourceSha:source.sha),closed);
      expect(await backup.exportNative(),orderedEquals(before));
      expect(await opening.approve(w,{...params,'entryDate':'2024-03-01'},expectedSourceSha:source.sha),'i');
      final bytes=await backup.exportNative();
      final nativeFile=await File('${tmp.path}/native.back').writeAsBytes(bytes);
      final native=await backup.inspect(nativeFile,'native.back');
      expect(native.native,true);
      await settings.save(w,{'closedUntilDate':null});
      expect((await LocalWorkspaceSettings.read(db))['closedUntilDate'],isNull);
      final safety=await backup.replacementBackup();
      expect(safety,isNotNull);
      await backup.restoreNative(native,replacementSha:sha256.convert(safety!).toString(),prepareForUse:true);
      final other=await databaseFactoryFfi.openDatabase(db.path,options:OpenDatabaseOptions(readOnly:true,singleInstance:false));
      try{
        final cutoff=(await LocalWorkspaceSettings.read(other))['closedUntilDate'];
        final rows=await other.rawQuery("SELECT entryDate,amount FROM ledger_entries WHERE kind='opening'");
        print(jsonEncode({'manualClosedRejected':true,'batchClosedRejected':true,'unchangedAfterBothRejections':true,
          'nativeRestoredClose':cutoff,'openings':rows}));
        expect(cutoff,'2024-02-29');expect(rows.single['amount'],10);expect(rows.single['entryDate'],'2024-03-01');
        expect(await other.rawQuery('PRAGMA foreign_key_check'),isEmpty);
      }finally{await other.close();}
    }finally{await db.close();await tmp.delete(recursive:true);}
  });
}
