import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/models/erp_models.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/legacy_operational_restore.dart';
import 'package:nasqo_pro_erp/services/local_workspace_settings.dart';
import 'package:nasqo_pro_erp/services/stock_invoice_commands.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  sqfliteFfiInit();
  databaseFactory=databaseFactoryFfi;
  late Directory dir;
  late File file;
  late String close;
  const ws='local-erp-workspace';
  final local=LocalDatabase.instance;
  setUpAll(() async {
    dir=await Directory.systemTemp.createTemp('pr15-independent-');
    await databaseFactory.setDatabasesPath(dir.path);
    close=DateTime.now().toUtc().toIso8601String().substring(0,10);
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
    file=await File('${dir.path}/fiscal-period.json').writeAsString(jsonEncode(fixture));
  });
  tearDownAll(() async {
    await (await local.database).close();
    await dir.delete(recursive:true);
  });

  test('INV-001: historical half-cent is valued consistently with decimal half-up',() {
    const item=InventoryItemRecord(id:'precise',name:'historic item',unit:'each',quantity:1,avgCost:1.005);
    final value=AccountingEngine.computeInventoryValue([item]);
    print(jsonEncode({'inputCost':item.avgCost,'quantity':item.quantity,'expected':1.01,'observed':value}));
    expect(value,1.01);
  });

  test('FISC-001: the actual unified JSON importer retains the fiscal close date',() async {
    final archive=await LocalBackupRestore(local).inspect(file,'fiscal-period.json');
    expect(archive.unified,true);
    final workspace=archive.meta['workspace'] as Map;
    print(jsonEncode({'supplied':close,'inspectedClose':workspace['closedUntilDate']}));
    expect(workspace['closedUntilDate'],close);
  });

  test('FISC-001: preparing an imported workspace respects a persisted period lock',() async {
    final archive=await LocalBackupRestore(local).inspect(file,'fiscal-period.json');
    await LegacyOperationalRestore(local).activate(archive,prepareForUse:false);
    final db=await local.database;
    final before=await db.query('ledger_entries');
    expect(before.map((r)=>r['id']),['historical-purchase']);
    await LocalWorkspaceSettings(local).save(ws,{'closedUntilDate':close});
    expect((await LocalWorkspaceSettings.read(db))['closedUntilDate'],close);
    try {
      await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse:true);
    } on StateError {
      expect(await db.query('ledger_entries'),before,reason:'An explicitly rejected opening must be atomic');
    }
    final openings=await db.rawQuery("""
      SELECT e.entryDate,e.amount,e.postingStatus,
        (SELECT SUM(debit_minor) FROM journal_lines j WHERE j.journal_id=e.id) AS debitMinor,
        (SELECT SUM(credit_minor) FROM journal_lines j WHERE j.journal_id=e.id) AS creditMinor
      FROM ledger_entries e WHERE e.kind='opening' AND e.id LIKE 'automatic-opening-%'
    """);
    print(jsonEncode({'storedClose':close,'historicalRows':before.length,'newOpenings':openings}));
    expect(await db.rawQuery('PRAGMA foreign_key_check'),isEmpty);
    expect(openings.where((e)=>(e['entryDate'] as String).compareTo(close)<=0),isEmpty);
  });

  test('JOURNAL-001: unsupported native stock terms explicitly reject without financial writes',() async {
    final db=await local.database;
    Future<Map<String,Object>> stable() async => {
      for(final table in ['ledger_entries','journal_entries','journal_lines','inventory_items',
        'stock_movements','stock_posting_documents','stock_posting_lines','sync_outbox'])
        table:await db.query(table,orderBy:'rowid')
    };
    final before=await stable();
    final terms=<Map<String,dynamic>>[{'paidAmount':1},{'discount':1},{'exchangeRate':3.75},{'currency':'دولار'}];
    for(var i=0;i<terms.length;i++){
      final input=<String,dynamic>{'id':'unsupported-$i','kind':'invoice','invoiceContent':'items',
        'payment':'credit','direction':'credit','currency':'ريال','amount':10,'entryDate':'2099-12-31',
        'entryNumber':990+i,'accountId':'vendor','counterpartAccountId':'asset','warehouseId':'wh-a',
        'lines':[{'inventoryItemId':'pending','quantity':2,'price':5,'total':10}],...terms[i]};
      await expectLater(StockInvoiceCommands(local).post(ws,'unsupported-$i',input),throwsArgumentError);
      expect(await stable(),before);
    }
    print(jsonEncode({'unsupportedStockTerms':terms,'everyRejectedWriteUnchanged':true}));
  });
}
