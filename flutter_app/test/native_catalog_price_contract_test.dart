// Independent Issue #50 host-only regression. No installed device or production database.
import 'dart:convert';
import 'dart:io';
import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_stock_catalog.dart';
import 'package:nasqo_pro_erp/services/local_account_commands.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/stock_invoice_commands.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';

void main() {
  const w='local-erp-workspace';
  sqfliteFfiInit();
  databaseFactory=databaseFactoryFfi;
  late Directory dir;
  late Database db;
  final local=LocalDatabase.instance;
  final catalog=LocalStockCatalog(local);
  final backup=LocalBackupRestore(local);
  setUp(() async {
    dir=await Directory.systemTemp.createTemp('nasqo-v57-catalog-host-');
    await databaseFactory.setDatabasesPath(dir.path);
    db=await local.database;
  });
  tearDown(() async {
    if(db.isOpen) await db.close();
    await dir.delete(recursive:true);
  });

  Map<String,dynamic> card({String name='QA catalog item'}) => {
    'name':name,'sku':'V57-001','unit':'piece','unit2':'pack','count2':10,
    'sprice2':34000,'currencyCode':'ريال','sellingPrice':3500,
    'defaultPurchasePrice':2500,'quantity':0,'avgCost':0,
  };
  Future<Map<String,dynamic>> snapshot(String id) async {
    final s=await HybridLocalSnapshotAdapter.readFromDevice();
    expect(s['capabilities']['localCatalogPurchasePrice'],isTrue);
    return Map<String,dynamic>.from((s['inventory'] as List)
      .singleWhere((r)=>r['id']==id) as Map);
  }
  Future<void> noPosting() async {
    for(final name in ['ledger_entries','journal_entries','journal_lines',
      'invoice_lines','stock_movements','stock_posting_documents','stock_posting_lines']){
      expect(await db.query(name),isEmpty,reason:'Catalog must not post: $name');
    }
  }
  Future<void> integrity() async {
    expect((await db.rawQuery('PRAGMA integrity_check')).single.values.single,'ok');
    expect(await db.rawQuery('PRAGMA foreign_key_check'),isEmpty);
    expect((await db.rawQuery('PRAGMA foreign_keys')).single.values.single,1);
  }
  Future<void> reopen() async {
    await db.close();
    db=await local.database;
  }
  Future<Map<String,Object?>> item(String id) async =>
    (await db.query('inventory_items',where:'id = ?',whereArgs:[id])).single;

  test('V57 configured price persists with zero stock; omitted/zero/clear/restart/native backup',() async {
    final id=await catalog.createItem(w,'v57-create',card());
    final initial=await snapshot(id);
    final raw=(await db.query('inventory_unit_settings',where:'item_id = ?',whereArgs:[id])).single;
    print('V57_WITNESS '+jsonEncode({'purchase':initial['defaultPurchasePrice'],
      'sale':initial['sellingPrice'],'persisted':jsonDecode(raw['settings_json'] as String)}));
    expect(initial['defaultPurchasePrice'],2500,reason:'V57_MISSING_NATIVE_PURCHASE_DEFAULT');
    expect(initial['sellingPrice'],3500);
    expect(initial['count2'],10);
    expect(initial['sprice2'],34000);
    expect((await item(id))['quantity'],0);
    expect((await item(id))['avgCost'],0);
    expect((await item(id))['warehouseId'],'');
    await noPosting();
    await catalog.updateItem(w,'v57-omit',id,{'name':'QA renamed'});
    expect((await snapshot(id))['defaultPurchasePrice'],2500);
    await catalog.updateItem(w,'v57-zero',id,{'defaultPurchasePrice':0});
    await reopen();
    expect((await snapshot(id))['defaultPurchasePrice'],0);
    await catalog.updateItem(w,'v57-clear',id,{'defaultPurchasePrice':null});
    expect((await snapshot(id))['defaultPurchasePrice'],isNull);
    await catalog.updateItem(w,'v57-exact',id,{'defaultPurchasePrice':2525.45});
    final saved=await backup.exportNative();
    final file=await File('${dir.path}/v57.back').writeAsBytes(saved);
    final candidate=await backup.inspect(file,'v57.back');
    await catalog.updateItem(w,'v57-change',id,{'defaultPurchasePrice':0});
    final current=await backup.exportNative();
    await backup.restoreNative(candidate,replacementSha:sha256.convert(current).toString());
    await reopen();
    expect((await snapshot(id))['defaultPurchasePrice'],2525.45);
    expect((await snapshot(id))['sellingPrice'],3500);
    expect((await item(id))['quantity'],0);
    expect((await item(id))['avgCost'],0);
    await noPosting();
    await integrity();
  });

  for(final bad in <Object>[-1,2500.001,10000000001,'2500']){
    test('V57 rejects invalid purchase default $bad atomically',() async {
      final id=await catalog.createItem(w,'v57-initial',card());
      final original=await backup.exportNative();
      await expectLater(catalog.updateItem(w,'v57-invalid',id,
        {'name':'must not persist','defaultPurchasePrice':bad}),throwsArgumentError);
      expect(await backup.exportNative(),orderedEquals(original));
      await noPosting();
      await integrity();
    });
  }

  test('corrupt catalog price is rejected before a native replacement', () async {
    await catalog.createItem(w, 'original-card', card());
    final original = await backup.exportNative();
    final envelope = jsonDecode(utf8.decode(original)) as Map<String, dynamic>;
    final payload = jsonDecode(envelope['payload'] as String) as Map<String, dynamic>;
    final settings = (payload['tables']['inventory_unit_settings'] as List).single as Map;
    final units = jsonDecode(settings['settings_json'] as String) as Map<String, dynamic>;
    for (final patch in <Map<String, dynamic>>[
      for (final price in [-1, 0.001, 10000000001, '2500']) {'defaultPurchasePrice': price},
      {'currencyCode': 'USD'},
      {'currencyCode': null},
    ]) {
      settings['settings_json'] = jsonEncode({...units, ...patch});
      final text = jsonEncode(payload);
      envelope['payload'] = text;
      envelope['sha256'] = sha256.convert(utf8.encode(text)).toString();
      final file = await File('${dir.path}/bad-price.back').writeAsString(jsonEncode(envelope));
      await expectLater(backup.inspect(file, 'bad-price.back'), throwsFormatException);
      expect(await backup.exportNative(), orderedEquals(original));
      await noPosting();
      await integrity();
    }
  });

  test('V57 rejects unsupported catalog currency atomically',() async {
    final id=await catalog.createItem(w,'v57-initial',card());
    final original=await backup.exportNative();
    await expectLater(catalog.updateItem(w,'v57-currency',id,
      {'currencyCode':'دولار','defaultPurchasePrice':2525}),throwsArgumentError);
    expect(await backup.exportNative(),orderedEquals(original));
    await noPosting();
    await integrity();
  });

  test('V57 Issue 50 real purchase/sale posting exact individual legs and unchanged defaults',() async {
    final a=LocalAccountCommands(local),s=StockInvoiceCommands(local);
    Future<String> acc(String n,String c)=>a.save(w,n,{'name':n,'category':c,'currency':'ريال'});
    final supplier=await acc('Supplier','purchases'),customer=await acc('Customer','clients');
    final inventory=await acc('Inventory','shop'),revenue=await acc('Revenue','sales');
    final cost=await acc('Cost','shop');
    final wh=await catalog.createWarehouse(w,'v57-warehouse',{'name':'QA warehouse','isDefault':true});
    final id=await catalog.createItem(w,'v57-post-card',card());
    final initial=await snapshot(id);
    expect((await item(id))['quantity'],0);
    expect((await item(id))['avgCost'],0);
    await noPosting();
    Map<String,dynamic> invoice(String key,bool sale,int q,int price,int number)=>{
      'id':key,'kind':'invoice','payment':'credit','direction':sale?'debit':'credit',
      'invoiceContent':'items','accountId':sale?customer:supplier,
      'counterpartAccountId':sale?revenue:inventory,'inventoryAccountId':inventory,
      'costAccountId':cost,'currency':'ريال','warehouseId':wh,
      'entryNumber':number,'entryDate':'2026-11-24','amount':q*price,
      'lines':[{'inventoryItemId':id,'quantity':q,'price':price,'total':q*price}],
    };
    Future<Map<String,List<int>>> legs(String journal) async {
      final rows=await db.query('journal_lines',where:'journal_id = ?',whereArgs:[journal]);
      final out=<String,List<int>>{};
      for(final r in rows){
        final account=r['account_id'] as String;
        final entry=out.putIfAbsent(account,()=>[0,0]);
        entry[0]+=r['debit_minor'] as int;
        entry[1]+=r['credit_minor'] as int;
      }
      expect(rows.length,journal=='v57-buy'?2:4);
      return out;
    }
    await s.post(w,'v57-buy-op',invoice('v57-buy',false,100,2400,1));
    expect((await item(id))['quantity'],100);
    expect((await item(id))['avgCost'],2400);
    final buy=(await db.query('stock_posting_lines',where:'document_id = ?',whereArgs:['v57-buy'])).single;
    expect(buy['before_value'],0);
    expect(buy['after_value'],24000000);
    expect(await legs('v57-buy'),{inventory:[24000000,0],supplier:[0,24000000]});
    await s.post(w,'v57-sale-op',invoice('v57-sale',true,10,3200,2));
    expect((await item(id))['quantity'],90);
    expect((await item(id))['avgCost'],2400);
    final sale=(await db.query('stock_posting_lines',where:'document_id = ?',whereArgs:['v57-sale'])).single;
    final detail=jsonDecode(sale['line_json'] as String) as Map;
    expect(sale['after_value'],21600000);
    expect(detail['cost_minor'],2400000);
    expect(await legs('v57-sale'),{customer:[3200000,0],revenue:[0,3200000],
      cost:[2400000,0],inventory:[0,2400000]});
    final persisted=(await db.query('ledger_entries',where:'id = ?',whereArgs:['v57-sale'])).single;
    expect(persisted['amount'],32000);
    final grossMinor=(persisted['amount'] as num).toInt()*100-(detail['cost_minor'] as int);
    expect(grossMinor,800000);
    final posted=await backup.exportNative();
    await s.post(w,'v57-sale-op',invoice('v57-sale',true,10,3200,2));
    expect(await backup.exportNative(),orderedEquals(posted));
    await reopen();
    expect(await backup.exportNative(),orderedEquals(posted));
    final finalCard=await snapshot(id);
    print('V57_FINANCIAL_WITNESS '+jsonEncode({
      'initialPurchaseDefault':initial['defaultPurchasePrice'],
      'purchaseValueMinor':buy['after_value'],'remainingQuantity':(await item(id))['quantity'],
      'revenueMajor':persisted['amount'],'cogsMinor':detail['cost_minor'],
      'inventoryMinor':sale['after_value'],'grossProfitMinor':grossMinor,
      'finalPurchaseDefault':finalCard['defaultPurchasePrice'],'finalSaleDefault':finalCard['sellingPrice']}));
    expect(initial['defaultPurchasePrice'],2500);
    expect(finalCard['defaultPurchasePrice'],2500);
    expect(finalCard['sellingPrice'],3500);
    await integrity();
  });
}
