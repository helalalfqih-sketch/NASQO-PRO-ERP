// Writes and reads separate disposable databases on two different source revisions.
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

void main() {
  test('1303-era catalog export, current restore and first price edit', () async {
    final mode = Platform.environment['QA_MODE']!;
    final artifacts = Platform.environment['QA_TEMP']!;
    expect(Platform.environment['GITHUB_ACTIONS'], 'true');
    expect(['write', 'back', 'sqlite'], contains(mode));
    const w = 'local-erp-workspace';
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    final dir = await Directory.systemTemp.createTemp('nasqo-catalog-history-');
    await databaseFactory.setDatabasesPath(dir.path);
    final local = LocalDatabase.instance;
    final catalog = LocalStockCatalog(local);
    final backup = LocalBackupRestore(local);
    var db = await local.database;
    Future<Map<String, dynamic>> tables() async {
      final result = <String, dynamic>{};
      for (final name in ['inventory_items','inventory_unit_settings','ledger_entries',
          'journal_entries','journal_lines','stock_movements','stock_posting_documents','stock_posting_lines']) {
        final rows = (await db.query(name)).map((r) => jsonEncode(r)).toList()..sort();
        expect(rows,isNotEmpty,reason:name);
        result[name] = sha256.convert(utf8.encode(jsonEncode(rows))).toString();
      }
      return result;
    }
    final hashes = File('$artifacts/legacy-hashes.json');
    try {
      if (mode=='write') {
        final card = await catalog.createItem(w,'qa-history-card',{
          'name':'QA native catalog','sku':'FIX303','unit':'piece',
          'currencyCode':'ريال','sellingPrice':3500,'quantity':0,'avgCost':0,
        });
        final accounts = LocalAccountCommands(local);
        Future<String> account(String name,String category) =>
            accounts.save(w,'qa-history-$category',{'name':name,'category':category,'currency':'ريال'});
        final supplier=await account('QA supplier','purchases');
        final stock=await account('QA inventory','shop');
        final warehouse=await catalog.createWarehouse(w,'qa-warehouse',{'name':'QA warehouse','isDefault':true});
        await StockInvoiceCommands(local).post(w,'qa-history-buy',{
          'id':'qa-history-invoice','kind':'invoice','payment':'credit','direction':'credit',
          'invoiceContent':'items','accountId':supplier,'counterpartAccountId':stock,
          'currency':'ريال','warehouseId':warehouse,'entryNumber':1,
          'entryDate':'2026-12-15','amount':240000,
          'lines':[{'inventoryItemId':card,'quantity':100,'price':2400,'total':240000}],
        });
        await File('$artifacts/history.back').writeAsBytes(await backup.exportNative(),flush:true);
        await hashes.writeAsString(jsonEncode(await tables()));
        await db.close();
        await File('${dir.path}/nasqo_pro_erp.db').copy('$artifacts/history.sqlite');
        return;
      }
      final file=File('$artifacts/history.$mode');
      final candidate=await backup.inspect(file,'history.$mode');
      expect(candidate.native,isTrue);
      await backup.restoreNative(candidate,prepareForUse:true);
      await db.close();
      db=await local.database;
      final before=await tables();
      expect(before,jsonDecode(await hashes.readAsString()));
      final item=(await db.query('inventory_items')).single;
      expect(item['quantity'],100);
      expect(item['avgCost'],2400);
      expect((await db.query('stock_posting_lines')).single['after_value'],24000000);
      Future<Map<String,dynamic>> settings() async => jsonDecode(
        (await db.query('inventory_unit_settings')).single['settings_json'] as String) as Map<String,dynamic>;
      expect((await settings())['defaultPurchasePrice'],isNull);
      expect((await settings())['sellingPrice'],3500);
      await catalog.updateItem(w,'qa-add-suggestion',item['id'] as String,{'defaultPurchasePrice':2500});
      await db.close();
      db=await local.database;
      expect((await settings())['defaultPurchasePrice'],2500);
      expect((await settings())['sellingPrice'],3500);
      final after=await tables();
      expect(after.remove('inventory_unit_settings'),isNot(before.remove('inventory_unit_settings')));
      expect(after,before);
      expect((await db.rawQuery('PRAGMA integrity_check')).single.values.single,'ok');
      expect(await db.rawQuery('PRAGMA foreign_key_check'),isEmpty);
      print('HISTORY_303 '+jsonEncode({'format':mode,'sha256':sha256.convert(await file.readAsBytes()).toString(),
        'restoredTables':8,'unchangedAfterPriceEdit':after.keys.toList(),'quantity':100,'cost':2400,'defaultPurchase':2500,'sale':3500}));
    } finally {
      if(db.isOpen) await db.close();
      await dir.delete(recursive:true);
    }
  });
}
