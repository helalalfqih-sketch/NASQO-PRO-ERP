// Historical source service compatibility only, on new disposable FFI SQLite.
// No installed/signed APK test, direct insertion into live DB or oracle equivalence.
import 'dart:convert';
import 'dart:io';
import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_account_commands.dart';
import 'package:nasqo_pro_erp/services/local_stock_catalog.dart';
import 'package:nasqo_pro_erp/services/stock_invoice_commands.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';

void main() {
  final phase=Platform.environment['NASQO_V56_PHASE'];
  final output=Directory(Platform.environment['NASQO_V56_HOST_OUTPUT']!);
  final dir=Directory(Platform.environment['NASQO_V56_HOST_DB']!);
  if(phase=='REOPEN') {
    test('a new Dart process reopens the same historical synthetic DB and verifies exact persistence',() async {
      sqfliteFfiInit();
      databaseFactory=databaseFactoryFfi;
      expect(await File('${dir.path}/${LocalDatabase.dbName}').exists(),isTrue);
      await databaseFactory.setDatabasesPath(dir.path);
      final local=LocalDatabase.instance;
      final db=await local.database;
      try {
        final proof=jsonDecode(await File('${output.path}/host-created.json').readAsString()) as Map<String,dynamic>;
        expect(proof['source'],Platform.environment['NASQO_V56_BASELINE_SOURCE']);
        expect(proof['baseline'],Platform.environment['NASQO_V56_BASELINE_CODE']);
        final backup=LocalBackupRestore(local);
        final actual=await backup.exportNative();
        expect(sha256.convert(actual).toString(),proof['workingBackupSha256']);
        expect((await db.rawQuery('PRAGMA integrity_check')).single.values.single,'ok');
        expect(await db.rawQuery('PRAGMA foreign_key_check'),isEmpty);
        expect((await db.query('inventory_items')).single['quantity'],90);
        expect((await db.query('inventory_items')).single['avgCost'],2400);
        expect(await db.query('ledger_entries'),hasLength(2));
        expect(await db.query('backup_review_active'),isEmpty);
        expect((await db.query('backup_review_sources')).single['sha'],proof['archiveSourceSha']);
        expect(await db.query('backup_review_rows'),hasLength(4));
        expect(await db.query('backup_review_chunks'),isNotEmpty);
        final pref=(await db.query('erp_state',where:'stateKey=?',whereArgs:['hybridUiPreferences'])).single;
        expect((jsonDecode(pref['payloadJson'] as String) as Map)['isDarkMode'],true);
        await File('${output.path}/host-result.json').writeAsString(jsonEncode({
          ...proof,'result':'PASS','restartPersistence':true,
          'restartScope':'INDEPENDENT_DART_PROCESS_ONLY',
          'signedUpgrade':'NOT_TESTED','installedFixture':'NOT_TESTED',
          'originalFixed26TableOracle':'NOT_ESTABLISHED'}));
      } finally { if(db.isOpen)await db.close(); }
    });
    return;
  }
  if(phase!='CREATE') throw StateError('Explicit isolated CREATE or REOPEN phase required');
  test('historical supported native services create persistent business history on a new host database',() async {
    sqfliteFfiInit();
    databaseFactory=databaseFactoryFfi;
    expect(await File('${dir.path}/${LocalDatabase.dbName}').exists(),isFalse,
      reason:'Only a new synthetic database may be created');
    await databaseFactory.setDatabasesPath(dir.path);
    final local=LocalDatabase.instance;
    var db=await local.database;
    await output.create(recursive:true);
    const w='local-erp-workspace';
    final accounts=LocalAccountCommands(local),catalog=LocalStockCatalog(local);
    final invoices=StockInvoiceCommands(local),backup=LocalBackupRestore(local);
    Future<Map<String,Object?>> record(String table,String id) async =>
      (await db.query(table,where:'id = ?',whereArgs:[id])).single;
    final receipts=<Map<String,dynamic>>[];
    Future<void> evidence(String operation,String table,String id) async {
      final row=await record(table,id);
      final raw=File('${output.path}/op-${receipts.length}.json');
      await raw.writeAsString(jsonEncode(row));
      receipts.add({'scope':'HISTORICAL_SOURCE_HOST_ONLY','operation':operation,
        'table':table,'actualId':row['id'],'rawEvidence':raw.path.split('/').last,
        'sha256':sha256.convert(await raw.readAsBytes()).toString()});
    }
    Future<String> account(String key,String name,String category) async {
      final id=await accounts.save(w,key,{'name':name,'category':category,'currency':'ريال'});
      await evidence('account.save','accounts',id);
      return id;
    }
    Future<void> integrity() async {
      expect((await db.rawQuery('PRAGMA integrity_check')).single.values.single,'ok');
      expect(await db.rawQuery('PRAGMA foreign_key_check'),isEmpty);
    }
    try {
      final supplier=await account('v56-supplier','QA Supplier 1','purchases');
      final customer=await account('v56-customer','QA Customer 1','clients');
      final inventory=await account('v56-inventory','QA Inventory Asset','shop');
      final revenue=await account('v56-revenue','QA Sales Revenue','sales');
      final cost=await account('v56-cost','QA COGS','shop');
      final wh=await catalog.createWarehouse(w,'v56-wh',{'name':'QA Main Warehouse','isDefault':true});
      await evidence('warehouse.create','warehouses',wh);
      final item=await catalog.createItem(w,'v56-item',{'name':'QA Upgrade Item B',
        'warehouseId':wh,'unit':'piece','quantity':0,'avgCost':0,'sellingPrice':3500});
      await evidence('inventory.create','inventory_items',item);
      expect((await record('inventory_items',item))['quantity'],0);
      expect((await record('inventory_items',item))['avgCost'],0);
      expect(await db.query('ledger_entries'),isEmpty);
      expect(await db.query('journal_entries'),isEmpty);
      Map<String,dynamic> invoice(String id,bool sale,int n,int qty,int price)=>{
        'id':id,'kind':'invoice','payment':'credit','direction':sale?'debit':'credit',
        'invoiceContent':'items','accountId':sale?customer:supplier,
        'counterpartAccountId':sale?revenue:inventory,'inventoryAccountId':inventory,
        'costAccountId':cost,'currency':'ريال','warehouseId':wh,
        'entryNumber':n,'entryDate':'2026-11-24','amount':qty*price,
        'lines':[{'inventoryItemId':item,'quantity':qty,'price':price,'total':qty*price}],
      };
      final buy=invoice('v56-purchase',false,1,100,2400);
      final sale=invoice('v56-sale',true,2,10,3200);
      await invoices.post(w,'v56-buy-op',buy);
      await evidence('stock.invoice.post','ledger_entries','v56-purchase');
      expect((await record('inventory_items',item))['quantity'],100);
      expect((await record('inventory_items',item))['avgCost'],2400);
      await invoices.post(w,'v56-sale-op',sale);
      await evidence('stock.invoice.post','ledger_entries','v56-sale');
      final row=await record('inventory_items',item);
      expect(row['quantity'],90);expect(row['avgCost'],2400);
      final stock=(await db.query('stock_posting_lines',where:'document_id=?',whereArgs:['v56-sale'])).single;
      expect(stock['after_value'],21600000);
      final details=jsonDecode(stock['line_json'] as String) as Map;
      expect(details['cost_minor'],2400000);
      final saleLegs=await db.query('journal_lines',where:'journal_id=?',whereArgs:['v56-sale']);
      expect(saleLegs,hasLength(4));
      expect(saleLegs.singleWhere((r)=>r['account_id']==customer)['debit_minor'],3200000);
      expect(saleLegs.singleWhere((r)=>r['account_id']==revenue)['credit_minor'],3200000);
      expect(saleLegs.singleWhere((r)=>r['account_id']==cost)['debit_minor'],2400000);
      expect(saleLegs.singleWhere((r)=>r['account_id']==inventory)['credit_minor'],2400000);
      await local.saveUiPreferences({'isDarkMode':true});
      final pref=(await db.query('erp_state',where:'stateKey=?',whereArgs:['hybridUiPreferences'])).single;
      expect((jsonDecode(pref['payloadJson'] as String) as Map)['isDarkMode'],true);
      await integrity();
      final before=await backup.exportNative();
      final saved=await File('${dir.path}/native.back').writeAsBytes(before);
      final candidate=await backup.inspect(saved,'native.back');
      expect(candidate.native,true);
      // Native BackupCandidate.counts is keyed by SQLite table name, not
      // the unified Web collection alias. Keep the exact two-record assertion.
      expect(candidate.counts['ledger_entries'],2);
      expect(candidate.nativeTables!['ledger_entries']!.map((r)=>r['id']).toSet(),
        {'v56-purchase','v56-sale'});
      await invoices.post(w,'v56-sale-op',sale);
      expect(await backup.exportNative(),orderedEquals(before));
      // The historical singleton caches its connection. A separate process
      // performs actual reopen instead of reusing the closed singleton.
      // Exercise the historical public review API using a standalone synthetic
      // portable input. No file copy or write into the working database.
      final portable={
        'format':'nasqo-unified-sqlite-export-v2','version':2,
        'workspace':{'companyName':'QA historical archive','defaultCurrency':'ريال'},
        'accounts':[{'id':'legacy-acc-1','name':'QA Archived Supplier','category':'purchases','currency':'ريال','creditLimit':0,'openingBalance':0}],
        'warehouses':[{'id':'legacy-wh-1','name':'QA archived warehouse','isDefault':true}],
        'inventory':[{'id':'legacy-item-1','name':'QA archived item','warehouseId':'legacy-wh-1','unit':'piece','quantity':0,'avgCost':0,'currencyCode':'ريال','quantityUnverified':true}],
        'ledger':[{'id':'legacy-doc-1','kind':'invoice','accountId':'legacy-acc-1','entryDate':'2026-11-19',
          'direction':'credit','amount':1500,'currency':'ريال','warehouseId':'legacy-wh-1','lineCount':0,'lines':[]}],
        'stockTransfers':[],
      };
      final archiveFile=await File('${dir.path}/archive.back').writeAsString(jsonEncode(portable));
      final archiveBytes=await archiveFile.readAsBytes();
      final archive=await backup.inspect(archiveFile,'archive.back');
      expect(archive.native,false);
      await backup.openReview(archive);
      expect((await db.query('backup_review_active')).single['sha'],archive.sha);
      expect((await db.query('backup_review_sources')).single['sha'],archive.sha);
      expect(await db.query('backup_review_rows'),hasLength(4));
      expect(await db.query('backup_review_chunks'),isNotEmpty);
      expect(await backup.exportReviewSource(),orderedEquals(archiveBytes));
      await backup.closeReview();
      expect(await db.query('backup_review_active'),isEmpty);
      expect((await db.query('backup_review_sources')).single['sha'],archive.sha);
      expect(await backup.exportNative(),orderedEquals(before),reason:'Review must not mutate working history');
      final archiveReceipt=File('${output.path}/archive-receipt.json');
      await archiveReceipt.writeAsString(jsonEncode({
        'scope':'HISTORICAL_SOURCE_HOST_ONLY','operation':'backup.openReview/closeReview',
        'actualSourceSha':archive.sha,'archivedRows':(await db.query('backup_review_rows')).length,
        'sourceBytesSha256':sha256.convert(archiveBytes).toString(),
        'workingBackupUnchanged':true}));
      await integrity();
      final names=await db.rawQuery("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
      final coverage=<String,int>{};
      for(final name in names) {
        final t=name['name'] as String;
        if(!RegExp(r'^[a-zA-Z_][a-zA-Z0-9_]*$').hasMatch(t)) throw StateError('Unexpected table name');
        coverage[t]=(await db.query(t)).length;
      }
      await File('${output.path}/host-receipts.json').writeAsString(jsonEncode(receipts));
      await File('${output.path}/host-created.json').writeAsString(jsonEncode({
        'result':'CREATED_AWAITING_INDEPENDENT_REOPEN','scope':'HISTORICAL_SOURCE_FFI_ONLY',
        'source':Platform.environment['NASQO_V56_BASELINE_SOURCE'],
        'baseline':Platform.environment['NASQO_V56_BASELINE_CODE'],
        'schema':(await db.rawQuery('PRAGMA user_version')).single.values.single,
        'tableCounts':coverage,'purchaseValueMinor':24000000,'saleRevenueMinor':3200000,
        'cogsMinor':2400000,'remainingQuantity':90,'remainingInventoryMinor':21600000,
        'grossProfitMinor':800000,'restartPersistence':false,'backupInspection':true,'archiveReviewRoundTrip':true,
        'workingBackupSha256':sha256.convert(before).toString(),'archiveSourceSha':archive.sha,
        'signedUpgrade':'NOT_TESTED','installedFixture':'NOT_TESTED',
        'originalFixed26TableOracle':'NOT_ESTABLISHED'}));
    } finally {
      if(db.isOpen)await db.close();
      // Workflow removes the new isolated temporary directory after both processes.
    }
  });
}
